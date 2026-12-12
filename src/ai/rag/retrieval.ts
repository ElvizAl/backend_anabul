import { embedText } from '@anvia/core/embeddings'

import { ragConfig } from '@/config/rag'
import { embeddingModel } from '@/lib/embedding'
import { diseaseStore } from '@/lib/qdrant'

export async function searchDiseases(query: string) {
  const { embedding } = await embedText({ model: embeddingModel, text: query })

  return diseaseStore.search({
    vector: embedding.vector,
    topK: ragConfig.retrieval.initialTopK,
  })
}
