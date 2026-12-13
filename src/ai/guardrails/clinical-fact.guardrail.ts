import { z } from 'zod'

import { updateContextSchema } from '@/ai/context/context.schema'

export const clinicalFactUpdateSchema = z.strictObject({
  patch: updateContextSchema,
  evidenceQuote: z.string().trim().min(1).max(2000),
})

export type ClinicalFactUpdate = z.infer<typeof clinicalFactUpdateSchema>

const normalize = (text: string) =>
  text.normalize('NFKC').replace(/\s+/g, ' ').trim().toLowerCase()

export const hasUserEvidence = (input: string, quote: string): boolean => {
  const normalizedQuote = normalize(quote)
  return normalizedQuote.length > 0 && normalize(input).includes(normalizedQuote)
}
