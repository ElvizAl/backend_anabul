export const success = <T>(data: T) => ({
  success: true as const,
  data
})

export const failure = (
  message: string,
  details?: unknown
) => ({
  success: false as const,
  message,
  ...(details !== undefined && { details })
})