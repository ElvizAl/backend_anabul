import type { AgentOutcome } from '@anvia/core/agent';

import { Prisma } from '@/generated/prisma/client';

import {
  parseAgentContinuation,
  parseAgentInteractionResponse,
  assertAgentInteractionResponse,
} from '@anvia/core/agent/interactions';

import { prisma } from '@/lib/prisma';

import { aiConfig } from '@/config/ai';

import { AppError } from '@/shared/errors/app.error';

import type {
  AgentContext,
} from '@/ai/context/context.schema';

import type {
  AgentResponse,
} from '@/ai/schemas/response.schema';

type InteractionOutcome = Extract<
  AgentOutcome<AgentResponse>,
  { type: 'interaction' }
>;

export const interactionService = {
  async create(
    context: AgentContext,
    outcome: InteractionOutcome,
  ) {
    if (
      outcome.interaction.type !== 'tool-question'
    ) {
      throw new AppError(
        'Unsupported interaction',
        422,
      );
    }

    return prisma.$transaction(async tx => {
      const updated = await tx.screening.updateMany({
        where: {
          id: context.screeningId ?? '',

          chatId: context.chatId,

          status: {
            in: ['COLLECTING', 'ANALYZING', 'WAITING_FOR_USER'],
          },

          clarificationRounds: {
            lt: aiConfig.screening
              .maxClarificationRounds,
          },
        },

        data: {
          status: 'WAITING_FOR_USER',

          clarificationRounds: {
            increment: 1,
          },
        },
      });

      if (updated.count !== 1) {
        throw new AppError(
          'Clarification limit reached',
          422,
        );
      }

      return tx.agentInteraction.create({
        data: {
          chatId: context.chatId,

          interactionId: outcome.interaction.id,

          interaction: JSON.parse(
            JSON.stringify(outcome.interaction),
          ),

          continuation: JSON.parse(
            JSON.stringify(outcome.continuation),
          ),

          expiresAt: new Date(
            Date.now() + aiConfig.interaction.ttlMs,
          ),
        },
      });
    });
  },

  async claim(
    context: AgentContext,
    interactionId: string,
    input: unknown,
  ) {
    const pending =
      await prisma.agentInteraction.findFirst({
        where: {
          interactionId,

          chatId: context.chatId,

          chat: {
            userId: context.userId,
          },

          status: 'PENDING',

          expiresAt: {
            gt: new Date(),
          },
        },
      });

    if (!pending) {
      throw new AppError(
        'Pending interaction not found',
        404,
      );
    }

    const continuation =
      parseAgentContinuation(
        pending.continuation,
      );

    let response: ReturnType<typeof parseAgentInteractionResponse>;
    try {
      response =
        parseAgentInteractionResponse(input);

      if (
        continuation.interaction.id !== interactionId ||
        response.type !== 'tool-question'
      ) {
        throw new AppError(
          'Interaction mismatch',
          400,
        );
      }

      assertAgentInteractionResponse(
        continuation.interaction,
        response,
      );
    } catch (error) {
      if (error instanceof AppError) {
        throw error;
      }

      throw new AppError(
        error instanceof Error
          ? error.message
          : 'Invalid interaction response',
        400,
      );
    }

    const claimed =
      await prisma.agentInteraction.updateMany({
        where: {
          id: pending.id,

          status: 'PENDING',

          expiresAt: {
            gt: new Date(),
          },
        },

        data: {
          status: 'PROCESSING',

          answers: JSON.parse(
            JSON.stringify(response),
          ),
        },
      });

    if (claimed.count !== 1) {
      throw new AppError(
        'Interaction already claimed',
        409,
      );
    }

    return {
      id: pending.id,

      continuation,

      response,
    };
  },

  async complete(id: string) {
    await prisma.agentInteraction.updateMany({
      where: {
        id,

        status: 'PROCESSING',
      },

      data: {
        status: 'COMPLETED',

        completedAt: new Date(),

        continuation: Prisma.DbNull,
      },
    });
  },

  async cancel(id: string) {
    await prisma.agentInteraction.updateMany({
      where: {
        id,

        status: 'PROCESSING',
      },

      data: {
        status: 'CANCELLED',
      },
    });
  },
};
