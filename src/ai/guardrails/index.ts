import { defineGuardrailPolicy } from '@anvia/core/guardrails'

import type { EvidenceLedger } from '@/ai/guardrails/evidence'
import { emergencyInputGuardrail } from '@/ai/guardrails/input.guardrail'
import { createMedicalOutputGuardrail } from '@/ai/guardrails/output.guardrail'

export const createMedicalGuardrails = (evidence: EvidenceLedger) =>
  defineGuardrailPolicy({
    id: 'cat-health-medical-policy',
    mode: 'enforce',
    input: [emergencyInputGuardrail],
    output: [createMedicalOutputGuardrail(evidence)],
  })

export {
  canonicalizeConditions,
  isSafeHttpUrl,
  resolveReferences,
  validateCitations,
  type ResolvedReference,
} from '@/ai/guardrails/citation.guardrail'
export {
  clinicalFactUpdateSchema,
  hasUserEvidence,
  type ClinicalFactUpdate,
} from '@/ai/guardrails/clinical-fact.guardrail'
export {
  buildTrustedResumeUserInput,
  createEmergencyResponse,
  detectEmergency,
  detectEmergencyFromAnswers,
  emergencyRules,
  isEmergencySignal,
  resolveAnsweredQuestions,
  type AnsweredQuestion,
  type EmergencyGuidanceResult,
  type EmergencySignal,
  type EmergencySource,
} from '@/ai/guardrails/emergency.guardrail'
export {
  createEvidenceLedger,
  createEvidenceStore,
  type EvidenceLedger,
} from '@/ai/guardrails/evidence'
export { emergencyInputGuardrail } from '@/ai/guardrails/input.guardrail'
export {
  collectPublicClinicalText,
  containsMedicationDosage,
  createMedicalOutputGuardrail,
  DOSAGE_PATTERN,
  projectPublicInteraction,
  SAFE_BLOCKED_MESSAGE,
  validateStructuredOutput,
  type PublicToolQuestionInteraction,
  type StructuredOutputValidation,
} from '@/ai/guardrails/output.guardrail'
export {
  assessScreeningReadiness,
  type ScreeningReadinessResult,
} from '@/ai/guardrails/readiness.guardrail'
