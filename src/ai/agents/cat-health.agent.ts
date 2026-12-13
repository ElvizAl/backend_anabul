import { Agent, createMiddleware } from '@anvia/core'

import type { AgentContext } from '@/ai/context/context.schema'
import { contextService } from '@/ai/context/context.service'
import {
  createEvidenceLedger,
  createEvidenceStore,
  createMedicalGuardrails,
} from '@/ai/guardrails'
import { CAT_HEALTH_INSTRUCTIONS } from '@/ai/prompts/cat-health.prompt'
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
