import type { Context } from 'hono'
import { streamSSE } from 'hono/streaming'

import { emitOutcome } from '@/ai/streaming/stream.events'
import {
  chatStreamEventSchema,
  type ChatStreamEvent,
  type RunOptions,
} from '@/ai/streaming/stream.types'
import { AppError } from '@/shared/errors/app.error'

type StreamOperation = (options: RunOptions) => Promise<unknown>

const mapStreamError = (
  error: unknown,
): { code: string; message: string } => {
  if (error instanceof AppError) {
    switch (error.statusCode) {
      case 409:
        return {
          code: 'CONFLICT',
          message:
            'Permintaan tidak dapat diproses karena ada proses atau interaksi yang masih aktif.',
        }
      case 404:
        return {
          code: 'NOT_FOUND',
          message: 'Data konsultasi atau interaksi tidak ditemukan.',
        }
      case 400:
      case 422:
        return {
          code: 'INVALID_REQUEST',
          message:
            'Data yang dikirim tidak valid untuk melanjutkan konsultasi.',
        }
      case 503:
        return {
          code: 'SERVICE_UNAVAILABLE',
          message: 'Layanan belum tersedia untuk saat ini.',
        }
    }
  }

  if (error instanceof Error && error.name === 'TimeoutError') {
    return {
      code: 'STREAM_TIMEOUT',
      message:
        'Waktu pemrosesan habis. Silakan coba lagi atau konsultasikan ke dokter hewan jika kondisi darurat.',
    }
  }

  return {
    code: 'STREAM_FAILED',
    message:
      'Proses tidak dapat diselesaikan. Periksa kembali kondisi konsultasi sebelum mencoba lagi.',
  }
}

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
