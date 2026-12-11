import { z } from 'zod';

// Trusted runtime identity.
export const agentContextSchema = z.object({
  userId: z.uuid(),

  chatId: z.uuid(),

  catId: z.uuid().nullable(),

  screeningId: z.uuid().nullable(),
});

// Clinical facts.
export const symptomSchema = z.object({
  name: z.string().trim().min(1).max(100),

  present: z.boolean().nullable(),

  duration: z.string().max(200).nullable(),

  frequency: z.string().max(200).nullable(),
});

export const observationsSchema = z.object({
  activityLevel: z.string().max(500).nullable(),

  hydration: z.string().max(500).nullable(),

  urination: z.string().max(500).nullable(),

  stoolCondition: z.string().max(500).nullable(),
});

export const workingMemorySchema = z.object({
  symptoms: z.array(symptomSchema)
    .max(100)
    .default([]),

  observations: observationsSchema
    .partial()
    .default({}),
});

export const symptomUpdateSchema = symptomSchema
  .partial()
  .required({
    name: true,
  });

export const updateContextSchema = z.object({
  symptoms: z.array(symptomUpdateSchema)
    .max(30)
    .optional(),

  observations: observationsSchema
    .partial()
    .optional(),
});

export type AgentContext = z.infer<
  typeof agentContextSchema
>;

export type WorkingMemory = z.infer<
  typeof workingMemorySchema
>;

export type UpdateContext = z.infer<
  typeof updateContextSchema
>;