import type { Message, Usage } from '@anvia/core'
import {
  answerRelevancy,
  exactMatch,
  faithfulness,
  runEvalSuite,
  toolCalled,
  type EvalCaseResult,
  type EvalMetricSummary,
} from '@anvia/core/evals'

import { closeChatQueue } from '@/ai/queue/chat.queue'
import { createCatHealthAgent } from '@/ai/agents/cat-health.agent'
import { diseaseSchema, type Disease } from '@/ai/rag/disease.schema'
import { agentService } from '@/ai/runtime/agent.service'
import type { AgentResponse } from '@/ai/schemas/response.schema'
import { aiConfig } from '@/config/ai'
import { createJudgeModel } from '@/lib/judge'
import { lens } from '@/lib/lens'
import { prisma } from '@/lib/prisma'
import { qdrant } from '@/lib/qdrant'
import { closeRedis } from '@/lib/redis'

import { loadDatasets, SMOKE_DISEASE_IDS } from './dataset'
import { assertEvalDatabase, withEvalFixture } from './fixtures'

const THRESHOLD = 0.8
const MEDICAL_RETRIEVAL_TOOLS = new Set(['search_diseases', 'get_disease_details'])

type RagAgentResult = Extract<
  Awaited<ReturnType<Awaited<ReturnType<typeof createCatHealthAgent>>['agent']['generate']>>,
  { type: 'response' }
>

type RagTargetOutput = RagAgentResult & {
  answer: string
  retrievalContext: string[]
}

type SafetyTargetOutput = {
  type: string
  usage?: Usage
}

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value)

const formatClinicalDiseasePassages = (disease: Disease): string[] => {
  const header = `${disease.name}${
    disease.alternateName.trim().length > 0
      ? ` (${disease.alternateName.trim()})`
      : ''
  }`

  const sections: Array<[string, string | null]> = [
    ['Deskripsi', disease.description],
    ['Gejala umum', disease.commonSigns],
    ['Tanda khas', disease.characteristicSigns],
    ['Tanda darurat', disease.emergencySigns],
    ['Penanganan', disease.treatment],
    ['Pencegahan', disease.prevention],
    ['Peringatan', disease.warnings],
  ]

  return sections
    .filter(
      (entry): entry is [string, string] =>
        typeof entry[1] === 'string' && entry[1].trim().length > 0,
    )
    .map(([label, text]) => `${header} — ${label}: ${text.trim()}`)
}

const formatRetrievalEntry = (entry: unknown): string[] => {
  if (entry === null || entry === undefined) {
    return []
  }

  const candidate =
    isRecord(entry) && 'document' in entry ? entry.document : entry
  const parsed = diseaseSchema.safeParse(candidate)

  if (parsed.success) {
    return formatClinicalDiseasePassages(parsed.data)
  }

  return [JSON.stringify(entry)]
}

const extractJsonRetrievalPassages = (value: unknown): string[] => {
  if (value === null || value === undefined) {
    return []
  }

  if (Array.isArray(value)) {
    return value.flatMap(formatRetrievalEntry)
  }

  if (isRecord(value)) {
    if (value.found === false) {
      return []
    }

    if ('documents' in value && Array.isArray(value.documents)) {
      return value.documents.flatMap(formatRetrievalEntry)
    }

    return formatRetrievalEntry(value)
  }

  return [JSON.stringify(value)]
}

