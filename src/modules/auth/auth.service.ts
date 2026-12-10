import { prisma } from '@/lib/prisma'
import { env } from '@/config/env'

import { jwt } from '@/shared/utils/jwt'
import { token } from '@/shared/utils/token'
import { AppError } from '@/shared/errors/app.error'

import type {
  RegisterInput,
  LoginInput,
  RefreshInput
} from '@/modules/auth/auth.schema'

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

  async login(input: LoginInput) {
    const user = await prisma.user.findUnique({
      where: {
        email: input.email
      },
      select: {
        id: true,
        passwordHash: true
      }
    })

    if (
      !user ||
      !(await Bun.password.verify(
        input.password,
        user.passwordHash
      ))
    ) {
      throw new AppError(
        'Invalid email or password',
        401
      )
    }

    const refreshToken = token.generate()

    const session = await prisma.session.create({
      data: {
        userId: user.id,

        expiresAt: new Date(
          Date.now() +
          env.REFRESH_TOKEN_EXPIRES_IN * 1000
        ),

        refreshTokens: {
          create: {
            tokenHash: token.hash(refreshToken)
          }
        }
      }
    })

    const accessToken = await jwt.sign(
      user.id,
      session.id
    )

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
        createdAt: true,
        expiresAt: true,
        lastUsedAt: true
      },
      orderBy: {
        createdAt: 'desc'
      }
    })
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