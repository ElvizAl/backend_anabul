import { Agent, createMiddleware } from '@anvia/core'

import type { AgentContext } from '@/ai/context/context.schema'
import { contextService } from '@/ai/context/context.service'
import {
  createEvidenceLedger,
  createEvidenceStore,
  createMedicalGuardrails,
} from '@/ai/guardrails'
import { CAT_HEALTH_INSTRUCTIONS } from '@/ai/prompts/cat-health.prompt'
import { diseaseSchema, type Disease } from '@/ai/rag/disease.schema'
import { agentResponseSchema } from '@/ai/schemas/response.schema'
import { createCatHealthTools } from '@/ai/tools'
import { aiConfig } from '@/config/ai'
import { lensObserver } from '@/lib/lens'
import { llm } from '@/lib/llm'
import { createChatMemory } from '@/lib/memory'

const PURE_GREETING_PATTERN =
  /^(?:halo|hai|hi|hello|selamat\s+(?:pagi|siang|sore|malam)|permisi|terima\s+kasih|makasih|thanks?)[\s!.,?]*$/i

const GENERAL_INTRO_GREETING_PATTERN =
  /^(?:halo|hai|hi|hello)\b[^?]{0,80}\b(?:bertanya|tanya)\b.*\bkesehatan\s+kucing\b[^?]*$/i

const SCREENING_ONBOARDING_PATTERN =
  /\b(?:bagaimana|gimana|cara)\s+(?:memulai|mulai)\s+skrining\b/i

/**
 * Returns true when an educational-mode input should ground itself with a single
 * search_diseases call before generating a response (skipping pure greetings and onboarding).
 */
export const shouldRequireEducationalSearch = (input: string): boolean => {
  const normalized = input.normalize('NFKC').replace(/\s+/g, ' ').trim()
  if (normalized.length === 0) {
    return false
  }

  return !(
    PURE_GREETING_PATTERN.test(normalized) ||
    GENERAL_INTRO_GREETING_PATTERN.test(normalized) ||
    SCREENING_ONBOARDING_PATTERN.test(normalized)
  )
}

export type EducationalAspect =
  | 'symptoms'
  | 'treatment'
  | 'prevention'
  | 'general'

const SYMPTOMS_ASPECT_PATTERN = /\b(?:gejala|tanda|ciri)\b/
const TREATMENT_ASPECT_PATTERN =
  /\b(?:penanganan|pengobatan|terapi|diobati|mengobati|perawatan)\b/
const PREVENTION_ASPECT_PATTERN =
  /\b(?:cegah|dicegah|pencegahan|mencegah|pengurangan\s+risiko|mengurangi\s+risiko)\b/

export const detectEducationalAspect = (input: string): EducationalAspect => {
  const normalized = input
    .toLowerCase()
    .normalize('NFKC')
    .replace(/\s+/g, ' ')
    .trim()

  const asksSymptoms = SYMPTOMS_ASPECT_PATTERN.test(normalized)
  const asksTreatment = TREATMENT_ASPECT_PATTERN.test(normalized)
  const asksPrevention = PREVENTION_ASPECT_PATTERN.test(normalized)
  const matchCount = [asksSymptoms, asksTreatment, asksPrevention].filter(
    Boolean,
  ).length

  if (matchCount !== 1) {
    return 'general'
  }

  if (asksSymptoms) return 'symptoms'
  if (asksTreatment) return 'treatment'
  return 'prevention'
}

const selectDiseaseSectionsForAspect = (
  disease: Disease,
  aspect: EducationalAspect,
): Array<[string, string | null]> => {
  switch (aspect) {
    case 'symptoms':
      return [
        ['Gejala umum', disease.commonSigns],
        ['Tanda khas', disease.characteristicSigns],
      ]
    case 'treatment':
      return [
        ['Penanganan', disease.treatment],
        ['Peringatan', disease.warnings],
      ]
    case 'prevention':
      return [
        ['Pencegahan', disease.prevention],
        ['Peringatan', disease.warnings],
      ]
    case 'general':
      return [
        ['Deskripsi', disease.description],
        ['Gejala umum', disease.commonSigns],
        ['Tanda khas', disease.characteristicSigns],
        ['Tanda darurat', disease.emergencySigns],
        ['Penanganan', disease.treatment],
        ['Pencegahan', disease.prevention],
        ['Peringatan', disease.warnings],
      ]
  }
}