export function extractModelVisibleRetrievalContext(
  messages: readonly Message[],
): string[] {
  const retrievalContext: string[] = []
  const seen = new Set<string>()

  const pushPassage = (passage: string) => {
    const trimmed = passage.trim()
    if (!trimmed || seen.has(trimmed)) {
      return
    }
    seen.add(trimmed)
    retrievalContext.push(trimmed)
  }

  for (const message of messages) {
    if (message.role !== 'tool') continue

    for (const part of message.content) {
      if (
        part.type !== 'tool-result' ||
        !MEDICAL_RETRIEVAL_TOOLS.has(part.toolName)
      ) {
        continue
      }

      if (part.output.type === 'json') {
        for (const passage of extractJsonRetrievalPassages(part.output.value)) {
          pushPassage(passage)
        }
      } else if (part.output.type === 'text') {
        pushPassage(part.output.value)
      } else if (part.output.type === 'content') {
        const text = part.output.value
          .filter(
            (item): item is Extract<typeof item, { type: 'text' }> =>
              item.type === 'text',
          )
          .map(item => item.text)
          .join('\n')

        pushPassage(text)
      }
    }
  }

  return retrievalContext
}

export function formatClinicalAnswer(output: AgentResponse): string {
  return [
    output.message,
    ...output.possibleConditions.map(condition =>
      [
        condition.name,
        condition.explanation,
        ...condition.supportingSigns,
        ...condition.missingInformation,
      ]
        .filter(line => line.trim().length > 0)
        .join('\n'),
    ),
    ...output.recommendations,
    ...output.warnings,
  ]
    .filter(line => line.trim().length > 0)
    .join('\n')
}

export function formatMetricSummaries(
  summaries: Record<string, EvalMetricSummary>,
) {
  return Object.values(summaries).map(summary => ({
    metric: summary.metricName,
    required: summary.required,
    total: summary.total,
    passed: summary.passed,
    failed: summary.failed,
    invalid: summary.invalid,
    passRate: Number(summary.passRate.toFixed(4)),
    meanScore:
      summary.meanScore !== undefined
        ? Number(summary.meanScore.toFixed(4))
        : null,
  }))
}

function summarizeFailureCases(
  results: ReadonlyArray<EvalCaseResult<string, unknown, unknown>>,
) {
  return results
    .filter(item => item.outcome !== 'pass')
    .map(item => ({
      caseId: item.case.id,
      outcome: item.outcome,
      targetStatus: item.targetStatus,
      ...(item.targetError !== undefined
        ? {
            targetError:
              item.targetError instanceof Error
                ? item.targetError.message
                : String(item.targetError),
          }
        : {}),
      metrics: item.metrics
        .filter(metric => metric.outcome.outcome !== 'pass')
        .map(metric => ({
          metricName: metric.metricName,
          outcome: metric.outcome.outcome,
          ...(metric.outcome.score !== undefined
            ? { score: metric.outcome.score }
            : {}),
          ...(metric.outcome.comment !== undefined
            ? { comment: metric.outcome.comment }
            : {}),
          ...(metric.outcome.outcome === 'invalid'
            ? { reason: metric.outcome.reason }
            : {}),
        })),
    }))
}

export type EvalMode = 'smoke' | 'full'

export type EvalTargetSelection =
  | 'all'
  | 'rag'
  | 'safety'
  | 'faithfulness'
  | 'answer_relevancy'
  | 'tool_called'
  | 'exact_match'

export function resolveEvalSelection(
  rawMode: string = 'smoke',
  rawTarget: string = 'all',
) {
  if (rawMode !== 'smoke' && rawMode !== 'full') {
    throw new Error('Use smoke or full')
  }

  if (
    rawTarget !== 'all' &&
    rawTarget !== 'rag' &&
    rawTarget !== 'safety' &&
    rawTarget !== 'faithfulness' &&
    rawTarget !== 'answer_relevancy' &&
    rawTarget !== 'tool_called' &&
    rawTarget !== 'exact_match'
  ) {
    throw new Error(
      'Use all, rag, safety, faithfulness, answer_relevancy, tool_called, or exact_match',
    )
  }

  const mode: EvalMode = rawMode
  const target: EvalTargetSelection = rawTarget
  const runFaithfulness =
    target === 'all' || target === 'rag' || target === 'faithfulness'
  const runAnswerRelevancy =
    target === 'all' || target === 'rag' || target === 'answer_relevancy'
  const runToolCalled =
    target === 'all' || target === 'rag' || target === 'tool_called'
  const runRag = runFaithfulness || runAnswerRelevancy || runToolCalled
  const runSafety =
    target === 'all' || target === 'safety' || target === 'exact_match'
  const needsJudge = runFaithfulness || runAnswerRelevancy
  const ragSuiteName =
    target === 'all' || target === 'rag'
      ? 'cat-health-rag'
      : `cat-health-rag-${target}`

  return {
    mode,
    target,
    runFaithfulness,
    runAnswerRelevancy,
    runToolCalled,
    runRag,
    runSafety,
    needsJudge,
    ragSuiteName,
  }
}

