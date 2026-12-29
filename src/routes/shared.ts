// Small helpers every group of routes uses.
import { type FastifyRequest } from 'fastify'
import { Oops, type Family } from '../db.ts'

declare module 'fastify' {
  interface FastifyRequest {
    user: { id: number; name: string; role: string }
    family: Family
  }
}
export const int = (minimum = 1, maximum = Number.MAX_SAFE_INTEGER) => ({ type: 'integer', minimum, maximum })
export const str = (maxLength: number, minLength = 1) => ({ type: 'string', minLength, maxLength })
export const body = (properties: Record<string, object>, optional: string[] = []) => ({
  body: {
    type: 'object',
    additionalProperties: false,
    properties,
    required: Object.keys(properties).filter(k => !optional.includes(k)),
  },
})
export const params = { params: { type: 'object', properties: { id: int() }, required: ['id'] } }
export const id = (request: FastifyRequest) => (request.params as { id: number }).id
export const input = <T>(request: FastifyRequest) => request.body as T
export const admin = async (request: FastifyRequest) => {
  if (request.user.role !== 'admin') throw new Oops('Only an admin can do this.', 403)
}
