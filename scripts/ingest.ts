import { embedDocuments } from '@anvia/core/embeddings'

import { embeddingModel } from '@/lib/embedding'
import { diseaseStore, qdrant } from '@/lib/qdrant'

import {
  diseaseDatasetSchema,
  type Disease,
} from '@/ai/rag/disease.schema'

function buildEmbeddingText(disease: Disease) {
  return [
    `Penyakit: ${disease.name}`,
    `Nama alternatif: ${disease.alternateName}`,
    `Deskripsi: ${disease.description}`,
    `Ciri-ciri umum: ${disease.commonSigns}`,
    `Tanda khas: ${disease.characteristicSigns}`,
    `Tanda darurat: ${disease.emergencySigns}`,
  ].join('\n\n')
}

async function main() {
  const file = Bun.file('data/processed/diseases.json')

  const raw = await file.json()

  const diseases = diseaseDatasetSchema.parse(raw)

  console.log(`Loaded ${diseases.length} diseases`)

  await diseaseStore.ensure()

  console.log('Collection ready')

  const { documents } = await embedDocuments({
    model: embeddingModel,

    documents: diseases,

    id: (disease) => String(disease.id),

    content: buildEmbeddingText,

    metadata: (disease) => ({
      diseaseId: disease.id,
      name: disease.name,
      slug: disease.slug,
      knowledgeVersion: disease.knowledgeVersion,
    }),
  })

  console.log(`Embedded ${documents.length} diseases`)

  await diseaseStore.upsert({
    documents,
    providerOptions: {
      wait: true,
    },
  })

  console.log('Knowledge ingestion completed')
}

try {
  await main()
} finally {
  await qdrant.close()
}