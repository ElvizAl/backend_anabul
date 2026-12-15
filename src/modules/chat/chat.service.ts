import type { Message } from '@anvia/core'

import {
  collectPublicClinicalText,
  containsMedicationDosage,
  projectPublicInteraction,
} from '@/ai/guardrails'
import { assertNoActiveChatJob } from '@/ai/queue/chat.queue'
import { agentService, withChatLock } from '@/ai/runtime/agent.service'
import { agentResponseSchema } from '@/ai/schemas/response.schema'
import type { RunOptions } from '@/ai/streaming/stream.types'
import { env } from '@/config/env'
import { loadChatMemory, purgeChatMemory } from '@/lib/memory'
import { prisma } from '@/lib/prisma'
import type {
  AnswerInteractionInput,
  ChatQuery,
  CreateChatInput,
  UpdateChatInput,
} from '@/modules/chat/chat.schema'
import { AppError } from '@/shared/errors/app.error'

const chatSelect = {
  id: true,
  title: true,
  catId: true,
  cat: {
    select: {
      id: true,
      name: true,
      breed: true,
      gender: true,
    },
  },
  screening: {
    select: {
      id: true,
      status: true,
      urgency: true,
    },
  },
  createdAt: true,
  updatedAt: true,
} as const

type HistoryItem = {
  position: number
  role: 'user' | 'assistant'
  content: string
}

export const assertAgentDevelopment = () => {
  if (env.NODE_ENV === 'production') {
    throw new AppError('Agent is not ready for clinical use', 503)
  }
}

export async function touchChatUpdatedAt(userId: string, chatId: string) {
  try {
    await prisma.chat.updateMany({
      where: { id: chatId, userId },
      data: { updatedAt: new Date() },
    })
  } catch (error) {
    console.warn('[Chat Timestamp Update Failed]', {
      name: error instanceof Error ? error.name : 'UnknownError',
    })
  }
}

function extractTextContent(content: Message['content']): string {
  if (typeof content === 'string') {
    return content.trim()
  }

  return content
    .filter((part): part is Extract<typeof part, { type: 'text' }> => part.type === 'text')
    .map(part => part.text)
    .join('\n')
    .trim()
}

export function projectHistory(messages: Message[]) {
  const visible: HistoryItem[] = []

  for (const [position, message] of messages.entries()) {
    if (message.role !== 'user' && message.role !== 'assistant') {
      continue
    }

    let content = extractTextContent(message.content)
    if (!content) {
      continue
    }

    if (message.role === 'assistant') {
      // Fail closed: assistant messages must match the approved structured schema.
      // Plain-text blocked guardrail replacements stored by Anvia are omitted.
      let parsed: unknown
      try {
        parsed = JSON.parse(content)
      } catch {
        continue
      }

      const result = agentResponseSchema.safeParse(parsed)
      if (!result.success) {
        continue
      }

      if (
        (result.data.type === 'EMERGENCY' && result.data.urgency !== 'EMERGENCY') ||
        containsMedicationDosage(collectPublicClinicalText(result.data))
      ) {
        continue
      }

      content = result.data.message.trim()
      if (!content) {
        continue
      }
    }

    visible.push({
      position,
      role: message.role,
      content,
    })
  }

  return {
    items: visible.slice(-100),
    total: visible.length,
  }
}

export const chatService = {
  async create(userId: string, input: CreateChatInput) {
    return prisma.$transaction(async tx => {
      if (input.catId) {
        const cat = await tx.cat.findFirst({
          where: { id: input.catId, userId },
          select: { id: true },
        })

        if (!cat) {
          throw new AppError('Cat not found', 404)
        }
      }

      return tx.chat.create({
        data: {
          userId,
          catId: input.catId,
          title: input.title ?? 'New Chat',
          screening: input.catId ? { create: {} } : undefined,
        },
        select: chatSelect,
      })
    })
  },

  async findAll(userId: string, { page, limit }: ChatQuery) {
    const where = {
      userId,
      OR: [{ catId: null }, { cat: { is: { userId } } }],
    }

    const [items, total] = await prisma.$transaction(
      [
        prisma.chat.findMany({
          where,
          select: chatSelect,
          orderBy: [{ updatedAt: 'desc' }, { id: 'desc' }],
          skip: (page - 1) * limit,
          take: limit,
        }),
        prisma.chat.count({ where }),
      ],
      { isolationLevel: 'RepeatableRead' },
    )

    return {
      items,
      meta: {
        page,
        limit,
        total,
        totalPages: Math.ceil(total / limit),
      },
    }
  },

  async findById(userId: string, chatId: string) {
    const chat = await prisma.chat.findFirst({
      where: {
        id: chatId,
        userId,
        OR: [{ catId: null }, { cat: { is: { userId } } }],
      },
      select: chatSelect,
    })

    if (!chat) {
      throw new AppError('Chat not found', 404)
    }

    return chat
  },

  async update(userId: string, chatId: string, input: UpdateChatInput) {
    return prisma.chat.update({
      where: { id: chatId, userId },
      data: { title: input.title },
      select: chatSelect,
    })
  },

  async delete(userId: string, chatId: string) {
    const owned = await prisma.chat.findFirst({
      where: { id: chatId, userId },
      select: { id: true },
    })

    if (!owned) {
      throw new AppError('Chat not found', 404)
    }

    await withChatLock(chatId, async () => {
      await assertNoActiveChatJob(chatId)
      await prisma.$transaction(async tx => {
        await tx.chat.delete({ where: { id: chatId, userId } })
        await purgeChatMemory(tx, userId, [chatId], 'chat')
      })
    })
  },

  async getHistory(userId: string, chatId: string) {
    await this.findById(userId, chatId)
    const messages = await loadChatMemory(userId, chatId)
    return projectHistory(messages)
  },

  async sendMessage(
    userId: string,
    chatId: string,
    message: string,
    options: RunOptions = {},
  ) {
    assertAgentDevelopment()
    const result = await agentService.generate(userId, chatId, message, options)

    await touchChatUpdatedAt(userId, chatId)

    return result
  },

  async getPendingInteraction(userId: string, chatId: string) {
    await this.findById(userId, chatId)

    const pending = await prisma.agentInteraction.findFirst({
      where: {
        chatId,
        chat: { userId },
        status: 'PENDING',
        expiresAt: { gt: new Date() },
      },
      orderBy: { createdAt: 'desc' },
      select: {
        interactionId: true,
        interaction: true,
        expiresAt: true,
        createdAt: true,
      },
    })

    if (!pending) {
      return null
    }

    const publicInteraction = projectPublicInteraction(pending.interaction)
    if (!publicInteraction) {
      return null
    }

    return {
      interactionId: pending.interactionId,
      interaction: publicInteraction,
      expiresAt: pending.expiresAt,
      createdAt: pending.createdAt,
    }
  },

  async answerInteraction(
    userId: string,
    chatId: string,
    interactionId: string,
    input: AnswerInteractionInput,
    options: RunOptions = {},
  ) {
    assertAgentDevelopment()
    const result = await agentService.resume(
      userId,
      chatId,
      interactionId,
      input,
      options,
    )

    await touchChatUpdatedAt(userId, chatId)

    return result
  },
}
