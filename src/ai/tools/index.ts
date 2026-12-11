import type {
  AgentContext,
} from '@/ai/context/context.schema';

import {
  createGetCatProfileTool,
} from './get-cat-profile.tool';

import {
  searchDiseasesTool,
} from './search-diseases.tool';

import {
  getDiseaseDetailsTool,
} from './get-disease-details.tool';

import {
  createUpdateContextTool,
} from './update-context.tool';

import {
  createAssessContextTool,
} from './assess-context.tool';

import {
  askQuestionsTool,
} from './ask-questions.tool';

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