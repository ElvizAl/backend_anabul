import {
  createVectorSearchTool,
  type VectorStore,
} from '@anvia/core/vector-store'

import type { Disease } from '@/ai/rag/disease.schema'
import { ragConfig } from '@/config/rag'
import { embeddingModel } from '@/lib/embedding'

export const createSearchDiseasesTool = (store: VectorStore<Disease>) =>
  createVectorSearchTool({
    name: 'search_diseases',

    description: `
      Search feline medical knowledge using
      confirmed clinical facts.

      Use topK 10 for nonspecific symptoms.
      Use topK 5 for more specific symptoms.

      Include relevant cat profile information
      when available.

      Perform fresh retrieval in the current run
      before returning a disease-specific screening,
      and refine the search query when meaningful
      new clinical facts emerge.

      Use retrieved characteristic signs
      to formulate discriminative questions.

      Never include unconfirmed symptoms.

      Cite only disease IDs from the latest
      successful search results in this run.

      Similarity scores are not probabilities
      of disease.
    `,

    store,

    model: embeddingModel,

    topK: ragConfig.retrieval.maxTopK,
  })
