import { zValidator } from '@hono/zod-validator'
import type { ValidationTargets } from 'hono'
import type { ZodType } from 'zod'

import { AppError } from '@/shared/errors/app.error'

export const validate = <
  T extends ZodType,
  Target extends keyof ValidationTargets
>(
  target: Target,
  schema: T
) => {
  return zValidator(target, schema, (result) => {
    if (!result.success) {
      throw new AppError(
        'Validation failed',
        400,
        result.error.issues.map((issue) => ({
          field: issue.path.join('.'),
          message: issue.message
        }))
      )
    }
  })
}