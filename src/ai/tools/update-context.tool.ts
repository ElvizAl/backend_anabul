import { createTool } from '@anvia/core';

import {
  updateContextSchema,

  type AgentContext,
} from '@/ai/context/context.schema';

import {
  contextService,
} from '@/ai/context/context.service';

export const createUpdateContextTool = (
  context: AgentContext,
) => createTool({
  name: 'update_screening_context',

  description: `
    Update clinical facts explicitly reported
    by the user.

    Use canonical English snake_case symptom names.

    Examples:
    vomiting
    diarrhea
    loss_of_appetite
    lethargy

    Unknown information must not overwrite
    previously confirmed facts.

    Do not store suspected diseases as symptoms.

    Do not store facts inferred only from the
    medical knowledge base.
  `,

  inputSchema: updateContextSchema,

  async handler(input) {
    return contextService.update(context, input);
  },
});