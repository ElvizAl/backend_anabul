import { createTool } from '@anvia/core';
import { z } from 'zod';

import { diseaseStore } from '@/lib/qdrant';

export const getDiseaseDetailsTool = createTool({
  name: 'get_disease_details',

  description: `
    Retrieve a disease using a known knowledge base ID.

    Use this tool when detailed disease information
    is required and not already available.

    Never invent disease IDs.

    Do not call this tool if search results already
    contain the required information.
  `,

  inputSchema: z.object({
    diseaseId: z.number().int().positive(),
  }),

  async handler({ diseaseId }) {
    const documents = await diseaseStore.get({
      documentIds: [
        String(diseaseId),
      ],
    });

    return {
      found: documents.length > 0,

      documents,
    };
  },
});