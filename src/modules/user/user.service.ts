import { prisma } from '@/lib/prisma'
import { AppError } from '@/shared/errors/app.error'

import type {
  UpdateUserInput,
  PaginationInput
} from '@/modules/user/user.schema'

export const userService = {
  async findAll({ page, limit }: PaginationInput) {
    const skip = (page - 1) * limit

    const [items, total] = await Promise.all([
      prisma.user.findMany({
        skip,
        take: limit,
        orderBy: [
          { createdAt: 'desc' },
          { id: 'desc' }
        ]
      }),

      prisma.user.count()
    ])

    return {
      items,
      meta: {
        page,
        limit,
        total,
        totalPages: Math.ceil(total / limit)
      }
    }
  },

  async findById(id: string) {
    const user = await prisma.user.findUnique({
      where: { id }
    })

    if (!user) {
      throw new AppError('User not found', 404)
    }

    return user
  },

  async update(id: string, input: UpdateUserInput) {
    return prisma.user.update({
      where: { id },
      data: input
    })
  },

  async delete(id: string) {
    return prisma.user.delete({
      where: { id }
    })
  }
}