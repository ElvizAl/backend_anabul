import { randomBytes, createHash } from 'node:crypto'

export const token = {
  generate() {
    return randomBytes(32).toString('hex')
  },

  hash(value: string) {
    return createHash('sha256')
      .update(value)
      .digest('hex')
  }
}