import { defineInputGuardrail } from '@anvia/core/guardrails'

import { detectEmergency } from '@/ai/guardrails/emergency.guardrail'

export const emergencyInputGuardrail = defineInputGuardrail({
  id: 'emergency-input',

  check({ inputText }, actions) {
    const result = detectEmergency(inputText)

    if (result.detected) {
      return actions.block({
        reason: 'potential_emergency',
        message:
          'Pesan Anda mengandung kemungkinan tanda darurat. Jika kondisi tersebut sedang dialami kucing Anda, segera bawa ke dokter hewan atau klinik hewan darurat.',
        metadata: {
          signals: result.signals,
        },
      })
    }

    return actions.allow()
  },
})
