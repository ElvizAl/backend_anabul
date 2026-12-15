import {
  createEmergencyResponse,
  detectEmergency,
  detectEmergencyFromAnswers,
  resolveAnsweredQuestions,
} from '@/ai/guardrails'
import {
  assertNoActiveChatJob,
  getChatQueue,
  type ChatJobProgress,
} from '@/ai/queue/chat.queue'
import { agentService, withChatLock } from '@/ai/runtime/agent.service'
import { interactionService } from '@/ai/runtime/interaction.service'
import { screeningResultService } from '@/ai/runtime/screening-result.service'
import { parseSafeJobError } from '@/ai/streaming/stream.errors'
import {
  isChatLocked,
  releaseActiveChatJob,
  setActiveChatJob,
} from '@/lib/chat-lock'
import { prisma } from '@/lib/prisma'
import type { AnswerInteractionInput } from '@/modules/chat/chat.schema'
import {
  assertAgentDevelopment,
  chatService,
  touchChatUpdatedAt,
} from '@/modules/chat/chat.service'
import { AppError } from '@/shared/errors/app.error'

type PublicJobStatus = 'QUEUED' | 'PROCESSING' | 'COMPLETED' | 'FAILED'

const mapBullStateToPublicStatus = (state: string): PublicJobStatus => {
  switch (state) {
    case 'completed':
      return 'COMPLETED'
    case 'failed':
      return 'FAILED'
    case 'active':
      return 'PROCESSING'
    default:
      return 'QUEUED'
  }
}

const isProgressObject = (value: unknown): value is ChatJobProgress =>
  typeof value === 'object' &&
  value !== null &&
  !Array.isArray(value) &&
  'stage' in value &&
  'message' in value

export const chatJobService = {
  async enqueueMessage(userId: string, chatId: string, message: string) {
    assertAgentDevelopment()

    const trimmed = message.trim()
    if (!trimmed) {
      throw new AppError('Invalid message', 400)
    }

    const context = await agentService.getContext(userId, chatId)

    const emergency = detectEmergency(trimmed)
    if (emergency.detected) {
      const response = createEmergencyResponse(
        emergency.signals,
        'EMERGENCY_RULE',
      )

      if (await isChatLocked(chatId)) {
        return {
          mode: 'IMMEDIATE' as const,
          chatId,
          kind: 'MESSAGE' as const,
          status: 'EMERGENCY' as const,
          result: {
            ...response,
            persisted: false as const,
          },
        }
      }

      const recorded = await screeningResultService.recordEmergency(
        context,
        response,
      )
      await touchChatUpdatedAt(userId, chatId)

      return {
        mode: 'IMMEDIATE' as const,
        chatId,
        kind: 'MESSAGE' as const,
        status: 'EMERGENCY' as const,
        result: recorded,
      }
    }

    const jobId = await withChatLock(chatId, async () => {
      await assertNoActiveChatJob(chatId)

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
      })

      const pending = await prisma.agentInteraction.findFirst({
        where: {
          chatId,
          status: {
            in: ['PENDING', 'PROCESSING'],
          },
        },
        select: { id: true },
      })

      if (pending) {
        throw new AppError('Pending interaction exists', 409)
      }

      const reservedJobId = crypto.randomUUID()
      await setActiveChatJob(chatId, reservedJobId)
      return reservedJobId
    })

    try {
      await getChatQueue().add(
        'send-message',
        {
          kind: 'MESSAGE',
          userId,
          chatId,
          message: trimmed,
        },
        { jobId },
      )
    } catch {
      await releaseActiveChatJob(chatId, jobId).catch(() => undefined)
      throw new AppError('Failed to enqueue chat job', 503)
    }

    return {
      mode: 'QUEUED' as const,
      jobId,
      chatId,
      kind: 'MESSAGE' as const,
      status: 'QUEUED' as const,
    }
  },

  async enqueueInteraction(
    userId: string,
    chatId: string,
    interactionId: string,
    input: AnswerInteractionInput,
  ) {
    assertAgentDevelopment()

    const context = await agentService.getContext(userId, chatId)

    const reservation = await withChatLock(chatId, async () => {
      await assertNoActiveChatJob(chatId)

      const validated = await interactionService.validatePending(
        context,
        interactionId,
        input,
      )

      const answered = resolveAnsweredQuestions(
        validated.interactionRequest,
        validated.response,
      )

      const emergency = detectEmergencyFromAnswers(answered)
      if (emergency.detected) {
        const claimed = await interactionService.claim(
          context,
          interactionId,
          input,
        )

        try {
          const recorded = await screeningResultService.recordEmergency(
            context,
            createEmergencyResponse(emergency.signals, 'EMERGENCY_RULE'),
          )
          await touchChatUpdatedAt(userId, chatId)

          return {
            mode: 'IMMEDIATE' as const,
            chatId,
            kind: 'INTERACTION' as const,
            interactionId,
            status: 'EMERGENCY' as const,
            result: recorded,
          }
        } catch (error) {
          await interactionService.cancel(claimed.id).catch(() => undefined)
          throw error
        }
      }

      const reservedJobId = crypto.randomUUID()
      await setActiveChatJob(chatId, reservedJobId)

      return {
        mode: 'RESERVE' as const,
        jobId: reservedJobId,
      }
    })

    if (reservation.mode === 'IMMEDIATE') {
      return reservation
    }

    try {
      await getChatQueue().add(
        'answer-interaction',
        {
          kind: 'INTERACTION',
          userId,
          chatId,
          interactionId,
          input,
        },
        { jobId: reservation.jobId },
      )
    } catch {
      await releaseActiveChatJob(chatId, reservation.jobId).catch(
        () => undefined,
      )
      throw new AppError('Failed to enqueue chat job', 503)
    }

    return {
      mode: 'QUEUED' as const,
      jobId: reservation.jobId,
      chatId,
      kind: 'INTERACTION' as const,
      interactionId,
      status: 'QUEUED' as const,
    }
  },

  async assertJobAccess(userId: string, chatId: string, jobId: string) {
    await chatService.findById(userId, chatId)

    const job = await getChatQueue().getJob(jobId)
    if (!job || job.data.userId !== userId || job.data.chatId !== chatId) {
      throw new AppError('Chat job not found', 404)
    }

    return job
  },

  async getJobStatus(userId: string, chatId: string, jobId: string) {
    const job = await this.assertJobAccess(userId, chatId, jobId)
    const state = await job.getState()
    const status = mapBullStateToPublicStatus(state)

    return {
      jobId,
      chatId,
      kind: job.data.kind,
      ...(job.data.kind === 'INTERACTION'
        ? { interactionId: job.data.interactionId }
        : {}),
      status,
      outcomeStatus:
        state === 'completed' ? (job.returnvalue?.status ?? null) : null,
      progress: isProgressObject(job.progress) ? job.progress : null,
      result: state === 'completed' ? (job.returnvalue?.outcome ?? null) : null,
      error: state === 'failed' ? parseSafeJobError(job.failedReason) : null,
      createdAt: new Date(job.timestamp).toISOString(),
      startedAt: job.processedOn
        ? new Date(job.processedOn).toISOString()
        : null,
      finishedAt: job.finishedOn
        ? new Date(job.finishedOn).toISOString()
        : null,
    }
  },
}
