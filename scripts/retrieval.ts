import { retrieveDocuments } from '@anvia/core/vector-store'

import { embeddingModel } from '@/lib/embedding'
import { diseaseStore } from '@/lib/qdrant'
import { ragConfig } from '@/config/rag'

export async function searchDiseases(
  query: string,
  topK = ragConfig.retrieval.topK,
) {
  return retrieveDocuments({
    store: diseaseStore,
    model: embeddingModel,
    query,
    topK,
  })
}