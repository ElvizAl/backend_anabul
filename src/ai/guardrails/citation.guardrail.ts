import type { EvidenceLedger } from '@/ai/guardrails/evidence'
import type { AgentResponse } from '@/ai/schemas/response.schema'

export type ResolvedReference = {
  diseaseId: number
  diseaseName: string
  knowledgeVersion: number
  sources: Array<{
    name: string
    url: string
  }>
}

export const isSafeHttpUrl = (url: string | null | undefined): url is string => {
  if (!url) return false

  try {
    const parsed = new URL(url)
    return parsed.protocol === 'http:' || parsed.protocol === 'https:'
  } catch {
    return false
  }
}

export const validateCitations = (
  output: AgentResponse,
  evidence: EvidenceLedger,
) => {
  const requestedIds = [
    ...new Set([
      ...output.referenceDiseaseIds,
      ...output.possibleConditions.map(condition => condition.diseaseId),
    ]),
  ]

  const invalidIds = requestedIds.filter(id => !evidence.has(id))
  const missingCitations = output.possibleConditions.filter(
    condition => !output.referenceDiseaseIds.includes(condition.diseaseId),
  )

  return {
    valid: invalidIds.length === 0 && missingCitations.length === 0,
    invalidIds,
    missingCitations,
  }
}

export const canonicalizeConditions = (
  output: AgentResponse,
  evidence: EvidenceLedger,
): AgentResponse => ({
  ...output,
  possibleConditions: output.possibleConditions.map(condition => ({
    ...condition,
    name: evidence.get(condition.diseaseId)?.name ?? condition.name,
  })),
  referenceDiseaseIds: [...new Set(output.referenceDiseaseIds)],
})

export const resolveReferences = (
  output: AgentResponse,
  evidence: EvidenceLedger,
): ResolvedReference[] =>
  [...new Set(output.referenceDiseaseIds)].flatMap(id => {
    const disease = evidence.get(id)
    if (!disease) return []

    return [
      {
        diseaseId: disease.id,
        diseaseName: disease.name,
        knowledgeVersion: disease.knowledgeVersion,
        sources: disease.sources.flatMap(source =>
          isSafeHttpUrl(source.url)
            ? [{ name: source.name, url: source.url }]
            : [],
        ),
      },
    ]
  })
