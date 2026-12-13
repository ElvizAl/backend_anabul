import type { AgentContext } from '@/ai/context/context.schema'
import {
  assessScreeningReadiness,
  canonicalizeConditions,
  resolveReferences,
  type EmergencyGuidanceResult,
} from '@/ai/guardrails'
import type { EvidenceLedger } from '@/ai/guardrails/evidence'
import {
  agentResponseSchema,
  type AgentResponse,
} from '@/ai/schemas/response.schema'
import type { Prisma } from '@/generated/prisma/client'
import { prisma } from '@/lib/prisma'

const toPrismaJson = (value: unknown): Prisma.InputJsonValue =>
  JSON.parse(JSON.stringify(value)) as Prisma.InputJsonValue

export const screeningResultService = {
  async finalize(
    context: AgentContext,
    output: AgentResponse,
    evidence: EvidenceLedger,
  ) {
    const parsed = agentResponseSchema.parse(output)
    const readiness = await assessScreeningReadiness(context, parsed, evidence)

    if (!readiness.ready || !context.screeningId || readiness.contextVersion === null) {
      return {
        finalized: false as const,
        reasons: readiness.reasons,
      }
    }

    const canonical = canonicalizeConditions(parsed, evidence)
    const references = resolveReferences(canonical, evidence)

    const snapshot = {
      ...canonical,
      references,
      evidenceDiseaseIds: evidence.ids(),
      contextVersion: readiness.contextVersion,
      technicalValidationPassed: true as const,
      validatedForClinicalUse: false as const,
    }

    const updated = await prisma.screening.updateMany({
      where: {
        id: context.screeningId,
        chatId: context.chatId,
        chat: {
          userId: context.userId,
        },
        contextVersion: readiness.contextVersion,
        status: {
          in: ['COLLECTING', 'ANALYZING'],
        },
      },
      data: {
        status: 'COMPLETED',
        urgency: canonical.urgency,
        result: toPrismaJson(snapshot),
        completedAt: new Date(),
      },
    })

    if (updated.count !== 1) {
      return {
        finalized: false as const,
        reasons: ['screening_state_conflict'],
      }
    }

    return {
      finalized: true as const,
      data: canonical,
      references,
      result: snapshot,
    }
  },

  async recordEmergency(
    context: AgentContext,
    response: EmergencyGuidanceResult,
  ) {
    try {
      const persisted = await prisma.$transaction(async tx => {
        await tx.agentInteraction.updateMany({
          where: {
            chatId: context.chatId,
            chat: {
              userId: context.userId,
            },
            status: {
              in: ['PENDING', 'PROCESSING'],
            },
          },
          data: {
            status: 'CANCELLED',
          },
        })

        if (!context.screeningId) {
          return true
        }

        const snapshot = {
          ...response.data,
          signals: response.signals,
          source: response.source,
          technicalValidationPassed: true as const,
          validatedForClinicalUse: false as const,
        }

        const updated = await tx.screening.updateMany({
          where: {
            id: context.screeningId,
            chatId: context.chatId,
            chat: {
              userId: context.userId,
            },
            status: {
              in: ['COLLECTING', 'ANALYZING', 'WAITING_FOR_USER'],
            },
          },
          data: {
            status: 'EMERGENCY',
            urgency: 'EMERGENCY',
            result: toPrismaJson(snapshot),
            completedAt: new Date(),
          },
        })

        return updated.count === 1
      })

      return {
        ...response,
        persisted,
      }
    } catch (error) {
      console.error('[Emergency Persistence Failed]', error)
      return {
        ...response,
        persisted: false as const,
      }
    }
  },
}
