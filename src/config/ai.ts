export const aiConfig = {
  agent: {
    id: 'cat-health-agent',

    name: 'Cat Health Agent',

    maxTurns: 8,

    maxTokens: 2000,

    temperature: 0.1,

    retries: {
      maxAttempts: 3,
    },

    toolConcurrency: 1,

    timeoutMs: 90_000,
  },

  screening: {
    maxClarificationRounds: 3,
  },

  interaction: {
    ttlMs: 24 * 60 * 60 * 1000,
  },
} as const;