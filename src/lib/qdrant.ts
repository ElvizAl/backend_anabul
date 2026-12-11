import { QdrantVectorClient } from '@anvia/qdrant'

import { env } from '@/config/env'
import { ragConfig } from '@/config/rag'
import type { Disease } from '@/ai/rag/disease.schema'

export const qdrant = new QdrantVectorClient({
  url: env.QDRANT_URL,
})

export const diseaseStore = qdrant.vectorStore<Disease>({
  collectionName: ragConfig.collection.name,
  dimensions: ragConfig.embedding.dimensions,
  metric: ragConfig.collection.metric,
  mode: 'dense',
})