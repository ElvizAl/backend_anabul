import type { AgentOutcome } from '@anvia/core/agent'
import { z } from 'zod'

import { createCatHealthAgent } from '@/ai/agents/cat-health.agent'
import type { AgentContext } from '@/ai/context/context.schema'
import {
  buildTrustedResumeUserInput,
  canonicalizeConditions,
  createEmergencyResponse,
  detectEmergency,
  detectEmergencyFromAnswers,
  isEmergencySignal,
  projectPublicInteraction,
  resolveAnsweredQuestions,
  resolveReferences,
  SAFE_BLOCKED_MESSAGE,
  validateStructuredOutput,
  type EmergencySignal,
  type EvidenceLedger,
} from '@/ai/guardrails'
import { interactionService } from '@/ai/runtime/interaction.service'
import { screeningResultService } from '@/ai/runtime/screening-result.service'
import {
  agentResponseSchema,
  type AgentResponse,
} from '@/ai/schemas/response.schema'
import { consumeAgentStream } from '@/ai/streaming/stream.service'
import type { RunOptions } from '@/ai/streaming/stream.types'
import { aiConfig } from '@/config/ai'
import { prisma } from '@/lib/prisma'
import { AppError } from '@/shared/errors/app.error'

// Prevent concurrent runs within one process.
const activeChats = new Set<string>()

export const withChatLock = async <T>(
  chatId: string,
  operation: () => Promise<T>,
): Promise<T> => {
  if (activeChats.has(chatId)) {
    throw new AppError('Agent is already running', 409)
  }

  activeChats.add(chatId)

  try {
    return await operation()
  } finally {
    activeChats.delete(chatId)
  }
}

const withScreeningRun = async <T>(
  context: AgentContext,
  operation: () => Promise<T>,
): Promise<T> => {
  if (!context.screeningId) return operation()

  const where = {
    id: context.screeningId,
    chatId: context.chatId,
    chat: {
      userId: context.userId,
    },
  }

  await prisma.screening.updateMany({
    where: {
      ...where,
      status: {
        in: ['COLLECTING', 'WAITING_FOR_USER', 'ANALYZING'],
      },
    },
    data: {
      status: 'ANALYZING',
    },
  })

  try {
    return await operation()
  } finally {
    await prisma.screening.updateMany({
      where: {
        ...where,
        status: 'ANALYZING',
      },
      data: {
        status: 'COLLECTING',
      },
    })
  }
}

const createRunSignal = (signal?: AbortSignal) => {
  const timeout = AbortSignal.timeout(aiConfig.agent.timeoutMs)
  return signal ? AbortSignal.any([signal, timeout]) : timeout
}

const createSafeTextFallback = (message: string) => {
  const data: AgentResponse = {
    type: 'TEXT',
    message,
    urgency: 'UNKNOWN',
    possibleConditions: [],
    recommendations: ['Konsultasikan kondisi kucing Anda ke dokter hewan.'],
    warnings: ['Skrining AI tidak menggantikan pemeriksaan dokter hewan.'],
    referenceDiseaseIds: [],
  }

  return {
    type: 'TEXT' as const,
    data,
    references: [],
    validatedForClinicalUse: false as const,
  }
}

const extractEmergencySignals = (
  outcome: Extract<AgentOutcome<AgentResponse>, { type: 'blocked' }>,
): EmergencySignal[] => {
  const signals: EmergencySignal[] = []

  for (const decision of outcome.guardrails ?? []) {
    const rawSignals = decision.metadata?.signals
    if (!Array.isArray(rawSignals)) continue

    for (const signal of rawSignals) {
      if (isEmergencySignal(signal)) {
        signals.push(signal)
      }
    }
  }

  return signals
}

const hasEmergencyEscalationMetadata = (
  outcome: Extract<AgentOutcome<AgentResponse>, { type: 'blocked' }>,
): boolean =>
  (outcome.guardrails ?? []).some(
    decision => decision.metadata?.emergencyEscalation === true,
  )

