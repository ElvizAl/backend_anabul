import { createTool } from '@anvia/core'

import type { AgentContext } from '@/ai/context/context.schema'
import { contextService } from '@/ai/context/context.service'
import {
  clinicalFactUpdateSchema,
  hasUserEvidence,
} from '@/ai/guardrails/clinical-fact.guardrail'

export const createUpdateContextTool = (
  context: AgentContext,
  currentUserInput: string,
) =>
  createTool({
    name: 'update_screening_context',

    description: `
      Update clinical facts explicitly reported
      by the user in the current turn.

      Provide both patch and evidenceQuote:
      evidenceQuote must be a verbatim substring
      from the user's current input or validated
      form answer (never from questions or retrieved
      knowledge).

      Use canonical English snake_case symptom names.

      Examples:
      vomiting
      diarrhea
      loss_of_appetite
      lethargy

      Unknown information (null) must not overwrite
      previously confirmed facts without explicit
      user correction.

      Do not store suspected diseases as symptoms.

      Do not store facts inferred only from the
      medical knowledge base.
    `,

    inputSchema: clinicalFactUpdateSchema,

    async handler({ patch, evidenceQuote }) {
      if (!hasUserEvidence(currentUserInput, evidenceQuote)) {
        return {
          accepted: false,
          reason: 'User evidence not found',
        }
      }

      return {
        accepted: true,
        ...(await contextService.update(context, patch)),
      }
    },
  })
