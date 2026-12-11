import type {
  AgentContext,
} from '@/ai/context/context.schema';

import {
  createGetCatProfileTool,
} from '@/ai/tools/get-cat-profile.tool';

import {
  searchDiseasesTool,
} from '@/ai/tools/search-diseases.tool';

import {
  getDiseaseDetailsTool,
} from '@/ai/tools/get-disease-details.tool';

import {
  createUpdateContextTool,
} from '@/ai/tools/update-context.tool';

import {
  createAssessContextTool,
} from '@/ai/tools/assess-context.tool';

import {
  askQuestionsTool,
} from '@/ai/tools/ask-questions.tool';

export const createCatHealthTools = (
  context: AgentContext,
) => {
  const knowledgeTools = [
    searchDiseasesTool,

    getDiseaseDetailsTool,
  ];

  // Educational chat.
  if (!context.catId || !context.screeningId) {
    return knowledgeTools;
  }

  // Health screening chat.
  return [
    createGetCatProfileTool(context),

    ...knowledgeTools,

    createUpdateContextTool(context),

    createAssessContextTool(context),

    askQuestionsTool,
  ];
};
