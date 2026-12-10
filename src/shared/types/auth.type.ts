import type { Role } from '@/generated/prisma/enums'

export type AuthUser = {
  id: string
  role: Role
  sessionId: string
}

export type AuthEnv = {
  Variables: {
    user: AuthUser
  }
}