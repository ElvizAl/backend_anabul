import { prisma } from '@/lib/prisma';

import { AppError } from '@/shared/errors/app.error';

import {
  workingMemorySchema,
  symptomSchema,
  updateContextSchema,

  type AgentContext,
  type UpdateContext,
} from '@/ai/context/context.schema';

const WRITEABLE_STATUSES = [
  'COLLECTING',
  'ANALYZING',
] as const;

export const contextService = {
  async get(context: AgentContext) {
    if (!context.screeningId || !context.catId) {
      throw new AppError('Screening unavailable', 400);
    }

    const screening = await prisma.screening.findFirst({
      where: {
        id: context.screeningId,

        chatId: context.chatId,

        chat: {
          userId: context.userId,
          catId: context.catId,

          cat: {
            is: {
              userId: context.userId,
            },
          },
        },
      },
    });

    if (!screening) {
      throw new AppError('Screening not found', 404);
    }

    return {
      ...screening,

      workingMemory: workingMemorySchema.parse(
        screening.workingMemory,
      ),
    };
  },

  async update(
    context: AgentContext,
    input: UpdateContext,
  ) {
    const patch = updateContextSchema.parse(input);

    const screening = await this.get(context);

    if (
      screening.status !== 'COLLECTING' &&
      screening.status !== 'ANALYZING'
    ) {
      throw new AppError(
        'Screening is not editable',
        409,
      );
    }

    const previous = screening.workingMemory;

    const symptoms = new Map(
      previous.symptoms.map(symptom => [
        symptom.name,
        symptom,
      ]),
    );

    for (const symptom of patch.symptoms ?? []) {
      const name = symptom.name
        .trim()
        .toLowerCase()
        .replace(/\s+/g, '_');

      const existing = symptoms.get(name);

      const updated = symptomSchema.parse({
        name,

        present:
          symptom.present ??
          existing?.present ??
          null,

        duration:
          symptom.duration ??
          existing?.duration ??
          null,

        frequency:
          symptom.frequency ??
          existing?.frequency ??
          null,
      });

      symptoms.set(name, updated);
    }

    const observations = {
      ...previous.observations,
    };

    for (const [key, value] of Object.entries(
      patch.observations ?? {},
    )) {
      if (value !== null && value !== undefined) {
        Object.assign(observations, {
          [key]: value,
        });
      }
    }

    const next = workingMemorySchema.parse({
      symptoms: [...symptoms.values()],

      observations,
    });

    const changed =
      JSON.stringify(previous) !==
      JSON.stringify(next);

    if (!changed) {
      return {
        changed: false,

        workingMemory: previous,

        contextVersion: screening.contextVersion,
      };
    }

    // Optimistic concurrency control.
    const updated = await prisma.screening.updateMany({
      where: {
        id: screening.id,

        contextVersion: screening.contextVersion,

        status: {
          in: [...WRITEABLE_STATUSES],
        },
      },

      data: {
        workingMemory: next,

        contextVersion: {
          increment: 1,
        },
      },
    });

    if (updated.count !== 1) {
      throw new AppError(
        'Screening context was modified',
        409,
      );
    }

    return {
      changed: true,

      workingMemory: next,

      contextVersion:
        screening.contextVersion + 1,
    };
  },

  async markRetrieved(
    context: AgentContext,
    version: number,
  ) {
    const screening = await this.get(context);

    await prisma.screening.updateMany({
      where: {
        id: screening.id,

        contextVersion: version,

        status: {
          in: [...WRITEABLE_STATUSES],
        },
      },

      data: {
        retrievedContextVersion: version,
      },
    });
  },
};
