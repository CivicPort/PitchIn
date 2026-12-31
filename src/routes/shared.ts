// Small helpers every group of routes uses.
import { type FastifyRequest } from 'fastify'
import { Oops, type Family } from '../db.ts'

declare module 'fastify' {
  interface FastifyRequest {
    user: { id: number; name: string; role: string }
    family: Family
    tablet: number | null // the family tablet they are on, if it is one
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

/** What a parent may open while looking at a kid's pages. Your settings are not here, because those are private. */
const LOOKING = [
  'me',
  'chores',
  'bank',
  'questions',
  'questions/:id',
  'portfolio',
  'ledger',
  'results',
  'bets/lost',
  'people',
]
/** A parent sees exactly what a kid sees, and can change nothing: the rest of the request runs as if the kid asked. */
export async function lookAs(
  request: FastifyRequest,
  find: (id: number) => Promise<FastifyRequest['user'] | undefined>,
) {
  const asked = request.headers['x-look-as']
  if (asked === undefined) return
  await admin(request)
  if (request.method !== 'GET' || !LOOKING.some(page => request.routeOptions.url === `/api/${page}`))
    throw new Oops('You are only looking. Nothing was changed.', 403)
  const kid = /^\d{1,15}$/.test(String(asked)) ? await find(Number(asked)) : undefined
  if (!kid) throw new Oops('Person not found.', 404)
  request.user = kid
}
