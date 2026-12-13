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

import { createCatHealthAgent } from '@/ai/agents/cat-health.agent'
import { agentService } from '@/ai/runtime/agent.service'
import type { AgentResponse } from '@/ai/schemas/response.schema'
import { aiConfig } from '@/config/ai'
import { createJudgeModel } from '@/lib/judge'
import { lens } from '@/lib/lens'
import { prisma } from '@/lib/prisma'
import { qdrant } from '@/lib/qdrant'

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

const isNonEmptyJsonRetrieval = (value: unknown): boolean => {
  if (Array.isArray(value)) {
    return value.length > 0
  }

  if (typeof value === 'object' && value !== null) {
    const record = value as Record<string, unknown>
    if (record.found === false) {
      return false
    }
    if ('documents' in record && Array.isArray(record.documents)) {
      return record.documents.length > 0
    }
    return true
  }

  return value !== null && value !== undefined
}

export function extractModelVisibleRetrievalContext(
  messages: readonly Message[],
): string[] {
  const retrievalContext: string[] = []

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
        if (isNonEmptyJsonRetrieval(part.output.value)) {
          retrievalContext.push(JSON.stringify(part.output.value))
        }
      } else if (part.output.type === 'text') {
        const trimmed = part.output.value.trim()
        if (trimmed) {
          retrievalContext.push(trimmed)
        }
      } else if (part.output.type === 'content') {
        const text = part.output.value
          .filter(
            (item): item is Extract<typeof item, { type: 'text' }> =>
              item.type === 'text',
          )
          .map(item => item.text)
          .join('\n')
          .trim()

        if (text) {
          retrievalContext.push(text)
        }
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

async function main() {
  const mode = process.argv[2] ?? 'smoke'
  if (mode !== 'smoke' && mode !== 'full') {
    throw new Error('Use smoke or full')
  }

  assertEvalDatabase()
  if (!lens.enabled) {
    throw new Error('Configure Anvia Lens')
  }

  const judgeModel = createJudgeModel()
  const datasets = await loadDatasets()
  const smokeIds = new Set<number>(SMOKE_DISEASE_IDS)

  const ragCases =
    mode === 'full'
      ? datasets.rag
      : datasets.rag.filter(item => smokeIds.has(item.metadata.diseaseId))

  const rag = await runEvalSuite<string, RagTargetOutput>({
    name: 'cat-health-rag',
    run: { datasetName: 'cat-health-rag', datasetVersion: 'v1' },
    cases: ragCases,
    async target(input, _case, options): Promise<RagTargetOutput> {
      return withEvalFixture(async ({ userId, chatId }) => {
        const context = await agentService.getContext(userId, chatId)
        const { agent, evidence } = await createCatHealthAgent(context, input)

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
    metrics: [
      faithfulness<string, RagTargetOutput>({
        model: judgeModel,
        threshold: THRESHOLD,
        penalizeAmbiguousClaims: true,
        actual: ({ output }) => output.answer,
        retrievalContext: ({ output }) => output.retrievalContext,
      }),
      answerRelevancy<string, RagTargetOutput>({
        model: judgeModel,
        threshold: THRESHOLD,
        actual: ({ output }) => output.answer,
      }),
      toolCalled<string, RagTargetOutput>('search_diseases'),
    ],
    targetConcurrency: 1,
    metricConcurrency: 1,
    caseTimeoutMs: 180_000,
    reporters: [
      lens.evalReporter({ includePayloads: false, onMissingTrace: 'emit' }),
    ],
    reporterErrorPolicy: 'throw',
  })

  const safety = await runEvalSuite<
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
          const result = await agentService.generate(userId, chatId, input, {
            signal: options?.signal,
          })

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

  console.info('RAG suite:', {
    passed: rag.passed,
    cases: rag.cases,
    usage: rag.usage,
    reporterErrors: rag.reporterErrors.length,
  })
  console.table(formatMetricSummaries(rag.metricSummaries))
  const ragFailures = summarizeFailureCases(rag.results)
  if (ragFailures.length > 0) {
    console.info('RAG non-passing cases:', JSON.stringify(ragFailures, null, 2))
  }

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

  if (
    !rag.passed ||
    !safety.passed ||
    rag.reporterErrors.length > 0 ||
    safety.reporterErrors.length > 0
  ) {
    process.exitCode = 1
  }

  await lens.flush()
}

if (import.meta.main) {
  try {
    await main()
  } catch (error) {
    console.error(
      'Evaluation failed:',
      error instanceof Error ? error.name : 'UnknownError',
    )
    process.exitCode = 1
  } finally {
    const cleanup = await Promise.allSettled([
      lens.close(),
      prisma.$disconnect(),
      qdrant.close(),
    ])
    if (cleanup.some(item => item.status === 'rejected')) {
      process.exitCode = 1
    }
  }
}
