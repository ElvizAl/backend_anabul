import { workingMemorySchema } from '@/ai/context/context.schema'
import type { Prisma } from '@/generated/prisma/client'
import { prisma } from '@/lib/prisma'
import type { ScreeningQuery } from '@/modules/screening/screening.schema'
import { AppError } from '@/shared/errors/app.error'

const screeningSelect = {
  id: true,
  chatId: true,
  status: true,
  urgency: true,
  workingMemory: true,
  clarificationRounds: true,
  contextVersion: true,
  retrievedContextVersion: true,
  result: true,
  completedAt: true,
  createdAt: true,
  updatedAt: true,
  chat: {
    select: {
      id: true,
      title: true,
      cat: {
        select: {
          id: true,
          userId: true,
          name: true,
          gender: true,
          breed: true,
          weight: true
        }
      }
    }
  }
} as const

type ScreeningRow = Prisma.ScreeningGetPayload<{ select: typeof screeningSelect }>

function serializeScreening(userId: string, row: ScreeningRow) {
  const isFinal =
    (row.status === 'COMPLETED' || row.status === 'EMERGENCY') &&
    row.completedAt !== null &&
    row.result !== null

  const ownedCat =
    row.chat.cat && row.chat.cat.userId === userId
      ? {
          id: row.chat.cat.id,
          name: row.chat.cat.name,
          gender: row.chat.cat.gender,
          breed: row.chat.cat.breed,
          weight: row.chat.cat.weight
        }
      : null

  return {
    id: row.id,
    chatId: row.chatId,
    status: row.status,
    urgency: row.urgency,
    workingMemory: workingMemorySchema.parse(row.workingMemory),
    clarificationRounds: row.clarificationRounds,
    contextVersion: row.contextVersion,
    retrievedContextVersion: row.retrievedContextVersion,
    result: isFinal ? row.result : null,
    completedAt: row.completedAt,
    createdAt: row.createdAt,
    updatedAt: row.updatedAt,
    chat: {
      id: row.chat.id,
      title: row.chat.title,
      cat: ownedCat
    }
  }
}

export const screeningService = {
  async findAll(userId: string, { catId, status, page, limit }: ScreeningQuery) {
    const where: Prisma.ScreeningWhereInput = {
      ...(status ? { status } : {}),
      chat: {
        userId,
        ...(catId ? { catId } : {}),
        OR: [{ catId: null }, { cat: { is: { userId } } }]
      }
    }

    const [rows, total] = await prisma.$transaction(
      [
        prisma.screening.findMany({
          where,
          select: screeningSelect,
          orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
          skip: (page - 1) * limit,
          take: limit
        }),
        prisma.screening.count({ where })
      ],
      { isolationLevel: 'RepeatableRead' }
    )

    return {
      items: rows.map(row => serializeScreening(userId, row)),
      meta: {
        page,
        limit,
        total,
        totalPages: Math.ceil(total / limit)
      }
    }
  },

  async findById(userId: string, screeningId: string) {
    const row = await prisma.screening.findFirst({
      where: {
        id: screeningId,
        chat: {
          userId,
          OR: [{ catId: null }, { cat: { is: { userId } } }]
        }
      },
      select: screeningSelect
    })

    if (!row) {
      throw new AppError('Screening not found', 404)
    }

    return serializeScreening(userId, row)
  },

  async findByChat(userId: string, chatId: string) {
    const row = await prisma.screening.findFirst({
      where: {
        chatId,
        chat: {
          userId,
          OR: [{ catId: null }, { cat: { is: { userId } } }]
        }
      },
      select: screeningSelect
    })

    if (!row) {
      throw new AppError('Screening not found', 404)
    }

    return serializeScreening(userId, row)
  }
}
