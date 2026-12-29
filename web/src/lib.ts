import { useCallback, useEffect, useRef, useState } from 'react'

export const USD = 100_000, CENT = 1_000
export const usd = (u: number) => (u < 0 ? '−' : '') + '$' + (Math.abs(u) / USD).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })
/** An amount in what a market is played for: dollars, or minutes in a chores market. */
export const amt = (u: number, chores: boolean) => chores ? `${u < 0 ? '−' : ''}${(Math.abs(u) / USD).toLocaleString('en-US', { maximumFractionDigits: 2 })} min` : usd(u)
export const price = (p: number | string, chores: boolean) => p + (chores ? '%' : '¢')
export const usdFee = (u: number) => u > 0 && u < CENT ? 'under $0.01' : usd(u)
export const num = (n: number) => n.toLocaleString('en-US')
export const word = { Y: 'Yes', N: 'No' } as const
export type Side = 'Y' | 'N'
export const tint = ['#0a8f86', '#ef5b3c', '#3b6fd4', '#e58a00', '#c43d7c', '#5b8c1f', '#6d4fc2', '#9a5a14']
export const when = (d: string) => new Date(d).toLocaleString('en-US', { month: 'long', day: 'numeric', hour: 'numeric', minute: '2-digit' })
export const states: Record<string, string> = { OPEN: 'Open', CLOSED: 'Waiting for result', POSTED: 'Result posted', REVIEW: 'Under review', APPROVAL: 'Needs approval', PAID: 'Paid out', VOID: 'Void, split evenly' }
/** Dollars typed by a person, as money units. Null when it is not a clear amount. */
export const parseUsd = (s: string) => /^\d{1,9}(\.\d{1,2})?$/.test(s.trim().replace(/^\$|,/g, '')) ? Math.round(Number(s.trim().replace(/^\$|,/g, '')) * 100) * CENT : null
export function uuid() { // crypto.randomUUID is missing on plain http addresses other than localhost
  const b = crypto.getRandomValues(new Uint8Array(16)); b[6] = b[6] & 15 | 64; b[8] = b[8] & 63 | 128
  const h = [...b].map(x => x.toString(16).padStart(2, '0')).join('')
  return `${h.slice(0, 8)}-${h.slice(8, 12)}-${h.slice(12, 16)}-${h.slice(16, 20)}-${h.slice(20)}`
}

export class ApiError extends Error { status: number; constructor(m: string, s: number) { super(m); this.status = s } }
export async function api<T = any>(path: string, body?: unknown, method = body === undefined ? 'GET' : 'POST'): Promise<T> {
  let r: Response
  try { r = await fetch('/api' + path, { method, headers: { 'x-betlocal': '1', ...(body === undefined ? {} : { 'content-type': 'application/json' }) }, body: body === undefined ? undefined : JSON.stringify(body) }) }
  catch { throw new ApiError('Cannot reach BetLocal. Check that it is running, then try again.', 0) }
  const d = await r.json().catch(() => ({}))
  if (r.status === 401 && !path.startsWith('/login')) dispatchEvent(new Event('signed-out'))
  if (!r.ok) throw new ApiError(d.error ?? 'Something went wrong.', r.status)
  return d
}

/** Load data, and load it again when the server says a matching market changed. */
export function useData<T = any>(path: string, only?: number) {
  const [data, setData] = useState<T>(), [error, setError] = useState('')
  const seq = useRef(0)
  const reload = useCallback(async () => {
    const n = ++seq.current
    try { const d = await api<T>(path); if (n === seq.current) { setData(d); setError('') } }
    catch (e: any) { if (n === seq.current) setError(e.message) }
  }, [path])
  useEffect(() => { void reload(); return () => { seq.current++ } }, [reload])
  useEffect(() => {
    let t: ReturnType<typeof setTimeout> | undefined
    const on = (e: Event) => {
      const ids = (e as CustomEvent<string>).detail
      if (only && ids !== 'all' && !ids.split(',').includes(String(only))) return
      t ??= setTimeout(() => { t = undefined; void reload() }, only ? 100 : 1000)
    }
    addEventListener('changed', on)
    return () => { removeEventListener('changed', on); clearTimeout(t) }
  }, [reload, only])
  return { data, error, reload }
}
export function useRoute() {
  const [r, set] = useState(location.hash.slice(1) || '/')
  useEffect(() => { const f = () => { set(location.hash.slice(1) || '/'); scrollTo(0, 0) }; addEventListener('hashchange', f); return () => removeEventListener('hashchange', f) }, [])
  return r
}
/** Runs a request once at a time and keeps its message. */
export function useAction() {
  const [busy, setBusy] = useState(false), [error, setError] = useState('')
  const run = async (fn: () => Promise<unknown>) => {
    if (busy) return
    setBusy(true); setError('')
    try { await fn() } catch (e: any) { setError(e.message) } finally { setBusy(false) }
  }
  return { busy, error, setError, run }
}
