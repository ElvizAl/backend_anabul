import { Agent } from '@anvia/core'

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

  const agent = new Agent({
    id: aiConfig.agent.id,

    name: aiConfig.agent.name,

    model: llm,

    instructions: CAT_HEALTH_INSTRUCTIONS,

    maxTurns: aiConfig.agent.maxTurns,

    maxTokens: aiConfig.agent.maxTokens,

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
