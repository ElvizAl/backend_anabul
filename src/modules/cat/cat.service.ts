import { Prisma } from '@/generated/prisma/client'
import { prisma } from '@/lib/prisma'
import type { CreateCatInput, UpdateCatInput } from '@/modules/cat/cat.schema'
import type { PaginationInput } from '@/modules/user/user.schema'
import { AppError } from '@/shared/errors/app.error'

export const catService = {
  async create(userId: string, input: CreateCatInput) {
    return prisma.cat.create({ data: { ...input, userId } })
  },

  async findAll(userId: string, { page, limit }: PaginationInput) {
    const where = { userId }
    const [items, total] = await prisma.$transaction([
      prisma.cat.findMany({
        where,
        orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
        skip: (page - 1) * limit,
        take: limit
      }),
      prisma.cat.count({ where })
    ], { isolationLevel: 'RepeatableRead' })

    return {
      items,
      meta: { page, limit, total, totalPages: Math.ceil(total / limit) }
    }
  },

  async findById(userId: string, id: string) {
    return prisma.cat.findUniqueOrThrow({ where: { id, userId } })
  },

  async update(userId: string, id: string, input: UpdateCatInput) {
    return prisma.cat.update({ where: { id, userId }, data: input })
  },

  async delete(userId: string, id: string) {
    try {
      await prisma.cat.delete({ where: { id, userId } })
    } catch (error) {
      if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2003') {
        throw new AppError('Cat is linked to existing chats', 409)
      }
      throw error
    }
  }
}
