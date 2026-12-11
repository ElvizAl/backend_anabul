import { prisma } from '@/lib/prisma'
import { env } from '@/config/env'

import { jwt } from '@/shared/utils/jwt'
import { token } from '@/shared/utils/token'
import { AppError } from '@/shared/errors/app.error'
import { checkLoginLimit, loginKey } from '@/modules/auth/login-limit'
import type { PaginationInput } from '@/modules/user/user.schema'

import type {
  RegisterInput,
  LoginInput,
  RefreshInput
} from '@/modules/auth/auth.schema'

type LoginConnection = {
  ipAddress?: string
  userAgent?: string
}

const deviceFields = {
  deviceName: true,
  platform: true,
  userAgent: true,
  ipAddress: true
} as const

// Keep password verification work comparable for unknown accounts.
const dummyHash = Bun.password.hash(token.generate(), { algorithm: 'argon2id' })

export const authService = {
  async register(input: RegisterInput) {
    const existing = await prisma.user.findUnique({
      where: {
        email: input.email
      }
    })

    if (existing) {
      throw new AppError(
        'Email already registered',
        409
      )
    }
    
    const passwordHash = await Bun.password.hash(
      input.password,
      {
        algorithm: 'argon2id'
      }
    )

    return prisma.user.create({
      data: {
        name: input.name,
        email: input.email,
        passwordHash,
        role: 'USER'
      }
    })
  },

  async login(input: LoginInput, connection: LoginConnection = {}) {
    const accountKey = loginKey(input.email)
    await checkLoginLimit(prisma, accountKey)

    const user = await prisma.user.findUnique({
      where: {
        email: input.email
      },
      select: {
        id: true,
        passwordHash: true
      }
    })

    const verified = await Bun.password.verify(
      input.password,
      user?.passwordHash ?? await dummyHash
    )
    const device = {
      deviceName: input.deviceName,
      platform: input.platform,
      ipAddress: connection.ipAddress,
      userAgent: connection.userAgent
    }
    const refreshToken = token.generate()

    const session = await prisma.$transaction(async tx => {
      // Serialize the final check and write across processes, outside Argon2.
      await tx.$queryRaw`
        SELECT 1 FROM pg_advisory_xact_lock(hashtextextended(${accountKey}, 0))
      `
      await checkLoginLimit(tx, accountKey)

      await tx.loginAttempt.create({
        data: {
          accountKey,
          userId: user?.id,
          success: !!user && verified,
          ...(user ? device : {}),
          createdAt: new Date()
        }
      })

      // Commit failures before returning a 401.
      if (!user || !verified) return null

      return tx.session.create({
        data: {
          userId: user.id,
          ...device,
          expiresAt: new Date(Date.now() + env.REFRESH_TOKEN_EXPIRES_IN * 1000),
          refreshTokens: {
            create: { tokenHash: token.hash(refreshToken) }
          }
        }
      })
    })

    if (!session) {
      throw new AppError('Invalid email or password', 401)
    }

    const accessToken = await jwt.sign(session.userId, session.id)

    return {
      accessToken,
      refreshToken,
      tokenType: 'Bearer' as const,
      expiresIn: env.JWT_EXPIRES_IN
    }
  },

  async refresh(input: RefreshInput) {
    const tokenHash = token.hash(input.refreshToken)
    const newRefreshToken = token.generate()

    const result = await prisma.$transaction(
      async (tx) => {
        const current = await tx.refreshToken.findUnique({
          where: { tokenHash }
        })

        if (!current) return null

        const now = new Date()

        // Check and lock active session
        const active = await tx.session.updateMany({
          where: {
            id: current.sessionId,
            revokedAt: null,
            expiresAt: { gt: now }
          },
          data: {
            lastUsedAt: now
          }
        })

        if (active.count === 0) return null

        // Consume current refresh token
        const consumed = await tx.refreshToken.updateMany({
          where: {
            id: current.id,
            usedAt: null
          },
          data: {
            usedAt: now
          }
        })

        // Detect refresh token reuse
        if (consumed.count === 0) {
          // Another request consumed the token while we waited for the session lock.
          if (current.usedAt === null) {
            throw new AppError('Refresh already in progress', 409)
          }

          await tx.session.update({
            where: {
              id: current.sessionId
            },
            data: {
              revokedAt: now
            }
          })

          return null
        }

        // Store new refresh token hash
        await tx.refreshToken.create({
          data: {
            sessionId: current.sessionId,
            tokenHash: token.hash(newRefreshToken)
          }
        })

        return tx.session.findUniqueOrThrow({
          where: {
            id: current.sessionId
          },
          select: {
            id: true,
            userId: true
          }
        })
      },
      {
        isolationLevel: 'ReadCommitted'
      }
    )

    if (!result) {
      throw new AppError(
        'Invalid or expired refresh token',
        401
      )
    }

    const accessToken = await jwt.sign(
      result.userId,
      result.id
    )

    return {
      accessToken,
      refreshToken: newRefreshToken,
      tokenType: 'Bearer' as const,
      expiresIn: env.JWT_EXPIRES_IN
    }
  },

  async logout(input: RefreshInput) {
    const current = await prisma.refreshToken.findUnique({
      where: {
        tokenHash: token.hash(input.refreshToken)
      },
      select: {
        sessionId: true
      }
    })

    if (current) {
      await prisma.session.updateMany({
        where: {
          id: current.sessionId,
          revokedAt: null
        },
        data: {
          revokedAt: new Date()
        }
      })
    }
  },

  async logoutAll(userId: string) {
    await prisma.session.updateMany({
      where: {
        userId,
        revokedAt: null
      },
      data: {
        revokedAt: new Date()
      }
    })
  },

  async sessions(userId: string) {
    return prisma.session.findMany({
      where: {
        userId,
        revokedAt: null,
        expiresAt: {
          gt: new Date()
        }
      },
      select: {
        id: true,
        ...deviceFields,
        createdAt: true,
        expiresAt: true,
        lastUsedAt: true
      },
      orderBy: {
        createdAt: 'desc'
      }
    })
  },

  async revokeSession(userId: string, sessionId: string) {
    const now = new Date()
    const result = await prisma.session.updateMany({
      where: {
        id: sessionId,
        userId,
        revokedAt: null,
        expiresAt: { gt: now }
      },
      data: { revokedAt: now }
    })

    if (result.count === 0) {
      throw new AppError('Session not found', 404)
    }
  },

  async loginHistory(userId: string, { page, limit }: PaginationInput) {
    const where = { userId }
    const [items, total] = await prisma.$transaction([
      prisma.loginAttempt.findMany({
        where,
        select: { success: true, createdAt: true, ...deviceFields },
        orderBy: { id: 'desc' },
        skip: (page - 1) * limit,
        take: limit
      }),
      prisma.loginAttempt.count({ where })
    ], { isolationLevel: 'RepeatableRead' })

    return {
      items,
      meta: { page, limit, total, totalPages: Math.ceil(total / limit) }
    }
  },

  async me(userId: string) {
    const user = await prisma.user.findUnique({
      where: {
        id: userId
      }
    })

    if (!user) {
      throw new AppError('User not found', 404)
    }

    return user
  }
}
