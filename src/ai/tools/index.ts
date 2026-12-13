import type { VectorStore } from '@anvia/core/vector-store'

import type { AgentContext } from '@/ai/context/context.schema'
import type { EvidenceLedger } from '@/ai/guardrails/evidence'
import type { Disease } from '@/ai/rag/disease.schema'
import { askQuestionsTool } from '@/ai/tools/ask-questions.tool'
import { createAssessContextTool } from '@/ai/tools/assess-context.tool'
import { createGetCatProfileTool } from '@/ai/tools/get-cat-profile.tool'
import { getDiseaseDetailsTool } from '@/ai/tools/get-disease-details.tool'
import { createSearchDiseasesTool } from '@/ai/tools/search-diseases.tool'
import { createUpdateContextTool } from '@/ai/tools/update-context.tool'

export const createCatHealthTools = (
  context: AgentContext,
  store: VectorStore<Disease>,
  currentUserInput: string,
  evidence: EvidenceLedger,
  options?: { isTerminalScreening?: boolean },
) => {
  const knowledgeTools = [
    createSearchDiseasesTool(store),
    getDiseaseDetailsTool,
  ]

  // Educational chat or terminal screening follow-up: read-only knowledge tools.
  if (
    !context.catId ||
    !context.screeningId ||
    options?.isTerminalScreening
  ) {
    return knowledgeTools
  }

  // Active health screening chat.
  return [
    createGetCatProfileTool(context),
    ...knowledgeTools,
    createUpdateContextTool(context, currentUserInput),
    createAssessContextTool(context, evidence),
    askQuestionsTool,
  ]
}
