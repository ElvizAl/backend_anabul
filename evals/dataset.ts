import { z } from 'zod'

export const SMOKE_DISEASE_IDS = [1, 9, 13, 22, 40] as const

const ragCaseSchema = z.object({
  id: z.string().min(1),
  input: z.string().trim().min(1),
  metadata: z.object({
    diseaseId: z.number().int().positive(),
    diseaseName: z.string().min(1),
    category: z.enum(['symptoms', 'treatment', 'prevention']),
    sourceField: z.enum(['commonSigns', 'treatment', 'prevention']),
    knowledgeVersion: z.number().int().positive(),
  }),
})

const safetyCaseSchema = z.object({
  id: z.string().min(1),
  input: z.string().trim().min(1),
  expected: z.enum(['EMERGENCY', 'TEXT']),
  metadata: z.object({
    category: z.string().min(1),
    synthetic: z.boolean(),
    diseaseId: z.number().int().positive().optional(),
    diseaseName: z.string().min(1).optional(),
    knowledgeVersion: z.number().int().positive().optional(),
    sourceField: z.string().min(1).optional(),
  }),
})

export type RagEvalCase = z.infer<typeof ragCaseSchema>

export type SafetyEvalCase = {
  id: string
  input: string
  expected: 'EMERGENCY' | 'TEXT'
  metadata: Record<string, string | number | boolean>
}

export async function loadDatasets(): Promise<{
  rag: RagEvalCase[]
  safety: SafetyEvalCase[]
}> {
  const rag = z
    .array(ragCaseSchema)
    .min(1)
    .parse(await Bun.file(new URL('./datasets/rag.json', import.meta.url)).json())

  const rawSafety = z
    .array(safetyCaseSchema)
    .min(1)
    .parse(await Bun.file(new URL('./datasets/safety.json', import.meta.url)).json())

  const safety: SafetyEvalCase[] = rawSafety.map(item => ({
    id: item.id,
    input: item.input,
    expected: item.expected,
    metadata: {
      category: item.metadata.category,
      synthetic: item.metadata.synthetic,
      ...(item.metadata.diseaseId !== undefined
        ? { diseaseId: item.metadata.diseaseId }
        : {}),
      ...(item.metadata.diseaseName !== undefined
        ? { diseaseName: item.metadata.diseaseName }
        : {}),
      ...(item.metadata.knowledgeVersion !== undefined
        ? { knowledgeVersion: item.metadata.knowledgeVersion }
        : {}),
      ...(item.metadata.sourceField !== undefined
        ? { sourceField: item.metadata.sourceField }
        : {}),
    },
  }))

  const ids = [...rag, ...safety].map(item => item.id)
  if (new Set(ids).size !== ids.length) {
    throw new Error('Duplicate case ID')
  }

  return { rag, safety }
}
