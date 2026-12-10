import { Hono } from 'hono'
import { secureHeaders } from 'hono/secure-headers'

import { modules } from '@/modules'

import { errorHandler } from '@/shared/errors/error.handler'
import { rateLimit } from '@/shared/middlewares/rate-limit.middleware'

import { success, failure } from '@/shared/utils/response'

const app = new Hono()

// Global middleware
app.use('*', secureHeaders())

// Global rate limiting
app.use('/api/v1/*', rateLimit({
  limit: 100,
  windowMs: 60_000
}))

// Global error handling
app.onError(errorHandler)

// Not found
app.notFound((c) => {
  return c.json(
    failure('Route not found'),
    404
  )
})

// Health check
app.get('/health', (c) => {
  return c.json(success({
    status: 'ok'
  }))
})

// Register modules
app.route('/api/v1', modules)

export default app