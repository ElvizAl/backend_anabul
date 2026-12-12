import type { ErrorHandler } from 'hono'
import { HTTPException } from 'hono/http-exception'

import { Prisma } from '@/generated/prisma/client'
import { failure } from '@/shared/utils/response'
import { AppError } from '@/shared/errors/app.error'

export const errorHandler: ErrorHandler = (err, c) => {
  if (err instanceof AppError) {
    if (err.statusCode >= 500) {
      console.error(err)

      return c.json(
        failure('Internal server error'),
        err.statusCode
      )
    }

    return c.json(
      failure(err.message, err.details),
      err.statusCode
    )
  }

  if (err instanceof HTTPException && err.status < 500) {
    const headers = new Headers(
      err.getResponse().headers
    )

    headers.delete('content-type')
    headers.delete('content-length')

    return c.json(
      failure(err.message || 'Request failed'),
      { status: err.status, headers }
    )
  }

  if (
    err instanceof Prisma.PrismaClientKnownRequestError
  ) {
    switch (err.code) {
      case 'P2002':
        return c.json(
          failure('Resource already exists'),
          409
        )

      case 'P2025':
        return c.json(
          failure('Resource not found'),
          404
        )

      case 'P2003':
        return c.json(
          failure('Resource is referenced by another record'),
          409
        )
    }
  }

  console.error(err)

  return c.json(
    failure('Internal server error'),
    500
  )
}
