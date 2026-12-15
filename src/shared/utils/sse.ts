import type { Context } from 'hono'
import { streamSSE } from 'hono/streaming'

import { readJobStreamEvents } from '@/ai/queue/chat-stream.store'
import { getChatQueue } from '@/ai/queue/chat.queue'
import { mapStreamError, parseSafeJobError } from '@/ai/streaming/stream.errors'
import { emitOutcome } from '@/ai/streaming/stream.events'
import {
  chatStreamEventSchema,
  type ChatStreamEvent,
  type RunOptions,
} from '@/ai/streaming/stream.types'
import { queueConfig } from '@/config/queue'
import { createBlockingRedisConnection } from '@/lib/redis'
import { AppError } from '@/shared/errors/app.error'

type StreamOperation = (options: RunOptions) => Promise<unknown>

export const createChatSSE = (c: Context, operation: StreamOperation) => {
  const response = streamSSE(c, async stream => {
    const controller = new AbortController()
    let sequence = 0
    let writeFailed = false
    let ended = false

    const abortRun = () => {
      controller.abort()
    }

    stream.onAbort(abortRun)
    c.req.raw.signal.addEventListener('abort', abortRun, { once: true })

    const isClosed = () =>
      writeFailed ||
      controller.signal.aborted ||
      stream.aborted ||
      stream.closed

    const emit = async (event: ChatStreamEvent) => {
      controller.signal.throwIfAborted()
      if (writeFailed || stream.aborted || stream.closed) {
        return
      }

      if (event.type === 'run_end') {
        if (ended) return
        ended = true
      }

      const validated = chatStreamEventSchema.parse(event)

      try {
        await stream.writeSSE({
          id: String(++sequence),
          event: validated.type,
          data: JSON.stringify(validated),
        })
      } catch (writeError) {
        writeFailed = true
        controller.abort()
        throw writeError
      }
    }

    try {
      await emit({ type: 'run_start' })
      const result = await operation({ signal: controller.signal, emit })
      const status = await emitOutcome(result, emit)
      await emit({ type: 'run_end', status })
    } catch (error) {
      if (isClosed()) {
        return
      }

      console.error('[Chat Stream Error]', {
        name: error instanceof Error ? error.name : 'UnknownError',
        ...(error instanceof AppError
          ? { statusCode: error.statusCode }
          : {}),
      })

      const mapped = mapStreamError(error)
      try {
        await emit({
          type: 'error',
          code: mapped.code,
          message: mapped.message,
        })
        await emit({ type: 'run_end', status: 'FAILED' })
      } catch {
        writeFailed = true
      }
    } finally {
      c.req.raw.signal.removeEventListener('abort', abortRun)
    }
  })

  response.headers.set('Cache-Control', 'no-cache, no-transform')
  response.headers.set('X-Accel-Buffering', 'no')

  return response
}

export const createJobSSE = (
  c: Context,
  params: { jobId: string; afterId?: string },
) => {
  const response = streamSSE(c, async stream => {
    const sub = createBlockingRedisConnection()
    let lastId =
      params.afterId && /^\d+-\d+$/.test(params.afterId)
        ? params.afterId
        : '0-0'
    let closed = false
    let ended = false

    const abort = () => {
      if (closed) return
      closed = true
      sub.disconnect()
    }

    stream.onAbort(abort)
    c.req.raw.signal.addEventListener('abort', abort, { once: true })

    const isClosed = () => closed || stream.aborted || stream.closed

    const writeEvent = async (event: ChatStreamEvent, eventId?: string) => {
      if (isClosed()) return

      if (event.type === 'run_end') {
        if (ended) return
        ended = true
      }

      const validated = chatStreamEventSchema.parse(event)

      try {
        await stream.writeSSE({
          ...(eventId ? { id: eventId } : {}),
          event: validated.type,
          data: JSON.stringify(validated),
        })
      } catch (writeError) {
        closed = true
        sub.disconnect()
        throw writeError
      }
    }

    const flushTailEvents = async () => {
      const tail = await readJobStreamEvents(sub, params.jobId, lastId)
      for (const entry of tail) {
        await writeEvent(entry.event, entry.id)
        lastId = entry.id
        if (ended || isClosed()) break
      }
    }

    try {
      while (!isClosed() && !ended) {
        const entries = await readJobStreamEvents(
          sub,
          params.jobId,
          lastId,
          queueConfig.chat.streamBlockMs,
        )

        if (isClosed()) break

        for (const entry of entries) {
          await writeEvent(entry.event, entry.id)
          lastId = entry.id
          if (ended || isClosed()) break
        }

        if (isClosed() || ended) break

        if (entries.length === 0) {
          const job = await getChatQueue().getJob(params.jobId)

          if (!job) {
            await flushTailEvents()
            if (!ended && !isClosed()) {
              await writeEvent({
                type: 'error',
                code: 'JOB_NOT_FOUND',
                message:
                  'Data pemrosesan konsultasi tidak ditemukan atau sudah kedaluwarsa.',
              })
              await writeEvent({ type: 'run_end', status: 'FAILED' })
            }
            break
          }

          const state = await job.getState()

          if (state === 'failed') {
            await flushTailEvents()
            if (!ended && !isClosed()) {
              const safeError = parseSafeJobError(job.failedReason)
              await writeEvent({
                type: 'error',
                code: safeError.code,
                message: safeError.message,
              })
              await writeEvent({ type: 'run_end', status: 'FAILED' })
            }
            break
          }

          if (state === 'completed') {
            await flushTailEvents()
            if (!ended && !isClosed()) {
              const status = await emitOutcome(job.returnvalue?.outcome, event =>
                writeEvent(event),
              )
              await writeEvent({ type: 'run_end', status })
            }
            break
          }

          await stream.write(': keepalive\n\n')
        }
      }
    } catch (error) {
      if (isClosed()) {
        return
      }

      console.error('[Chat Job Stream Error]', {
        jobId: params.jobId,
        name: error instanceof Error ? error.name : 'UnknownError',
      })

      if (!ended) {
        try {
          await writeEvent({
            type: 'error',
            code: 'STREAM_FAILED',
            message:
              'Proses tidak dapat diselesaikan. Periksa kembali kondisi konsultasi sebelum mencoba lagi.',
          })
          await writeEvent({ type: 'run_end', status: 'FAILED' })
        } catch {
          closed = true
        }
      }
    } finally {
      c.req.raw.signal.removeEventListener('abort', abort)
      sub.disconnect()
    }
  })

  response.headers.set('Cache-Control', 'no-cache, no-transform')
  response.headers.set('X-Accel-Buffering', 'no')
  response.headers.set('X-Job-Id', params.jobId)

  return response
}
