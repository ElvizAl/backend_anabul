import { createTool } from '@anvia/core'
import { z } from 'zod'

import type { AgentContext } from '@/ai/context/context.schema'
import { contextService } from '@/ai/context/context.service'
import type { EvidenceLedger } from '@/ai/guardrails/evidence'
import { aiConfig } from '@/config/ai'

export const createAssessContextTool = (
  context: AgentContext,
  evidence: EvidenceLedger,
) =>
  createTool({
    name: 'assess_screening_context',

    description: `
      Inspect the current screening context and
      per-run retrieval evidence status.

      Identify known symptoms, missing basic
      observations, context changes, current-run
      evidence availability, and remaining
      clarification rounds.

      This tool does not diagnose diseases.

      Use retrieved knowledge to determine which
      additional questions are clinically relevant.
    `,

    inputSchema: z.object({}),

    async handler() {
      const screening = await contextService.get(context)
      const { workingMemory } = screening

      const knownSymptoms = workingMemory.symptoms.filter(
        symptom => symptom.present === true,
      )

      const observationKeys = [
        'activityLevel',
        'hydration',
        'urination',
        'stoolCondition',
      ] as const

      const missingInformation = [
        ...knownSymptoms
          .filter(symptom => !symptom.duration)
          .map(symptom => `${symptom.name}.duration`),

        ...observationKeys.filter(
          key => workingMemory.observations[key] == null,
        ),
      ]

      const remainingRounds = Math.max(
        0,
        aiConfig.screening.maxClarificationRounds -
          screening.clarificationRounds,
      )

      const hasCurrentRunEvidence =
        evidence.size() > 0 &&
        evidence.getVersion() === screening.contextVersion

      const needsRetrieval =
        knownSymptoms.length > 0 && !hasCurrentRunEvidence

      return {
        workingMemory,

        knownSymptoms,

        missingInformation,

        contextVersion: screening.contextVersion,

        retrievedContextVersion: screening.retrievedContextVersion,

        hasCurrentRunEvidence,

        currentRunEvidenceCount: evidence.size(),

        currentRunEvidenceVersion: evidence.getVersion(),

        needsRetrieval,

        canPerformRetrieval: knownSymptoms.length > 0,

        remainingClarificationRounds: remainingRounds,

        clarificationLimitReached: remainingRounds === 0,

        status:
          missingInformation.length > 0
            ? 'NEEDS_ASSESSMENT'
            : 'BASIC_CONTEXT_AVAILABLE',
      }
    },
  })
