import type { AgentOutcome } from '@anvia/core/agent'
import {
  assertAgentInteractionResponse,
  parseAgentContinuation,
  parseAgentInteractionResponse,
  type AgentInteractionResponse,
  type AgentToolQuestionRequest,
} from '@anvia/core/agent/interactions'

import type { AgentContext } from '@/ai/context/context.schema'
import type { AgentResponse } from '@/ai/schemas/response.schema'
import { aiConfig } from '@/config/ai'
import { Prisma } from '@/generated/prisma/client'
import { prisma } from '@/lib/prisma'
import { AppError } from '@/shared/errors/app.error'

type InteractionOutcome = Extract<
  AgentOutcome<AgentResponse>,
  { type: 'interaction' }
>

export const interactionService = {
  async create(
    context: AgentContext,
    outcome: InteractionOutcome,
  ) {
    if (outcome.interaction.type !== 'tool-question') {
      throw new AppError('Unsupported interaction', 422)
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
            lt: aiConfig.screening.maxClarificationRounds,
          },
        },

        data: {
          status: 'WAITING_FOR_USER',

          clarificationRounds: {
            increment: 1,
          },
        },
      })

      if (updated.count !== 1) {
        throw new AppError('Clarification limit reached', 422)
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
      })
    })
  },

  async validatePending(
    context: AgentContext,
    interactionId: string,
    input: unknown,
  ) {
    const pending = await prisma.agentInteraction.findFirst({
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
    })

    if (!pending) {
      throw new AppError('Pending interaction not found', 404)
    }

    let continuation: ReturnType<typeof parseAgentContinuation>
    let interactionRequest: AgentToolQuestionRequest
    let response: Extract<AgentInteractionResponse, { type: 'tool-question' }>

    try {
      continuation = parseAgentContinuation(pending.continuation)

      if (
        continuation.agentId !== aiConfig.agent.id ||
        continuation.interaction.type !== 'tool-question' ||
        continuation.interaction.toolName !== 'ask_questions'
      ) {
        throw new AppError('Incompatible interaction continuation', 400)
      }

      interactionRequest = continuation.interaction

      const parsedResponse = parseAgentInteractionResponse(input)
      if (
        interactionRequest.id !== interactionId ||
        parsedResponse.type !== 'tool-question'
      ) {
        throw new AppError('Interaction mismatch', 400)
      }

      assertAgentInteractionResponse(interactionRequest, parsedResponse)
      response = parsedResponse
    } catch (error) {
      if (error instanceof AppError) {
        throw error
      }

      throw new AppError(
        error instanceof Error
          ? error.message
          : 'Invalid interaction response',
        400,
      )
    }

    return {
      id: pending.id,

      continuation,

      interactionRequest,

      response,
    }
  },

  async claim(
    context: AgentContext,
    interactionId: string,
    input: unknown,
  ) {
    const validated = await this.validatePending(context, interactionId, input)

    const claimed = await prisma.agentInteraction.updateMany({
      where: {
        id: validated.id,

        status: 'PENDING',

        expiresAt: {
          gt: new Date(),
        },
      },

      data: {
        status: 'PROCESSING',

        answers: JSON.parse(JSON.stringify(validated.response)),
      },
    })

    if (claimed.count !== 1) {
      throw new AppError('Interaction already claimed', 409)
    }

    return validated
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
    })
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
    })
  },
}
