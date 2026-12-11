import { createTool } from '@anvia/core';
import { z } from 'zod';

import { prisma } from '@/lib/prisma';

import type {
  AgentContext,
} from '@/ai/context/context.schema';

export const createGetCatProfileTool = (
  context: AgentContext,
) => createTool({
  name: 'get_cat_profile',

  description: `
    Retrieve the selected cat's profile.

    Use this tool before conducting health screening.

    Profile information can improve clinical context
    and medical knowledge retrieval.
  `,

  inputSchema: z.object({}),

  async handler() {
    if (!context.catId) {
      return {
        available: false,
      };
    }

    const cat = await prisma.cat.findFirstOrThrow({
      where: {
        id: context.catId,

        userId: context.userId,
      },

      select: {
        name: true,

        breed: true,

        gender: true,

        birthDate: true,

        weight: true,

        isNeutered: true,

        vaccinationStatus: true,

        medicalHistory: true,
      },
    });

    const ageMonths = cat.birthDate
      ? Math.floor(
          (Date.now() - cat.birthDate.getTime()) /
          (30.4375 * 24 * 60 * 60 * 1000),
        )
      : null;

    return {
      available: true,

      name: cat.name,

      breed: cat.breed,

      gender: cat.gender,

      ageMonths,

      weightKg: cat.weight,

      isNeutered: cat.isNeutered,

      vaccinationStatus: cat.vaccinationStatus,

      medicalHistory: cat.medicalHistory,
    };
  },
});