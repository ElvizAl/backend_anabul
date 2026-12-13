import {
  createVectorSearchTool,
  type VectorReranker,
  type VectorStore,
} from '@anvia/core/vector-store'

import type { Disease } from '@/ai/rag/disease.schema'
import { ragConfig } from '@/config/rag'
import { embeddingModel } from '@/lib/embedding'

const GENERIC_QUERY_STOP_WORDS = new Set([
  'pada',
  'kucing',
  'penyakit',
  'feline',
  'in',
  'cats',
  'cat',
  'dan',
  'atau',
  'yang',
  'adalah',
  'dari',
  'apa',
  'saja',
  'bagaimana',
  'apakah',
  'gejala',
  'umum',
  'penanganan',
  'pencegahan',
  'risiko',
  'cara',
  'mengurangi',
  'oleh',
  'dokter',
  'hewan',
  'secara',
  'bisa',
  'dicegah',
  'jika',
  'tidak',
  'ada',
  'terbukti',
  'langkah',
  'untuk',
])

const normalizeLexicalText = (text: string): string =>
  text
    .toLowerCase()
    .normalize('NFKC')
    .replace(/[^a-z0-9\s]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()

const tokenizeCoreTerms = (text: string): string[] =>
  normalizeLexicalText(text)
    .split(' ')
    .filter(token => token.length > 0 && !GENERIC_QUERY_STOP_WORDS.has(token))

const extractCandidatePhrases = (disease: Disease): string[] => {
  const rawAliases = [
    disease.name,
    ...disease.name.split('/'),
    ...disease.alternateName.split(/[,/]/),
  ]

  const phrases = new Set<string>()
  for (const alias of rawAliases) {
    const full = normalizeLexicalText(alias)
    if (full.length >= 3) {
      phrases.add(full)
    }
    const core = tokenizeCoreTerms(alias).join(' ')
    if (core.length >= 3) {
      phrases.add(core)
    }
  }

  return [...phrases]
}

const computeLexicalNameBonus = (query: string, disease: Disease): number => {
  const normalizedQuery = normalizeLexicalText(query)
  if (!normalizedQuery) {
    return 0
  }

  const paddedQuery = ` ${normalizedQuery} `
  const queryCoreTokens = new Set(tokenizeCoreTerms(query))
  const candidatePhrases = extractCandidatePhrases(disease)

  let bestBonus = 0

  for (const phrase of candidatePhrases) {
    if (paddedQuery.includes(` ${phrase} `)) {
      return 0.35
    }

    const phraseTokens = phrase
      .split(' ')
      .filter(token => token.length > 0 && !GENERIC_QUERY_STOP_WORDS.has(token))

    if (phraseTokens.length === 0 || queryCoreTokens.size === 0) {
      continue
    }

    const overlapCount = phraseTokens.filter(token =>
      queryCoreTokens.has(token),
    ).length

    if (overlapCount === phraseTokens.length) {
      bestBonus = Math.max(bestBonus, 0.3)
    } else if (overlapCount > 0) {
      bestBonus = Math.max(bestBonus, 0.12 * (overlapCount / phraseTokens.length))
    }
  }

  return bestBonus
}

/**
 * Boosts candidates whose canonical name or aliases explicitly match the user query
 * while preserving pure dense vector ordering for symptom-only screening queries.
 */
export const rerankDiseaseResults: VectorReranker<Disease> = ({
  query,
  results,
}) =>
  results
    .map((item, index) => ({
      item,
      index,
      adjustedScore: item.score + computeLexicalNameBonus(query, item.document),
    }))
    .sort((left, right) => right.adjustedScore - left.adjustedScore || left.index - right.index)
    .map(entry => entry.item)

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

    rerank: rerankDiseaseResults,
  })
