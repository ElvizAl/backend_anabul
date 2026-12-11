import app from '@/app'
import { env } from '@/config/env'
import { scheduleSessionCleanup } from '@/modules/auth/session-cleanup'

scheduleSessionCleanup()

console.log(
  `Server running at http://localhost:${env.PORT}`
)

export default {
  port: env.PORT,
  fetch: app.fetch
}
