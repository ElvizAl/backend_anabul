import { Agent } from '@anvia/core';

import { aiConfig } from '@/config/ai';

import { llm } from '@/lib/llm';

import { createChatMemory } from '@/lib/memory';

import type {
  AgentContext,
} from '@/ai/context/context.schema';

import {
  contextService,
} from '@/ai/context/context.service';

import {
  CAT_HEALTH_INSTRUCTIONS,
} from '@/ai/prompts/cat-health.prompt';

import {
  agentResponseSchema,
} from '@/ai/schemas/response.schema';

import {
  createCatHealthTools,
} from '@/ai/tools';

export const createCatHealthAgent = async (
  context: AgentContext,
) => {
  const screening = context.screeningId
    ? await contextService.get(context)
    : null;

  let retrievalVersion: number | null = null;

  return new Agent({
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
          screeningAvailable:
            screening !== null,

          catProfileAvailable:
            context.catId !== null,

          workingMemory:
            screening?.workingMemory ?? null,

          clarificationRounds:
            screening?.clarificationRounds ?? 0,

          maxClarificationRounds:
            aiConfig.screening.maxClarificationRounds,

          contextVersion:
            screening?.contextVersion ?? null,

          retrievedContextVersion:
            screening?.retrievedContextVersion ?? null,
        }),
      },
    ],

    tools: createCatHealthTools(context),

    lifecycle: {
      async onToolStart(event) {
        if (
          event.toolName === 'search_diseases' &&
          context.screeningId
        ) {
          const current =
            await contextService.get(context);

          retrievalVersion =
            current.contextVersion;
        }
      },

      async onToolFinish(event) {
        console.info('[Agent Tool]', {
          name: event.toolName,

          success: event.success,

          durationMs: event.durationMs,
        });

        if (
          event.toolName !== 'search_diseases'
        ) {
          return;
        }

        const version = retrievalVersion;

        retrievalVersion = null;

        if (
          event.success &&
          version !== null &&
          context.screeningId
        ) {
          await contextService.markRetrieved(
            context,

            version,
          );
        }
      },
    },
  });
};
