import { purgeChatMemory } from '@/lib/memory'
import { prisma } from '@/lib/prisma'

export const chatService = {
  async delete(userId: string, chatId: string) {
    await prisma.$transaction(async tx => {
      await tx.chat.delete({ where: { id: chatId, userId } })
      await purgeChatMemory(tx, userId, [chatId], 'chat')
    })
  }
}
