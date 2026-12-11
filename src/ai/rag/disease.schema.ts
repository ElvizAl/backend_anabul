import { z } from 'zod'

const sourceSchema = z.object({
  name: z.string().min(1),
  url: z.url().nullable(),
  rawUrl: z.string().optional(),
})

export const diseaseSchema = z.object({
  id: z.number().int().positive(),
  slug: z.string().min(1),
  name: z.string().min(1),
  alternateName: z.string(),

  description: z.string().min(1),
  commonSigns: z.string().min(1),
  characteristicSigns: z.string().min(1),
  emergencySigns: z.string().min(1),

  treatment: z.string().min(1),
  prevention: z.string().min(1),
  warnings: z.string().nullable(),

  sources: z.array(sourceSchema).min(1),
  pages: z.array(z.number().int().positive()).min(1),

  knowledgeVersion: z.number().int().positive(),
})

export const diseaseDatasetSchema = z
  .array(diseaseSchema)
  .length(50)
  .refine(
    (diseases) =>
      new Set(diseases.map((d) => d.id)).size === diseases.length,
    { message: 'Duplicate disease ID' },
  )
  .refine(
    (diseases) =>
      new Set(diseases.map((d) => d.slug)).size === diseases.length,
    { message: 'Duplicate disease slug' },
  )

export type Disease = z.infer<typeof diseaseSchema>