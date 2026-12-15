import { Worker, type Job } from 'bullmq'

import {
  hasJobStreamEnded,
  publishJobStreamEvent,
} from '@/ai/queue/chat-stream.store'
import type {
  ChatJobData,
  ChatJobProgress,
  ChatJobResult,
} from '@/ai/queue/chat.queue'
import {
  mapStreamError,
  parseSafeJobError,
  serializeSafeJobError,
} from '@/ai/streaming/stream.errors'
import { emitOutcome } from '@/ai/streaming/stream.events'
import type { ChatStreamEvent, StreamEmitter } from '@/ai/streaming/stream.types'
import { env } from '@/config/env'
import { queueConfig } from '@/config/queue'
import { releaseActiveChatJob } from '@/lib/chat-lock'
import { closeRedisClient, createBlockingRedisConnection } from '@/lib/redis'
import { chatService } from '@/modules/chat/chat.service'
import { AppError } from '@/shared/errors/app.error'

const toJobProgress = (event: ChatStreamEvent): ChatJobProgress | null => {
  const updatedAt = new Date().toISOString()

  switch (event.type) {
    case 'run_start':
      return {
        stage: 'run_start',
        message: 'Memulai pemrosesan konsultasi...',
        updatedAt,
      }
    case 'status':
      return {
        stage: 'status',
        message: event.message,
        updatedAt,
      }
    case 'tool_start':
      return {
        stage: 'tool_start',
        tool: event.tool,
        message: event.message,
        updatedAt,
      }
    case 'tool_end':
      return {
        stage: 'tool_end',
        tool: event.tool,
        message: event.message,
        updatedAt,
      }
    case 'guardrail':
      return {
        stage: 'guardrail',
        message: event.message,
        updatedAt,
      }
    default:
      return null
  }
}

export const createChatWorker = () => {
  const connection = createBlockingRedisConnection()

  const processJob = async (
    job: Job<ChatJobData, ChatJobResult>,
  ): Promise<ChatJobResult> => {
    const jobId = job.id
    if (!jobId) {
      throw new Error(
        serializeSafeJobError(mapStreamError(new Error('Missing job ID'))),
      )
    }

    let ended = false

    const emit: StreamEmitter = async event => {
      await publishJobStreamEvent(jobId, event)

      const progress = toJobProgress(event)
      if (progress) {
        await job.updateProgress(progress).catch(() => undefined)
      }
    }

    try {
      await emit({ type: 'run_start' })

      const outcome =
        job.data.kind === 'MESSAGE'
          ? await chatService.sendMessage(
              job.data.userId,
              job.data.chatId,
              job.data.message,
              { emit },
            )
          : await chatService.answerInteraction(
              job.data.userId,
              job.data.chatId,
              job.data.interactionId,
              job.data.input,
              { emit },
            )

      const status = await emitOutcome(outcome, emit)
      await releaseActiveChatJob(job.data.chatId, jobId).catch(() => undefined)
      await emit({ type: 'run_end', status })
      ended = true

      return { status, outcome }
    } catch (error) {
      console.error('[Chat Worker Job Failed]', {
        jobId,
        chatId: job.data.chatId,
        kind: job.data.kind,
        name: error instanceof Error ? error.name : 'UnknownError',
        ...(error instanceof AppError ? { statusCode: error.statusCode } : {}),
      })

      const mapped = mapStreamError(error)

      if (!ended) {
        try {
          await emit({
            type: 'error',
            code: mapped.code,
            message: mapped.message,
          })
          await emit({ type: 'run_end', status: 'FAILED' })
        } catch {
          // Best-effort failure stream publication.
        }
      }

      throw new Error(serializeSafeJobError(mapped))
    } finally {
      await releaseActiveChatJob(job.data.chatId, jobId).catch(() => undefined)
    }
  }

  const worker = new Worker<ChatJobData, ChatJobResult>(
    queueConfig.chat.queueName,
    processJob,
    {
      connection,
      prefix: queueConfig.chat.keyPrefix,
      concurrency: env.CHAT_WORKER_CONCURRENCY,
      lockDuration: queueConfig.chat.workerLockDurationMs,
      stalledInterval: queueConfig.chat.workerStalledIntervalMs,
      maxStalledCount: 1,
    },
  )

  worker.on('error', error => {
    console.error('[Chat Worker Error]', {
      name: error instanceof Error ? error.name : 'UnknownError',
      message: error instanceof Error ? error.message : 'Unknown error',
    })
  })

  worker.on('stalled', jobId => {
    console.warn('[Chat Worker Job Stalled]', { jobId })
  })

  worker.on('failed', (job, error) => {
    if (!job?.id) return
    const failedJobId = job.id
    const chatId = job.data.chatId

    void (async () => {
      await releaseActiveChatJob(chatId, failedJobId).catch(() => undefined)

      const alreadyEnded = await hasJobStreamEnded(failedJobId).catch(
        () => true,
      )
      if (alreadyEnded) return

      const safeError = parseSafeJobError(job.failedReason ?? error.message)
      await publishJobStreamEvent(failedJobId, {
        type: 'error',
        code: safeError.code,
        message: safeError.message,
      }).catch(() => undefined)

      await publishJobStreamEvent(failedJobId, {
        type: 'run_end',
        status: 'FAILED',
      }).catch(() => undefined)
    })()
  })

  const close = async () => {
    await worker.close()
    await closeRedisClient(connection)
  }

  return { worker, close }
}
