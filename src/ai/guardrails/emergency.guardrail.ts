import type {
  AgentInteractionResponse,
  AgentToolQuestionRequest,
} from '@anvia/core/agent/interactions'

import type { AgentResponse } from '@/ai/schemas/response.schema'

export const emergencyRules = [
  {
    code: 'RESPIRATORY_DISTRESS',
    patterns: [
      /sesak napas/i,
      /susah napas/i,
      /sulit bernapas/i,
      /tidak bisa bernapas/i,
      /napas mulut terbuka/i,
      /difficulty breathing/i,
      /open.mouth breathing/i,
    ],
  },
  {
    code: 'URINARY_OBSTRUCTION',
    patterns: [
      /tidak bisa pipis/i,
      /nggak bisa pipis/i,
      /tidak bisa kencing/i,
      /tidak bisa buang air kecil/i,
      /(?:urin[e]?|air kencing) tidak keluar/i,
      /mengejan.*(?:pipis|kencing).*tidak keluar/i,
      /unable to urinate/i,
    ],
  },
  {
    code: 'COLLAPSE',
    patterns: [
      /kolaps/i,
      /tidak sadarkan diri/i,
      /tidak responsif/i,
      /pingsan/i,
      /unconscious/i,
    ],
  },
  {
    code: 'SEIZURE',
    patterns: [/kejang/i, /seizure/i],
  },
] as const

export type EmergencySignal = (typeof emergencyRules)[number]['code']

export type EmergencySource = 'EMERGENCY_RULE' | 'AGENT_ESCALATION'

export const isEmergencySignal = (value: unknown): value is EmergencySignal =>
  typeof value === 'string' &&
  emergencyRules.some(rule => rule.code === value)

const NEGATED_SEIZURE_PHRASE =
  /\b(?:tidak|bukan|belum|tanpa)\s+(?:pernah\s+)?(?:sedang\s+|lagi\s+)?(?:mengalami\s+|ada\s+)?(?:kejang|seizure)\b/gi

const ACTIVE_SEIZURE_CONTEXT =
  /\b(?:kucing\s+(?:saya|ku|kami|anda)|kucingku|sedang\s+kejang|lagi\s+kejang|mulai\s+kejang|baru(?:san)?\s+kejang|kejang\s+(?:berulang|terus|tidak\s+berhenti|barusan|tadi|sekarang|mendadak)|mengalami\s+kejang|serangan\s+kejang)\b/i

const EDUCATIONAL_SEIZURE_QUESTION =
  /\b(?:apa\s+(?:itu|yang\s+dimaksud|saja\s+gejala\s+umum)|bagaimana\s+penanganan\b.*\boleh\s+dokter\s+hewan|apakah\b.*\bbisa\s+dicegah|hanya\s+ingin\s+(?:belajar|tahu)|bukan\s+sedang\s+mengalami)\b/i

const hasUnexemptedSeizureSignal = (normalized: string): boolean => {
  const remaining = normalized.replace(NEGATED_SEIZURE_PHRASE, ' ').trim()
  if (!/\b(?:kejang|seizure)\b/i.test(remaining)) {
    return false
  }

  if (
    EDUCATIONAL_SEIZURE_QUESTION.test(remaining) &&
    !ACTIVE_SEIZURE_CONTEXT.test(remaining)
  ) {
    return false
  }

  return true
}

export const detectEmergency = (text: string) => {
  const normalized = text.normalize('NFKC').replace(/\s+/g, ' ').trim()
  const signals: EmergencySignal[] = emergencyRules
    .filter(rule =>
      rule.code === 'SEIZURE'
        ? hasUnexemptedSeizureSignal(normalized)
        : rule.patterns.some(pattern => pattern.test(normalized)),
    )
    .map(rule => rule.code)

  return {
    detected: signals.length > 0,
    signals,
  }
}

export const createEmergencyResponse = (
  signals: EmergencySignal[],
  source: EmergencySource = 'EMERGENCY_RULE',
) => {
  const message =
    source === 'EMERGENCY_RULE'
      ? 'Pesan Anda mengandung kemungkinan tanda darurat. Jika kondisi tersebut sedang dialami kucing Anda, segera bawa ke dokter hewan atau klinik hewan darurat. Jangan menunggu proses skrining selesai.'
      : 'Kondisi yang dijelaskan berpotensi membutuhkan penanganan darurat. Segera bawa kucing Anda ke dokter hewan atau klinik hewan darurat. Jangan menunggu proses skrining selesai.'

  const data: AgentResponse = {
    type: 'EMERGENCY',
    urgency: 'EMERGENCY',
    message,
    possibleConditions: [],
    recommendations: [
      'Segera hubungi dokter hewan.',
      'Jangan memberikan obat tanpa arahan dokter hewan.',
    ],
    warnings: [
      'Skrining AI tidak menggantikan pemeriksaan dokter hewan.',
    ],
    referenceDiseaseIds: [],
  }

  return {
    type: 'EMERGENCY' as const,
    data,
    signals,
    source,
    validatedForClinicalUse: false as const,
  }
}

export type EmergencyGuidanceResult = ReturnType<typeof createEmergencyResponse>

export type AnsweredQuestion = {
  questionId: string
  question: string
  answer: string
  rawValue: string
}

export const resolveAnsweredQuestions = (
  request: AgentToolQuestionRequest,
  response: Extract<AgentInteractionResponse, { type: 'tool-question' }>,
): AnsweredQuestion[] => {
  const questionById = new Map(
    request.questions.map(question => [question.id, question]),
  )

  const resolved: AnsweredQuestion[] = []

  for (const item of response.answers) {
    const promptQuestion = questionById.get(item.questionId)
    if (!promptQuestion) {
      continue
    }

    const matchedChoice = promptQuestion.choices?.find(
      choice => choice.value === item.value,
    )

    resolved.push({
      questionId: item.questionId,
      question: promptQuestion.text,
      answer: matchedChoice ? matchedChoice.label : item.value,
      rawValue: item.value,
    })
  }

  return resolved
}

const AFFIRMATIVE_ANSWER_PATTERN = /^(yes|ya|iya|benar)$/i

export const detectEmergencyFromAnswers = (
  answers: ReadonlyArray<{ question: string; answer: string; rawValue?: string }>,
) => {
  const signals = new Set<EmergencySignal>()

  for (const item of answers) {
    for (const signal of detectEmergency(item.answer).signals) {
      signals.add(signal)
    }

    if (item.rawValue) {
      for (const signal of detectEmergency(item.rawValue).signals) {
        signals.add(signal)
      }
    }

    const isAffirmative =
      AFFIRMATIVE_ANSWER_PATTERN.test(item.answer.trim()) ||
      (item.rawValue !== undefined &&
        AFFIRMATIVE_ANSWER_PATTERN.test(item.rawValue.trim()))

    if (isAffirmative) {
      for (const signal of detectEmergency(item.question).signals) {
        signals.add(signal)
      }
    }
  }

  return {
    detected: signals.size > 0,
    signals: [...signals],
  }
}

/**
 * Formats validated user answers as trusted provenance text without including
 * the original question text so model-generated questions cannot satisfy evidence quotes.
 */
export const buildTrustedResumeUserInput = (
  answers: ReadonlyArray<AnsweredQuestion>,
): string =>
  answers
    .map(item =>
      item.rawValue !== item.answer
        ? `[answer:${item.questionId}] ${item.answer} (${item.rawValue})`
        : `[answer:${item.questionId}] ${item.answer}`,
    )
    .join('\n')
