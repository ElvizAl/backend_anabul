import { z } from 'zod'

export const idSchema = z.object({
  id: z.uuid()
})

export const updateUserSchema = z.object({
  name: z.string().trim().min(3).max(100),

  email: z.string()
    .trim()
    .toLowerCase()
    .max(254)
    .pipe(z.email())
})
  .partial()
  .strict()
  .refine(
    (data) => Object.keys(data).length > 0,
    { message: 'At least one field is required' }
  )

export const paginationSchema = z.object({
  page: z.coerce.number()
    .int()
    .min(1)
    .max(100000)
    .default(1),

  limit: z.coerce.number()
    .int()
    .min(1)
    .max(100)
    .default(10)
})

export type UpdateUserInput = z.infer<
  typeof updateUserSchema
>

export type PaginationInput = z.infer<
  typeof paginationSchema
>