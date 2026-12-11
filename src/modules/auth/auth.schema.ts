import { z } from 'zod'

const emailSchema = z.string()
  .trim()
  .toLowerCase()
  .max(254)
  .pipe(z.email())

export const registerSchema = z.object({
  name: z.string().trim().min(3).max(100),
  email: emailSchema,
  password: z.string().min(12).max(128)
}).strict()

export const loginSchema = z.object({
  email: emailSchema,
  password: z.string().min(1).max(128),
  deviceName: z.string().trim().min(1).max(100).optional(),
  platform: z.string().trim().min(1).max(40).optional()
}).strict()

export const refreshSchema = z.object({
  refreshToken: z.string().regex(/^[a-f0-9]{64}$/)
}).strict()

export type RegisterInput = z.infer<
  typeof registerSchema
>

export type LoginInput = z.infer<
  typeof loginSchema
>

export type RefreshInput = z.infer<
  typeof refreshSchema
>