export const agentService = {
  async getContext(
    userId: string,
    chatId: string,
  ): Promise<AgentContext> {
    const chat = await prisma.chat.findFirst({
      where: {
        id: chatId,
        userId,
      },
      include: {
        cat: {
          select: {
            userId: true,
          },
        },
        screening: {
          select: {
            id: true,
          },
        },
      },
    })

    if (!chat || (chat.cat && chat.cat.userId !== userId)) {
      throw new AppError('Chat not found', 404)
    }

    return {
      userId,
      chatId: chat.id,
      catId: chat.catId,
      screeningId: chat.screening?.id ?? null,
    }
  },

  async handleOutcome(
    context: AgentContext,
    outcome: AgentOutcome<AgentResponse>,
    evidence: EvidenceLedger,
  ) {
    switch (outcome.type) {
      case 'blocked': {
        if (outcome.reason === 'potential_emergency') {
          const signals = extractEmergencySignals(outcome)
          return screeningResultService.recordEmergency(
            context,
            createEmergencyResponse(signals, 'EMERGENCY_RULE'),
          )
        }

        if (
          outcome.reason === 'inconsistent_emergency_output' ||
          outcome.reason === 'emergency_escalation_blocked' ||
          hasEmergencyEscalationMetadata(outcome)
        ) {
          return screeningResultService.recordEmergency(
            context,
            createEmergencyResponse([], 'AGENT_ESCALATION'),
          )
        }

        return {
          type: 'BLOCKED' as const,
          message: SAFE_BLOCKED_MESSAGE,
        }
      }

      case 'interaction': {
        const publicInteraction = projectPublicInteraction(outcome.interaction)
        if (!publicInteraction) {
          return createSafeTextFallback(
            'Pertanyaan lanjutan tidak dapat ditampilkan karena gagal pemeriksaan keamanan. Silakan jelaskan gejala kucing Anda secara langsung atau konsultasikan ke dokter hewan.',
          )
        }

        try {
          const record = await interactionService.create(context, outcome)

          return {
            type: 'FORM' as const,
            interactionId: record.interactionId,
            interaction: publicInteraction,
            expiresAt: record.expiresAt,
          }
        } catch (error) {
          if (error instanceof AppError && error.statusCode === 422) {
            return createSafeTextFallback(
              'Batas klarifikasi telah tercapai. Karena informasi masih terbatas, sebaiknya konsultasikan kondisi kucing Anda langsung ke dokter hewan.',
            )
          }

          throw error
        }
      }

      case 'response': {
        const parsed = agentResponseSchema.safeParse(outcome.output)
        if (!parsed.success) {
          return {
            type: 'BLOCKED' as const,
            message: SAFE_BLOCKED_MESSAGE,
          }
        }

        const output = parsed.data

        if (output.type === 'EMERGENCY' || output.urgency === 'EMERGENCY') {
          return screeningResultService.recordEmergency(
            context,
            createEmergencyResponse([], 'AGENT_ESCALATION'),
          )
        }

        const validation = validateStructuredOutput(output, evidence)
        if (!validation.valid) {
          return {
            type: 'BLOCKED' as const,
            message: SAFE_BLOCKED_MESSAGE,
          }
        }

        if (output.type === 'SCREENING') {
          const finalized = await screeningResultService.finalize(
            context,
            output,
            evidence,
          )

          if (!finalized.finalized) {
            console.warn('[Screening Readiness Fallback]', {
              chatId: context.chatId,
              screeningId: context.screeningId,
              reasons: finalized.reasons,
            })

            return createSafeTextFallback(
              'Informasi yang terkumpul belum cukup untuk menyusun hasil skrining awal yang terverifikasi. Silakan lengkapi keluhan kucing Anda atau konsultasikan langsung ke dokter hewan.',
            )
          }

          return {
            type: 'SCREENING' as const,
            data: finalized.data,
            references: finalized.references,
            usage: outcome.usage,
            validatedForClinicalUse: false as const,
          }
        }

        const canonicalOutput = canonicalizeConditions(output, evidence)
        const references = resolveReferences(canonicalOutput, evidence)

        return {
          type: 'TEXT' as const,
          data: canonicalOutput,
          references,
          usage: outcome.usage,
          validatedForClinicalUse: false as const,
        }
      }
    }
  },

  async generate(
    userId: string,
    chatId: string,
    message: string,
    options: RunOptions = {},
  ) {
    const parsedInput = z
      .string()
      .trim()
      .min(1)
      .max(4000)
      .safeParse(message)

    if (!parsedInput.success) {
      throw new AppError('Invalid message', 400)
    }

    const input = parsedInput.data
    const context = await this.getContext(userId, chatId)

    // Emergency preflight runs before pending-interaction checks, lock contention, or LLM calls.
    const emergency = detectEmergency(input)
    if (emergency.detected) {
      const response = createEmergencyResponse(
        emergency.signals,
        'EMERGENCY_RULE',
      )

      if (activeChats.has(chatId)) {
        return {
          ...response,
          persisted: false as const,
        }
      }

      return screeningResultService.recordEmergency(context, response)
    }

    return withChatLock(chatId, async () => {
      await prisma.agentInteraction.updateMany({
        where: {
          chatId,
          status: 'PENDING',
          expiresAt: {
            lte: new Date(),
          },
        },
        data: {
          status: 'EXPIRED',
        },
      })

      const pending = await prisma.agentInteraction.findFirst({
        where: {
          chatId,
          status: {
            in: ['PENDING', 'PROCESSING'],
          },
        },
      })

      if (pending) {
        throw new AppError('Pending interaction exists', 409)
      }

      return withScreeningRun(context, async () => {
        const signal = createRunSignal(options.signal)
        signal.throwIfAborted()

        const { agent, evidence } = await createCatHealthAgent(context, input)
        signal.throwIfAborted()

        const stream = agent.stream({
          prompt: input,
          session: {
            sessionId: context.chatId,
            userId: context.userId,
          },
          toolConcurrency: aiConfig.agent.toolConcurrency,
          abortSignal: signal,
        })

        const outcome = await consumeAgentStream(stream, options.emit)
        signal.throwIfAborted()

        await options.emit?.({
          type: 'status',
          message: 'Memeriksa hasil dan referensi kesehatan...',
        })

        return this.handleOutcome(context, outcome, evidence)
      })
    })
  },

  async resume(
    userId: string,
    chatId: string,
    interactionId: string,
    input: unknown,
    options: RunOptions = {},
  ) {
    const context = await this.getContext(userId, chatId)

    return withChatLock(chatId, async () => {
      const pending = await interactionService.claim(
        context,
        interactionId,
        input,
      )

      try {
        const answered = resolveAnsweredQuestions(
          pending.interactionRequest,
          pending.response,
        )

        const emergency = detectEmergencyFromAnswers(answered)
        if (emergency.detected) {
          return await screeningResultService.recordEmergency(
            context,
            createEmergencyResponse(emergency.signals, 'EMERGENCY_RULE'),
          )
        }

        const currentUserInput = buildTrustedResumeUserInput(answered)

        return await withScreeningRun(context, async () => {
          const signal = createRunSignal(options.signal)
          signal.throwIfAborted()

          const { agent, evidence } = await createCatHealthAgent(
            context,
            currentUserInput,
          )
          signal.throwIfAborted()

          const stream = agent.stream({
            continuation: pending.continuation,
            response: pending.response,
            toolConcurrency: aiConfig.agent.toolConcurrency,
            abortSignal: signal,
          })

          const outcome = await consumeAgentStream(stream, options.emit)
          signal.throwIfAborted()

          await options.emit?.({
            type: 'status',
            message: 'Memeriksa hasil dan referensi kesehatan...',
          })

          const result = await this.handleOutcome(context, outcome, evidence)

          await interactionService.complete(pending.id)

          return result
        })
      } catch (error) {
        await interactionService.cancel(pending.id)

        throw error
      }
    })
  },
}
