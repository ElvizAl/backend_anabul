import { z } from 'zod'

import { AppError } from '@/shared/errors/app.error'

export type StreamErrorPayload = {
  code: string
  message: string
}

const streamErrorPayloadSchema = z.strictObject({
  code: z.string().min(1),
  message: z.string().min(1),
})

const DEFAULT_JOB_ERROR: StreamErrorPayload = {
  code: 'JOB_FAILED',
  message:
    'Proses tidak dapat diselesaikan. Periksa kembali kondisi konsultasi sebelum mencoba lagi.',
}

export const mapStreamError = (error: unknown): StreamErrorPayload => {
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

export const serializeSafeJobError = (payload: StreamErrorPayload): string =>
  JSON.stringify(streamErrorPayloadSchema.parse(payload))

export const parseSafeJobError = (
  raw?: string | null,
): StreamErrorPayload => {
  if (!raw || raw.trim().length === 0) {
    return DEFAULT_JOB_ERROR
  }

  try {
    const parsed = streamErrorPayloadSchema.safeParse(JSON.parse(raw))
    return parsed.success ? parsed.data : DEFAULT_JOB_ERROR
  } catch {
    return DEFAULT_JOB_ERROR
  }
}
