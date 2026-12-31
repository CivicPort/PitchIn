// A device such as a Raspberry Pi updates itself, from outside the app: see deploy/device/update.sh. The app can only
// read what the updater reports, and leave it notes: files that are there or not, in asks/.
import { access, readFile, rm, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { config } from './config.ts'

export type Note = 'now' | 'off' | 'beta'
export type Device = {
  version: number
  released: string
  newest: number
  checked: string
  updated: string
  result: string
  automatic: boolean
  beta: boolean
  asked: boolean
}
const note = (name: Note) => join(config.deviceDir!, 'asks', name)
const has = (name: Note) =>
  access(note(name)).then(
    () => true,
    () => false,
  )

/** Null when this is not a device. */
export async function device(): Promise<Device | null> {
  if (!config.deviceDir) return null
  const [status, off, beta, asked] = await Promise.all([
    readFile(join(config.deviceDir, 'state', 'status.json'), 'utf8')
      .then(text => JSON.parse(text))
      .catch(() => ({ version: 0, released: '', newest: 0, checked: '', updated: '', result: '' })),
    has('off'),
    has('beta'),
    has('now'),
  ])
  return { ...status, automatic: !off, beta, asked }
}
export const leave = (name: Note, there: boolean) =>
  there ? writeFile(note(name), '') : rm(note(name), { force: true })
