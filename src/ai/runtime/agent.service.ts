import type { AgentOutcome } from '@anvia/core/agent';

import { z } from 'zod';

import { prisma } from '@/lib/prisma';

import { aiConfig } from '@/config/ai';

import { AppError } from '@/shared/errors/app.error';

import {
  createCatHealthAgent,
} from '@/ai/agents/cat-health.agent';

import type {
  AgentContext,
} from '@/ai/context/context.schema';

import type {
  AgentResponse,
} from '@/ai/schemas/response.schema';

import {
  interactionService,
} from '@/ai/runtime/interaction.service';

// Prevent concurrent runs within one process.
const activeChats = new Set<string>();

export const withChatLock = async <T>(
  chatId: string,
  operation: () => Promise<T>,
): Promise<T> => {
  if (activeChats.has(chatId)) {
    throw new AppError(
      'Agent is already running',
      409,
    );
  }

  activeChats.add(chatId);

  try {
    return await operation();
  } finally {
    activeChats.delete(chatId);
  }
};

const withScreeningRun = async <T>(
  context: AgentContext,
  operation: () => Promise<T>,
): Promise<T> => {
  if (!context.screeningId) return operation();

  const where = {
    id: context.screeningId,

    chatId: context.chatId,

    chat: {
      userId: context.userId,
    },
  };

  await prisma.screening.updateMany({
    where: {
      ...where,

      status: {
        in: ['COLLECTING', 'WAITING_FOR_USER', 'ANALYZING'],
      },
    },

    data: {
      status: 'ANALYZING',
    },
  });

  try {
    return await operation();
  } finally {
    await prisma.screening.updateMany({
      where: {
        ...where,

        status: 'ANALYZING',
      },

      data: {
        status: 'COLLECTING',
      },
    });
  }
};

export const agentService = {
  async getContext(
    userId: string,
    chatId: string,
  ): Promise<AgentContext> {
    const chat = await prisma.chat.findFirst({
      where: {
        id: chatId,

        userId,
      },

      include: {
        cat: {
          select: {
            userId: true,
          },
        },

        screening: {
          select: {
            id: true,
          },
        },
      },
    });

    if (
      !chat ||
      (chat.cat && chat.cat.userId !== userId)
    ) {
      throw new AppError('Chat not found', 404);
    }

    return {
      userId,

      chatId: chat.id,

      catId: chat.catId,

      screeningId: chat.screening?.id ?? null,
    };
  },

  async handleOutcome(
    context: AgentContext,

    outcome: AgentOutcome<AgentResponse>,
  ) {
    switch (outcome.type) {
      case 'response': {
        // Draft only until Phase 5 medical
        // validation has been implemented.
        return {
          type: outcome.output.type,

          data: outcome.output,

          usage: outcome.usage,

          validatedForClinicalUse: false,
        };
      }

      case 'blocked': {
        return {
          type: 'BLOCKED',

          message:
            outcome.message ?? outcome.reason,
        };
      }

      case 'interaction': {
        const record =
          await interactionService.create(
            context,

            outcome,
          );

        return {
          type: 'FORM',

          interactionId: record.interactionId,

          interaction: outcome.interaction,

          expiresAt: record.expiresAt,
        };
      }
    }
  },

  async generate(
    userId: string,
    chatId: string,
    message: string,
  ) {
    const input = z.string()
      .trim()
      .min(1)
      .max(4000)
      .parse(message);

    const context = await this.getContext(
      userId,

      chatId,
    );

    return withChatLock(chatId, async () => {
      await prisma.agentInteraction.updateMany({
        where: {
          chatId,

          status: 'PENDING',

          expiresAt: {
            lte: new Date(),
          },
        },

        data: {
          status: 'EXPIRED',
        },
      });

      const pending =
        await prisma.agentInteraction.findFirst({
          where: {
            chatId,

            status: {
              in: ['PENDING', 'PROCESSING'],
            },
          },
        });

      if (pending) {
        throw new AppError(
          'Pending interaction exists',
          409,
        );
      }

      // Phase 5: medical input guardrails.

      return withScreeningRun(context, async () => {
        const agent =
          await createCatHealthAgent(context);

        const outcome = await agent.generate({
          prompt: input,

          session: {
            sessionId: context.chatId,

            userId: context.userId,
          },

          toolConcurrency:
            aiConfig.agent.toolConcurrency,

          abortSignal: AbortSignal.timeout(
            aiConfig.agent.timeoutMs,
          ),
        });

        return this.handleOutcome(
          context,

          outcome,
        );
      });
    });
  },

  async resume(
    userId: string,
    chatId: string,
    interactionId: string,
    input: unknown,
  ) {
    const context = await this.getContext(
      userId,

      chatId,
    );

    return withChatLock(chatId, async () => {
      const pending =
        await interactionService.claim(
          context,

          interactionId,

          input,
        );

      try {
        // Phase 5: check emergency signs
        // in validated form answers.

        return await withScreeningRun(context, async () => {
          const agent =
            await createCatHealthAgent(context);

          const outcome = await agent.resume(
            pending.continuation,

            pending.response,

            {
              toolConcurrency:
                aiConfig.agent.toolConcurrency,

              abortSignal: AbortSignal.timeout(
                aiConfig.agent.timeoutMs,
              ),
            },
          );

          const result =
            await this.handleOutcome(
              context,

              outcome,
            );

          await interactionService.complete(
            pending.id,
          );

          return result;
        });
      } catch (error) {
        await interactionService.cancel(
          pending.id,
        );

        throw error;
      }
    });
  },
};
