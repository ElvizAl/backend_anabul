import type { ContentfulStatusCode } from 'hono/utils/http-status'

export class AppError extends Error {
  constructor(
    message: string,
    public readonly statusCode: ContentfulStatusCode = 500,
    public readonly details?: unknown
  ) {
    super(message)
    this.name = 'AppError'
  }
}