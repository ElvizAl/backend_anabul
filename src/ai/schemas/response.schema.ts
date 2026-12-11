import { z } from 'zod';

export const agentResponseSchema = z.object({
  type: z.enum([
    'TEXT',
    'SCREENING',
    'EMERGENCY',
  ]),

  message: z.string().min(1),

  urgency: z.enum([
    'LOW',
    'MODERATE',
    'HIGH',
    'EMERGENCY',
    'UNKNOWN',
  ]),

  possibleConditions: z.array(
    z.object({
      diseaseId: z.number().int().positive(),

      name: z.string(),

      explanation: z.string(),

      supportingSigns: z.array(z.string()),

      missingInformation: z.array(z.string()),
    }),
  ),

  recommendations: z.array(z.string()),

  warnings: z.array(z.string()),

  referenceDiseaseIds: z.array(
    z.number().int().positive(),
  ),
});

export type AgentResponse = z.infer<
  typeof agentResponseSchema
>;