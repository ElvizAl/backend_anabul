export const queueConfig = {
  chat: {
    queueName: 'chat-agent',
    keyPrefix: 'anabulcare',
    lockTtlMs: 30_000,
    lockRenewIntervalMs: 10_000,
    activeJobTtlMs: 15 * 60 * 1000,
    activeJobEnqueueGraceMs: 10_000,
    workerLockDurationMs: 60_000,
    workerStalledIntervalMs: 30_000,
    streamTtlSeconds: 3600,
    streamMaxLen: 200,
    streamBlockMs: 15_000,
    completedJobRetentionSeconds: 3600,
    completedJobRetentionCount: 1000,
    failedJobRetentionSeconds: 24 * 3600,
    failedJobRetentionCount: 1000,
  },
} as const
