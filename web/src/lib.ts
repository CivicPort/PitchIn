import { useCallback, useEffect, useRef, useState } from 'react'

export const USD = 100_000
export const CENT = 1_000
export const usd = (u: number) =>
  (u < 0 ? '−' : '') +
  '$' +
  (Math.abs(u) / USD).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })
/** An amount in what a market is played for: dollars, or minutes in a chores market. */
export const amt = (u: number, chores: boolean) =>
  chores
    ? `${u < 0 ? '−' : ''}${(Math.abs(u) / USD).toLocaleString('en-US', { maximumFractionDigits: 2 })} min`
    : usd(u)
export const price = (p: number | string, chores: boolean) => p + (chores ? '%' : '¢')
export const usdFee = (u: number) => (u > 0 && u < CENT ? 'under $0.01' : usd(u))
export const num = (n: number) => n.toLocaleString('en-US')
export const mins = (n: number) => `${n.toLocaleString('en-US')} minute${n === 1 ? '' : 's'}`
export const word = { Y: 'Yes', N: 'No' } as const
export type Side = 'Y' | 'N'
export const tint = ['#0a8f86', '#ef5b3c', '#3b6fd4', '#e58a00', '#c43d7c', '#5b8c1f', '#6d4fc2', '#9a5a14']
export const when = (d: string) =>
  new Date(d).toLocaleString('en-US', { month: 'long', day: 'numeric', hour: 'numeric', minute: '2-digit' })
export const day = (d: string) => new Date(d).toLocaleDateString('en-US', { month: 'long', day: 'numeric' })
/** The same, but a day close by is called today or tomorrow. */
export function soon(d: string) {
  const days = Math.round((new Date(d).setHours(0, 0, 0, 0) - new Date().setHours(0, 0, 0, 0)) / 864e5)
  if (days !== 0 && days !== 1) return `on ${when(d)}`
  const time = new Date(d).toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit' })
  return `${days ? 'tomorrow' : 'today'} at ${time}`
}
export const states: Record<string, string> = {
  ASKED: 'Waiting for an admin to approve',
  OPEN: 'Open',
  CLOSED: 'Waiting for result',
  POSTED: 'Result posted',
  REVIEW: 'Under review',
  APPROVAL: 'Needs approval',
  PAID: 'Paid out',
  VOID: 'Called off, split evenly',
}
export const stateName = (question: any) => (question.not_approved ? 'Never opened' : states[question.state])
/** Dollars typed by a person, as money units. Null when it is not a clear amount. */
export const parseUsd = (s: string) =>
  /^\d{1,9}(\.\d{1,2})?$/.test(s.trim().replace(/^\$|,/g, ''))
    ? Math.round(Number(s.trim().replace(/^\$|,/g, '')) * 100) * CENT
    : null
/** The same, for a form: says what is wrong instead of returning null. */
export const dollars = (s: string) => {
  const n = parseUsd(s)
  if (n === null) throw new Error('Enter an amount in dollars.')
  return n
}
export function uuid() {
  // crypto.randomUUID is missing on plain http addresses other than localhost
  const b = crypto.getRandomValues(new Uint8Array(16))
  b[6] = (b[6] & 15) | 64
  b[8] = (b[8] & 63) | 128
  const h = [...b].map(x => x.toString(16).padStart(2, '0')).join('')
  return `${h.slice(0, 8)}-${h.slice(8, 12)}-${h.slice(12, 16)}-${h.slice(16, 20)}-${h.slice(20)}`
}

/** The kid whose pages a parent is looking at. Reloading the page ends it. */
let lookedAt: number | null = null
export const lookAt = (kid: number | null) => {
  lookedAt = kid
}

export class ApiError extends Error {
  status: number
  data: any
  constructor(m: string, s: number, data?: any) {
    super(m)
    this.status = s
    this.data = data
  }
}
export async function api<T = any>(
  path: string,
  body?: unknown,
  method = body === undefined ? 'GET' : 'POST',
): Promise<T> {
  // The server refuses it too. Saying so here saves the trip.
  if (lookedAt && method !== 'GET') throw new ApiError('You are only looking. Nothing was changed.', 403)
  let r: Response
  try {
    r = await fetch('/api' + path, {
      method,
      headers: {
        'x-pitchin': '1',
        ...(lookedAt ? { 'x-look-as': String(lookedAt) } : {}),
        ...(body === undefined ? {} : { 'content-type': 'application/json' }),
      },
      body: body === undefined ? undefined : JSON.stringify(body),
    })
  } catch {
    throw new ApiError('Cannot reach the app. Check that it is running, then try again.', 0)
  }
  const d = await r.json().catch(() => ({}))
  if (r.status === 401 && !path.startsWith('/login')) dispatchEvent(new Event('signed-out'))
  if (!r.ok) throw new ApiError(d.error ?? 'Something went wrong.', r.status, d)
  return d
}

/** Load data, and load it again when the server says a matching market changed. */
export function useData<T = any>(path: string, only?: number) {
  const [data, setData] = useState<T>()
  const [error, setError] = useState('')
  const seq = useRef(0)
  const reload = useCallback(async () => {
    const n = ++seq.current
    try {
      const d = await api<T>(path)
      if (n === seq.current) {
        setData(d)
        setError('')
      }
    } catch (e: any) {
      if (n === seq.current) setError(e.message)
    }
  }, [path])
  useEffect(() => {
    void reload()
    return () => {
      seq.current++
    }
  }, [reload])
  useEffect(() => {
    let t: ReturnType<typeof setTimeout> | undefined
    const on = (e: Event) => {
      const ids = (e as CustomEvent<string>).detail
      if (only && ids !== 'all' && !ids.split(',').includes(String(only))) return
      t ??= setTimeout(
        () => {
          t = undefined
          void reload()
        },
        only ? 100 : 1000,
      )
    }
    addEventListener('changed', on)
    return () => {
      removeEventListener('changed', on)
      clearTimeout(t)
    }
  }, [reload, only])
  return { data, error, reload }
}
export function useRoute() {
  const [r, set] = useState(location.hash.slice(1) || '/')
  useEffect(() => {
    const f = () => {
      set(location.hash.slice(1) || '/')
      scrollTo(0, 0)
    }
    addEventListener('hashchange', f)
    return () => removeEventListener('hashchange', f)
  }, [])
  return r
}
/** Runs a request once at a time and keeps its message. */
export function useAction() {
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const run = async (fn: () => Promise<unknown>) => {
    if (busy) return
    setBusy(true)
    setError('')
    try {
      await fn()
    } catch (e: any) {
      setError(e.message)
    } finally {
      setBusy(false)
    }
  }
  return { busy, error, setError, run }
}

/** The family in a link like /?family=smith-home. Anything that could not be a family name is left out. */
export const linkedFamily = () => {
  const name = new URLSearchParams(location.search).get('family')?.trim().toLowerCase() ?? ''
  return /^[a-z0-9-]{3,30}$/.test(name) ? name : ''
}
/** Once it is used, so it does not come back over a family picked later. */
export const forgetLinkedFamily = () => {
  if (location.search) history.replaceState(null, '', location.pathname + location.hash)
}
/** The family this device last signed in to, so nobody types it twice. Empty at home. */
export const savedFamily = () => {
  try {
    return localStorage.getItem('family') ?? ''
  } catch {
    return ''
  }
}
/** Where this device remembers something about a person. Looking at a kid's pages leaves what theirs remembers alone. Two families can have the same user number. */
export const placeFor = (what: string, user: number) =>
  ['pitchin', lookedAt && 'looking', savedFamily().toLowerCase(), what, user].filter(Boolean).join('-')
