import type { AgentContext } from '@/ai/context/context.schema'
import { contextService } from '@/ai/context/context.service'
import { validateCitations } from '@/ai/guardrails/citation.guardrail'
import type { EvidenceLedger } from '@/ai/guardrails/evidence'
import type { AgentResponse } from '@/ai/schemas/response.schema'

export type ScreeningReadinessResult = {
  ready: boolean
  reasons: string[]
  contextVersion: number | null
}

export const assessScreeningReadiness = async (
  context: AgentContext,
  output: AgentResponse,
  evidence: EvidenceLedger,
): Promise<ScreeningReadinessResult> => {
  const reasons: string[] = []

  if (!context.catId || !context.screeningId) {
    return {
      ready: false,
      reasons: ['screening_unavailable'],
      contextVersion: null,
    }
  }

  const screening = await contextService.get(context)

  if (screening.status !== 'COLLECTING' && screening.status !== 'ANALYZING') {
    reasons.push('screening_not_writeable')
  }

  const hasConfirmedSymptom = screening.workingMemory.symptoms.some(
    symptom => symptom.present === true,
  )
  if (!hasConfirmedSymptom) {
    reasons.push('no_confirmed_symptoms')
  }

  if (output.type !== 'SCREENING') {
    reasons.push('output_not_screening')
  }

  if (output.urgency === 'EMERGENCY') {
    reasons.push('emergency_urgency_must_escalate')
  }

  if (evidence.size() === 0) {
    reasons.push('missing_current_run_evidence')
  } else if (evidence.getVersion() !== screening.contextVersion) {
    reasons.push('stale_retrieval_evidence')
  }

  if (
    output.referenceDiseaseIds.length === 0 ||
    !validateCitations(output, evidence).valid
  ) {
    reasons.push('invalid_citations')
  }

  if (output.possibleConditions.length === 0) {
    reasons.push('missing_possible_conditions')
  }

  return {
    ready: reasons.length === 0,
    reasons,
    contextVersion: screening.contextVersion,
  }
}
