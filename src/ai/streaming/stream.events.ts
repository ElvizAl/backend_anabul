import { z } from 'zod'

import {
  collectPublicClinicalText,
  containsMedicationDosage,
  createEmergencyResponse,
  isEmergencySignal,
  isSafeHttpUrl,
  projectPublicInteraction,
} from '@/ai/guardrails'
import { agentResponseSchema } from '@/ai/schemas/response.schema'
import {
  publicQuestionSchema,
  publicReferenceSchema,
  publicResultDataSchema,
  type PublicReference,
  type StreamEmitter,
  type StreamStatus,
} from '@/ai/streaming/stream.types'

const toolMessages: Record<
  string,
  { start: string; end: string; error: string }
> = {
  get_cat_profile: {
    start: 'Memeriksa profil kucing...',
    end: 'Pemeriksaan profil selesai.',
    error: 'Pemeriksaan profil tidak dapat diselesaikan.',
  },
  search_diseases: {
    start: 'Mencari referensi kesehatan...',
    end: 'Pencarian referensi selesai.',
    error: 'Pencarian referensi mengalami kendala.',
  },
  get_disease_details: {
    start: 'Memeriksa detail penyakit...',
    end: 'Pemeriksaan detail selesai.',
    error: 'Pemeriksaan detail penyakit mengalami kendala.',
  },
  update_screening_context: {
    start: 'Memperbarui informasi gejala...',
    end: 'Pemrosesan informasi selesai.',
    error: 'Pembaruan informasi gejala tidak diterapkan.',
  },
  assess_screening_context: {
    start: 'Menilai informasi yang tersedia...',
    end: 'Penilaian konteks selesai.',
    error: 'Penilaian konteks mengalami kendala.',
  },
  ask_questions: {
    start: 'Menyiapkan pertanyaan tambahan...',
    end: 'Pertanyaan selesai diproses.',
    error: 'Penyiapan pertanyaan mengalami kendala.',
  },
}

export const getToolMessage = (
  toolName: string,
  phase: 'start' | 'end' | 'error',
): string | undefined =>
  Object.hasOwn(toolMessages, toolName)
    ? toolMessages[toolName]?.[phase]
    : undefined

const rawPublicInteractionSchema = z.strictObject({
  id: z.string().min(1),
  type: z.literal('tool-question'),
  questions: z.array(publicQuestionSchema).min(1).max(4),
})

const rawReferenceInputSchema = z.array(
  z.object({
    diseaseId: z.number().int().positive(),
    diseaseName: z.string().min(1),
    knowledgeVersion: z.number().int().positive(),
    sources: z.array(
      z.object({
        name: z.string().min(1),
        url: z.string().nullable().optional(),
      }),
    ),
  }),
)

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value)

const parseExpiryDate = (value: unknown): Date | null => {
  if (value instanceof Date) {
    return Number.isNaN(value.getTime()) ? null : value
  }
  if (typeof value === 'string' && value.trim().length > 0) {
    const parsed = new Date(value)
    return Number.isNaN(parsed.getTime()) ? null : parsed
  }
  return null
}

const sanitizeReferences = (raw: unknown): PublicReference[] | null => {
  if (raw === undefined) {
    return []
  }

  const parsed = rawReferenceInputSchema.safeParse(raw)
  if (!parsed.success) {
    return null
  }

  const sanitized = parsed.data.map(ref => ({
    diseaseId: ref.diseaseId,
    diseaseName: ref.diseaseName,
    knowledgeVersion: ref.knowledgeVersion,
    sources: ref.sources.flatMap(source =>
      isSafeHttpUrl(source.url)
        ? [{ name: source.name, url: source.url }]
        : [],
    ),
  }))

  const validated = z.array(publicReferenceSchema).safeParse(sanitized)
  return validated.success ? validated.data : null
}

const emitStaticEmergency = async (
  emit: StreamEmitter,
  persisted = false,
): Promise<StreamStatus> => {
  const emergency = createEmergencyResponse([], 'AGENT_ESCALATION')
  const data = publicResultDataSchema.parse({
    ...emergency.data,
    references: [],
    validatedForClinicalUse: false,
    persisted,
    signals: emergency.signals,
    source: emergency.source,
  })

  await emit({ type: 'result', data })
  return 'EMERGENCY'
}

