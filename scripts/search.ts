import { searchDiseases } from '@/ai/rag/retrieval'
import { qdrant } from '@/lib/qdrant'

const query = Bun.argv.slice(2).join(' ').trim()

if (!query) {
  throw new Error('Query is required')
}

try {
  const results = await searchDiseases(query)

  console.table(
    results.map((result) => ({
      id: result.id,
      disease: result.document.name,
      score: result.score.toFixed(4),
    })),
  )
} finally {
  await qdrant.close()
}