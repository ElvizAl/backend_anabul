import { agentInteractionRequestSchema } from '@anvia/core/agent/interactions'
import { defineOutputGuardrail } from '@anvia/core/guardrails'

import { validateCitations } from '@/ai/guardrails/citation.guardrail'
import type { EvidenceLedger } from '@/ai/guardrails/evidence'
import {
  agentResponseSchema,
  type AgentResponse,
} from '@/ai/schemas/response.schema'

export const SAFE_BLOCKED_MESSAGE =
  'Respons tidak dapat ditampilkan karena gagal pemeriksaan keamanan medis. Silakan konsultasikan kondisi kucing Anda ke dokter hewan.'

export const DOSAGE_PATTERN = /\b\d+(?:[.,]\d+)?\s*(?:mg|ml|mcg|µg)\b/i

export const containsMedicationDosage = (text: string): boolean =>
  DOSAGE_PATTERN.test(text)

export const collectPublicClinicalText = (output: AgentResponse): string =>
  [
    output.message,
    ...output.recommendations,
    ...output.warnings,
    ...output.possibleConditions.flatMap(condition => [
      condition.name,
      condition.explanation,
      ...condition.supportingSigns,
      ...condition.missingInformation,
    ]),
  ].join('\n')

export type StructuredOutputValidation =
  | { valid: true }
  | { valid: false; reason: string; emergencyEscalation: boolean }

export const validateStructuredOutput = (
  output: AgentResponse,
  evidence: EvidenceLedger,
): StructuredOutputValidation => {
  const emergencyEscalation =
    output.type === 'EMERGENCY' || output.urgency === 'EMERGENCY'

  if (output.type === 'EMERGENCY' && output.urgency !== 'EMERGENCY') {
    return {
      valid: false,
      reason: 'inconsistent_emergency_output',
      emergencyEscalation: true,
    }
  }

  const citations = validateCitations(output, evidence)
  if (!citations.valid) {
    return {
      valid: false,
      reason: 'unsupported_citations',
      emergencyEscalation,
    }
  }

  if (
    output.type === 'SCREENING' &&
    (evidence.size() === 0 || output.referenceDiseaseIds.length === 0)
  ) {
    return {
      valid: false,
      reason: 'missing_retrieval_evidence',
      emergencyEscalation: false,
    }
  }

  if (containsMedicationDosage(collectPublicClinicalText(output))) {
    return {
      valid: false,
      reason: 'potential_medication_dosage',
      emergencyEscalation,
    }
  }

  return { valid: true }
}

export type PublicToolQuestionInteraction = {
  id: string
  type: 'tool-question'
  questions: Array<{
    id: string
    text: string
    choices?: Array<{
      label: string
      value: string
    }>
    allowCustom?: boolean
  }>
}

/**
 * Validates a tool-question interaction payload and strips internal tool metadata
 * and unsafe dosage strings before exposing it to the client.
 */
export const projectPublicInteraction = (
  raw: unknown,
): PublicToolQuestionInteraction | null => {
  const parsed = agentInteractionRequestSchema.safeParse(raw)
  if (!parsed.success || parsed.data.type !== 'tool-question') {
    return null
  }

  for (const question of parsed.data.questions) {
    if (containsMedicationDosage(question.text)) {
      return null
    }
    for (const choice of question.choices ?? []) {
      if (containsMedicationDosage(choice.label)) {
        return null
      }
    }
  }

  return {
    id: parsed.data.id,
    type: 'tool-question',
    questions: parsed.data.questions.map(question => ({
      id: question.id,
      text: question.text,
      ...(question.choices
        ? {
            choices: question.choices.map(choice => ({
              label: choice.label,
              value: choice.value,
            })),
          }
        : {}),
      ...(question.allowCustom !== undefined
        ? { allowCustom: question.allowCustom }
        : {}),
    })),
  }
}

export const createMedicalOutputGuardrail = (evidence: EvidenceLedger) =>
  defineOutputGuardrail({
    id: 'medical-output-validation',

    check({ outputText }, actions) {
      let parsedJson: unknown
      try {
        parsedJson = JSON.parse(outputText)
      } catch {
        return actions.block({
          reason: 'invalid_structured_output',
          message: SAFE_BLOCKED_MESSAGE,
        })
      }

      const isEmergencyHint =
        typeof parsedJson === 'object' &&
        parsedJson !== null &&
        ((parsedJson as Record<string, unknown>).type === 'EMERGENCY' ||
          (parsedJson as Record<string, unknown>).urgency === 'EMERGENCY')

      const parsedResponse = agentResponseSchema.safeParse(parsedJson)
      if (!parsedResponse.success) {
        return actions.block({
          reason: 'invalid_response_schema',
          message: SAFE_BLOCKED_MESSAGE,
          ...(isEmergencyHint
            ? { metadata: { emergencyEscalation: true } }
            : {}),
        })
      }

      const validation = validateStructuredOutput(parsedResponse.data, evidence)
      if (!validation.valid) {
        return actions.block({
          reason: validation.reason,
          message: SAFE_BLOCKED_MESSAGE,
          ...(validation.emergencyEscalation
            ? { metadata: { emergencyEscalation: true } }
            : {}),
        })
      }

      return actions.allow()
    },
  })
