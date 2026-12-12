import { z } from 'zod'
import { CatGender, VaccinationStatus } from '@/generated/prisma/enums'

const birthDate = z.union([
  z.iso.date(),
  z.iso.datetime({ offset: true })
]).transform(value => new Date(value))
  .refine(date => date.getTime() <= Date.now(), 'Birth date cannot be in the future')

export const createCatSchema = z.strictObject({
  name: z.string().trim().min(1).max(100),
  breed: z.string().trim().min(1).max(100).nullish(),
  gender: z.enum(CatGender).optional(),
  birthDate: birthDate.nullish(),
  weight: z.number().positive().nullish(),
  isNeutered: z.boolean().nullish(),
  vaccinationStatus: z.enum(VaccinationStatus).optional(),
  medicalHistory: z.string().trim().max(5000).nullish()
})

export const updateCatSchema = createCatSchema.partial().refine(
  data => Object.keys(data).length > 0,
  'At least one field is required'
)

export type CreateCatInput = z.infer<typeof createCatSchema>
export type UpdateCatInput = z.infer<typeof updateCatSchema>
