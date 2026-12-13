import type { AgentStream } from '@anvia/core/agent'

import type { AgentResponse } from '@/ai/schemas/response.schema'
import { getToolMessage } from '@/ai/streaming/stream.events'
import type { StreamEmitter } from '@/ai/streaming/stream.types'

export type CatHealthStreamLike = Pick<
  AgentStream<AgentResponse>,
  'events' | 'result' | 'cancel'
>

const isFailedToolOutput = (outputType: string): boolean =>
  outputType === 'error-text' ||
  outputType === 'error-json' ||
  outputType === 'execution-denied'

export const consumeAgentStream = async (
  stream: CatHealthStreamLike,
  emit?: StreamEmitter,
) => {
  try {
    for await (const event of stream.events) {
      switch (event.type) {
        case 'tool_call': {
          const tool = event.toolCall.toolName
          const message = getToolMessage(tool, 'start')
          if (message) {
            await emit?.({ type: 'tool_start', tool, message })
          }
          break
        }

        case 'tool_result': {
          const tool = event.toolName
          const phase = isFailedToolOutput(event.output.type)
            ? 'error'
            : 'end'
          const message = getToolMessage(tool, phase)
          if (message) {
            await emit?.({ type: 'tool_end', tool, message })
          }
          break
        }

        case 'guardrail_decision': {
          await emit?.({
            type: 'guardrail',
            message: 'Pemeriksaan keamanan sedang diproses.',
          })
          break
        }

        default:
          // Never forward raw deltas, reasoning, generation payloads, or native errors.
          break
      }
    }

    return await stream.result
  } catch (error) {
    stream.cancel('Stream consumer stopped')
    void stream.result.catch(() => undefined)
    throw error
  }
}