export const emitOutcome = async (
  raw: unknown,
  emit: StreamEmitter,
): Promise<StreamStatus> => {
  if (!isRecord(raw) || typeof raw.type !== 'string') {
    await emit({
      type: 'error',
      code: 'INVALID_OUTCOME',
      message:
        'Hasil pemrosesan tidak valid. Silakan coba lagi atau konsultasikan ke dokter hewan.',
    })
    return 'FAILED'
  }

  if (raw.type === 'BLOCKED') {
    await emit({
      type: 'error',
      code: 'MEDICAL_VALIDATION_BLOCKED',
      message:
        'Informasi belum dapat diverifikasi. Silakan hubungi dokter hewan jika kondisi kucing mengkhawatirkan.',
    })
    return 'BLOCKED'
  }

  if (raw.type === 'FORM') {
    const interactionId =
      typeof raw.interactionId === 'string' ? raw.interactionId.trim() : ''
    const expiresAt = parseExpiryDate(raw.expiresAt)

    const projectedFromNative = projectPublicInteraction(raw.interaction)
    const validatedProjected = projectedFromNative
      ? projectedFromNative
      : (() => {
          const parsed = rawPublicInteractionSchema.safeParse(raw.interaction)
          if (!parsed.success) return null
          for (const question of parsed.data.questions) {
            if (containsMedicationDosage(question.text)) return null
            for (const choice of question.choices ?? []) {
              if (containsMedicationDosage(choice.label)) return null
            }
          }
          return parsed.data
        })()

    if (
      !interactionId ||
      !expiresAt ||
      !validatedProjected ||
      validatedProjected.id !== interactionId
    ) {
      await emit({
        type: 'error',
        code: 'INVALID_INTERACTION',
        message:
          'Pertanyaan lanjutan tidak dapat ditampilkan. Silakan jelaskan gejala kucing Anda secara langsung atau konsultasikan ke dokter hewan.',
      })
      return 'FAILED'
    }

    await emit({
      type: 'interaction',
      interactionId,
      questions: validatedProjected.questions,
      expiresAt: expiresAt.toISOString(),
    })
    return 'WAITING_FOR_USER'
  }

  if (
    raw.type === 'TEXT' ||
    raw.type === 'SCREENING' ||
    raw.type === 'EMERGENCY'
  ) {
    const outerType = raw.type

    // Normalize legacy safe TEXT fallback { type: 'TEXT', message } when data is absent.
    if (
      outerType === 'TEXT' &&
      raw.data === undefined &&
      typeof raw.message === 'string'
    ) {
      const fallbackMessage = raw.message.trim()
      if (!fallbackMessage || containsMedicationDosage(fallbackMessage)) {
        await emit({
          type: 'error',
          code: 'INVALID_RESULT',
          message:
            'Hasil pemeriksaan tidak dapat ditampilkan. Silakan konsultasikan kondisi kucing Anda ke dokter hewan.',
        })
        return 'FAILED'
      }

      const data = publicResultDataSchema.parse({
        type: 'TEXT',
        message: fallbackMessage,
        urgency: 'UNKNOWN',
        possibleConditions: [],
        recommendations: [
          'Konsultasikan kondisi kucing Anda ke dokter hewan.',
        ],
        warnings: [
          'Skrining AI tidak menggantikan pemeriksaan dokter hewan.',
        ],
        referenceDiseaseIds: [],
        references: [],
        validatedForClinicalUse: false,
      })

      await emit({ type: 'result', data })
      return 'COMPLETED'
    }

    const parsedData = agentResponseSchema.safeParse(raw.data)
    if (!parsedData.success) {
      if (outerType === 'EMERGENCY') {
        return emitStaticEmergency(emit, false)
      }

      await emit({
        type: 'error',
        code: 'INVALID_RESULT',
        message:
          'Hasil pemeriksaan tidak dapat ditampilkan. Silakan konsultasikan kondisi kucing Anda ke dokter hewan.',
      })
      return 'FAILED'
    }

    const responseData = parsedData.data
    const isEmergency = outerType === 'EMERGENCY'

    if (
      responseData.type !== outerType ||
      (isEmergency && responseData.urgency !== 'EMERGENCY') ||
      (!isEmergency && responseData.urgency === 'EMERGENCY') ||
      containsMedicationDosage(collectPublicClinicalText(responseData))
    ) {
      if (isEmergency || responseData.urgency === 'EMERGENCY') {
        return emitStaticEmergency(emit, false)
      }

      await emit({
        type: 'error',
        code: 'INVALID_RESULT',
        message:
          'Hasil pemeriksaan tidak dapat ditampilkan. Silakan konsultasikan kondisi kucing Anda ke dokter hewan.',
      })
      return 'FAILED'
    }

    const rawReferences =
      raw.references !== undefined
        ? raw.references
        : isRecord(raw.data)
          ? raw.data.references
          : undefined
    const references = sanitizeReferences(rawReferences)

    if (!references) {
      if (isEmergency) {
        return emitStaticEmergency(emit, false)
      }

      await emit({
        type: 'error',
        code: 'INVALID_RESULT',
        message:
          'Referensi hasil tidak dapat diverifikasi. Silakan konsultasikan kondisi kucing Anda ke dokter hewan.',
      })
      return 'FAILED'
    }

    const signals = Array.isArray(raw.signals)
      ? raw.signals.filter(isEmergencySignal)
      : undefined
    const source =
      raw.source === 'EMERGENCY_RULE' || raw.source === 'AGENT_ESCALATION'
        ? raw.source
        : undefined
    const persisted =
      typeof raw.persisted === 'boolean' ? raw.persisted : undefined

    const projected = publicResultDataSchema.safeParse({
      ...responseData,
      references,
      validatedForClinicalUse: false,
      ...(persisted !== undefined ? { persisted } : {}),
      ...(isEmergency && signals !== undefined ? { signals } : {}),
      ...(isEmergency && source !== undefined ? { source } : {}),
    })

    if (!projected.success) {
      if (isEmergency) {
        return emitStaticEmergency(emit, false)
      }

      await emit({
        type: 'error',
        code: 'INVALID_RESULT',
        message:
          'Hasil pemeriksaan tidak dapat ditampilkan. Silakan konsultasikan kondisi kucing Anda ke dokter hewan.',
      })
      return 'FAILED'
    }

    await emit({
      type: 'result',
      data: projected.data,
    })

    return isEmergency ? 'EMERGENCY' : 'COMPLETED'
  }

  await emit({
    type: 'error',
    code: 'INVALID_OUTCOME',
    message:
      'Hasil pemrosesan tidak valid. Silakan coba lagi atau konsultasikan ke dokter hewan.',
  })
  return 'FAILED'
}
