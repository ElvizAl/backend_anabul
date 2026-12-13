import type { VectorStore } from '@anvia/core/vector-store'
import { z } from 'zod'

import { diseaseSchema, type Disease } from '@/ai/rag/disease.schema'
import { diseaseStore } from '@/lib/qdrant'

export const createEvidenceLedger = () => {
  const documents = new Map<number, Disease>()
  let retrievedVersion: number | null = null

  return {
    add: (disease: Disease) => {
      documents.set(disease.id, disease)
    },
    has: (id: number) => documents.has(id),
    get: (id: number) => documents.get(id),
    ids: () => [...documents.keys()],
    size: () => documents.size,
    markVersion: (version: number | null) => {
      retrievedVersion = version
    },
    getVersion: () => retrievedVersion,
    clear: () => {
      documents.clear()
      retrievedVersion = null
    },
  }
}

export type EvidenceLedger = ReturnType<typeof createEvidenceLedger>

const retrievalResultSchema = z.array(
  z.object({
    id: z.string(),
    score: z.number(),
    document: diseaseSchema,
  }),
)

/**
 * Wraps the disease vector store per agent run to record only the documents
 * from the latest successful search along with the pre-search context version.
 */
export const createEvidenceStore = (
  evidence: EvidenceLedger,
  getContextVersion: () => Promise<number | null>,
  baseStore: VectorStore<Disease> = diseaseStore,
): VectorStore<Disease> => ({
  ensure: () => baseStore.ensure(),
  validate: () => baseStore.validate(),
  upsert: options => baseStore.upsert(options),
  ...(baseStore.delete ? { delete: options => baseStore.delete!(options) } : {}),
  ...(baseStore.inspect ? { inspect: request => baseStore.inspect!(request) } : {}),

  async search(request) {
    const version = await getContextVersion()
    evidence.clear()

    const results = await baseStore.search(request)
    const parsed = retrievalResultSchema.parse(results)

    // Mirror retrieveDocuments deduplication and topK slicing so the ledger
    // only records documents actually visible to the agent tool response.
    const bestById = new Map<string, (typeof parsed)[number]>()
    for (const item of parsed) {
      const existing = bestById.get(item.id)
      if (!existing || item.score > existing.score) {
        bestById.set(item.id, item)
      }
    }

    const visible = [...bestById.values()]
      .sort((left, right) => right.score - left.score)
      .slice(0, request.topK)

    if (visible.length > 0) {
      for (const item of visible) {
        evidence.add(item.document)
      }
      evidence.markVersion(version)
    }

    return results
  },
})