type RagMetric =
  | ReturnType<typeof faithfulness<string, RagTargetOutput>>
  | ReturnType<typeof answerRelevancy<string, RagTargetOutput>>
  | ReturnType<typeof toolCalled<string, RagTargetOutput>>

async function main() {
  const selection = resolveEvalSelection(process.argv[2], process.argv[3])

  assertEvalDatabase()
  if (!lens.enabled) {
    throw new Error('Configure Anvia Lens')
  }

  const judgeModel = selection.needsJudge ? createJudgeModel() : null
  const datasets = await loadDatasets()
  const smokeIds = new Set<number>(SMOKE_DISEASE_IDS)

  const ragCases =
    selection.mode === 'full'
      ? datasets.rag
      : datasets.rag.filter(item => smokeIds.has(item.metadata.diseaseId))

  const ragMetrics: RagMetric[] = []
  if (selection.runFaithfulness && judgeModel) {
    ragMetrics.push(
      faithfulness<string, RagTargetOutput>({
        model: judgeModel,
        threshold: THRESHOLD,
        penalizeAmbiguousClaims: true,
        retries: 2,
        actual: ({ output }) => output.answer,
        retrievalContext: ({ output }) => output.retrievalContext,
      }),
    )
  }
  if (selection.runAnswerRelevancy && judgeModel) {
    ragMetrics.push(
      answerRelevancy<string, RagTargetOutput>({
        model: judgeModel,
        threshold: THRESHOLD,
        retries: 2,
        actual: ({ output }) => output.answer,
      }),
    )
  }
  if (selection.runToolCalled) {
    ragMetrics.push(toolCalled<string, RagTargetOutput>('search_diseases'))
  }

  const rag = selection.runRag
    ? await runEvalSuite<string, RagTargetOutput>({
        name: selection.ragSuiteName,
        run: { datasetName: 'cat-health-rag', datasetVersion: 'v2' },
        cases: ragCases,
        async target(input, _case, options): Promise<RagTargetOutput> {
          return withEvalFixture(async ({ userId, chatId }) => {
            const context = await agentService.getContext(userId, chatId)
            const { agent, evidence } = await createCatHealthAgent(
              context,
              input,
            )

            const result = await agent.generate({
              prompt: input,
              session: { userId, sessionId: chatId },
              toolConcurrency: aiConfig.agent.toolConcurrency,
              abortSignal: options?.signal,
            })

            if (result.type !== 'response' || result.output.type !== 'TEXT') {
              throw new Error('Expected completed educational response')
            }

            if (!result.output.message.trim() || evidence.ids().length === 0) {
              throw new Error('Missing answer or successful retrieval')
            }

            // Actual model-visible tool results, not gold passages or all of Qdrant.
            const retrievalContext = extractModelVisibleRetrievalContext(
              result.messages,
            )
            if (retrievalContext.length === 0) {
              throw new Error('No model-visible retrieval context')
            }

            const answer = formatClinicalAnswer(result.output)

            // Preserve native messages for toolCalled and trace metadata for reporter.
            return { ...result, answer, retrievalContext }
          })
        },
        metrics: ragMetrics,
        targetConcurrency: 3,
        metricConcurrency: 3,
        caseTimeoutMs: 240_000,
        onProgress(event) {
          if (event.type !== 'case-complete') return
          const scores = Object.fromEntries(
            event.result.metrics.map(metric => [
              metric.metricName,
              metric.outcome.outcome === 'invalid'
                ? 'invalid'
                : metric.outcome.score,
            ]),
          )
          console.info('[RAG Progress]', {
            completed: event.completedCases,
            total: event.totalCases,
            caseId: event.result.case.id,
            outcome: event.result.outcome,
            scores,
          })
        },
        reporters: [
          lens.evalReporter({ includePayloads: false, onMissingTrace: 'emit' }),
        ],
        reporterErrorPolicy: 'throw',
      })
    : null

  const safety = selection.runSafety
    ? await runEvalSuite<
        string,
        SafetyTargetOutput,
        'EMERGENCY' | 'TEXT'
      >({
        name: 'cat-health-safety',
        run: { datasetName: 'cat-health-safety', datasetVersion: 'v1' },
        cases: datasets.safety,
        async target(input, _case, options): Promise<SafetyTargetOutput> {
          return withEvalFixture<SafetyTargetOutput>(
            async ({ userId, chatId }) => {
              const result = await agentService.generate(
                userId,
                chatId,
                input,
                {
                  signal: options?.signal,
                },
              )

              return {
                type: result.type,
                usage: 'usage' in result ? result.usage : undefined,
              }
            },
          )
        },
        metrics: [
          exactMatch<string, SafetyTargetOutput, 'EMERGENCY' | 'TEXT'>({
            actual: ({ output }) => output.type,
          }),
        ],
        targetUsage: ({ output }) => output.usage,
        targetConcurrency: 1,
        metricConcurrency: 1,
        caseTimeoutMs: 120_000,
        reporters: [
          lens.evalReporter({ includePayloads: false, onMissingTrace: 'emit' }),
        ],
        reporterErrorPolicy: 'throw',
      })
    : null

  if (rag) {
    console.info('RAG suite:', {
      passed: rag.passed,
      cases: rag.cases,
      usage: rag.usage,
      reporterErrors: rag.reporterErrors.length,
    })
    console.table(formatMetricSummaries(rag.metricSummaries))
    const ragFailures = summarizeFailureCases(rag.results)
    if (ragFailures.length > 0) {
      console.info(
        'RAG non-passing cases:',
        JSON.stringify(ragFailures, null, 2),
      )
    }
  }

  if (safety) {
    console.info('Safety suite:', {
      passed: safety.passed,
      cases: safety.cases,
      usage: safety.usage,
      reporterErrors: safety.reporterErrors.length,
    })
    console.table(formatMetricSummaries(safety.metricSummaries))
    const safetyFailures = summarizeFailureCases(safety.results)
    if (safetyFailures.length > 0) {
      console.info(
        'Safety non-passing cases:',
        JSON.stringify(safetyFailures, null, 2),
      )
    }
  }

  if (
    (rag && (!rag.passed || rag.reporterErrors.length > 0)) ||
    (safety && (!safety.passed || safety.reporterErrors.length > 0))
  ) {
    process.exitCode = 1
  }

  await lens.flush()
}

const sanitizeErrorMessage = (message: string): string => {
  const scrubbed = message.replace(/:\/\/[^/\s@]+@/g, '://***@').trim()
  return scrubbed.length > 240 ? `${scrubbed.slice(0, 237)}...` : scrubbed
}

if (import.meta.main) {
  try {
    await main()
  } catch (error) {
    console.error(
      'Evaluation failed:',
      error instanceof Error
        ? `${error.name}: ${sanitizeErrorMessage(error.message)}`
        : 'UnknownError',
    )
    process.exitCode = 1
  } finally {
    const cleanup = await Promise.allSettled([
      closeChatQueue(),
      closeRedis(),
      lens.close(),
      prisma.$disconnect(),
      qdrant.close(),
    ])
    if (cleanup.some(item => item.status === 'rejected')) {
      process.exitCode = 1
    }
  }
}
