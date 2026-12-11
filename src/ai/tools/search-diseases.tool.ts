import {
  createVectorSearchTool,
} from '@anvia/core/vector-store';

import { diseaseStore } from '@/lib/qdrant';
import { embeddingModel } from '@/lib/embedding';

import { ragConfig } from '@/config/rag';

export const searchDiseasesTool =
  createVectorSearchTool({
    name: 'search_diseases',

    description: `
      Search feline medical knowledge using
      confirmed clinical facts.

      Use topK 10 for nonspecific symptoms.
      Use topK 5 for more specific symptoms.

      Include relevant cat profile information
      when available.

      Refine the search query when meaningful
      new clinical facts emerge.

      Use retrieved characteristic signs
      to formulate discriminative questions.

      Never include unconfirmed symptoms.

      Similarity scores are not probabilities
      of disease.
    `,

    store: diseaseStore,

    model: embeddingModel,

    topK: ragConfig.retrieval.maxTopK,
  });