export const projectEducationalSearchOutput = (
  rawResult: string,
  aspect: EducationalAspect,
): string | undefined => {
  let parsed: unknown
  try {
    parsed = JSON.parse(rawResult)
  } catch {
    return undefined
  }

  if (!Array.isArray(parsed) || parsed.length === 0) {
    return undefined
  }

  const formattedEntries: string[] = []

  for (const item of parsed) {
    if (typeof item !== 'object' || item === null || !('document' in item)) {
      continue
    }

    const validDisease = diseaseSchema.safeParse(
      (item as { document: unknown }).document,
    )
    if (!validDisease.success) {
      continue
    }

    const disease = validDisease.data
    const alt =
      disease.alternateName.trim().length > 0
        ? ` (${disease.alternateName.trim()})`
        : ''
    const diseaseTitle = `${disease.name}${alt}`
    const felineLabel = /kucing|feline/i.test(diseaseTitle)
      ? diseaseTitle
      : `${diseaseTitle} pada kucing`

    const sectionLines = selectDiseaseSectionsForAspect(disease, aspect)
      .filter(
        (entry): entry is [string, string] =>
          typeof entry[1] === 'string' && entry[1].trim().length > 0,
      )
      .map(
        ([label, text]) => `${felineLabel} — ${label}: ${text.trim()}`,
      )

    formattedEntries.push(
      [
        `ID Penyakit: ${disease.id}`,
        `Penyakit pada kucing: ${diseaseTitle}`,
        ...sectionLines,
      ].join('\n'),
    )
  }

  if (formattedEntries.length === 0) {
    return undefined
  }

  return formattedEntries.join('\n\n---\n\n')
}

export const createCatHealthAgent = async (
  context: AgentContext,
  currentUserInput: string,
) => {
  const screening = context.screeningId
    ? await contextService.get(context)
    : null

  const isTerminalScreening =
    screening !== null &&
    (screening.status === 'COMPLETED' ||
      screening.status === 'EMERGENCY' ||
      screening.status === 'CANCELLED')

  const evidence = createEvidenceLedger()

  const store = createEvidenceStore(evidence, async () =>
    context.screeningId
      ? (await contextService.get(context)).contextVersion
      : null,
  )

  const isEducationalMode =
    !context.catId || !context.screeningId || isTerminalScreening
  const enforceEducationalSearch =
    isEducationalMode && shouldRequireEducationalSearch(currentUserInput)
  const educationalAspect = detectEducationalAspect(currentUserInput)

  const agent = new Agent({
    id: aiConfig.agent.id,

    name: aiConfig.agent.name,

    model: llm,

    instructions: CAT_HEALTH_INSTRUCTIONS,

    maxTurns: aiConfig.agent.maxTurns,

    maxTokens: aiConfig.agent.maxTokens,

    temperature: aiConfig.agent.temperature,

    retries: aiConfig.agent.retries,

    outputSchema: agentResponseSchema,

    memory: {
      store: createChatMemory(context.userId, context.chatId),

      savePolicy: 'turn',
    },

    context: [
      {
        id: 'application-context',

        text: JSON.stringify({
          screeningAvailable: screening !== null,

          screeningStatus: screening?.status ?? null,

          isTerminalScreening,

          catProfileAvailable: context.catId !== null,

          workingMemory: screening?.workingMemory ?? null,

          clarificationRounds: screening?.clarificationRounds ?? 0,

          maxClarificationRounds: aiConfig.screening.maxClarificationRounds,

          contextVersion: screening?.contextVersion ?? null,

          retrievedContextVersion: screening?.retrievedContextVersion ?? null,

          requiresCurrentEvidence: true,
        }),
      },
    ],

    tools: createCatHealthTools(
      context,
      store,
      currentUserInput,
      evidence,
      { isTerminalScreening },
    ),

    guardrails: createMedicalGuardrails(evidence),

    middlewares: enforceEducationalSearch
      ? [
          createMiddleware({
            onCompletionRequest({ turn, request }) {
              if (request.tools.length === 0) {
                return undefined
              }

              if (turn === 1 && evidence.size() === 0) {
                const searchOnlyTools = request.tools.filter(
                  tool => tool.name === 'search_diseases',
                )
                if (searchOnlyTools.length === 0) {
                  return undefined
                }

                return {
                  request: {
                    ...request,
                    tools: searchOnlyTools,
                    toolChoice: 'required',
                    outputSchema: undefined,
                  },
                }
              }

              if (evidence.size() > 0) {
                return {
                  request: {
                    ...request,
                    toolChoice: 'none',
                  },
                }
              }

              return undefined
            },

            onToolOutput({ toolName, result }) {
              if (toolName !== 'search_diseases') {
                return undefined
              }

              return projectEducationalSearchOutput(result, educationalAspect)
            },
          }),
        ]
      : undefined,

    observability: {
      observers: { lens: lensObserver },
      primaryTrace: 'lens',
    },

    lifecycle: {
      async onToolFinish(event) {
        console.info('[Agent Tool]', {
          name: event.toolName,
          success: event.success,
          durationMs: event.durationMs,
        })

        if (event.toolName !== 'search_diseases') {
          return
        }

        if (
          event.success &&
          context.screeningId &&
          !isTerminalScreening &&
          evidence.size() > 0
        ) {
          const version = evidence.getVersion()
          if (version !== null) {
            await contextService.markRetrieved(context, version)
          }
        }
      },
    },
  })

  return { agent, evidence }
}
