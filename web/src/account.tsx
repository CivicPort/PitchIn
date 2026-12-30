import { useRef, useState, type FormEvent } from 'react'
import { Avatar } from './avatar.tsx'
import { api, useAction, useData } from './lib.ts'
import { Err, Field, Switch } from './parts.tsx'
import { OwnEmail } from './reset.tsx'

/** What someone changes about themselves. Everyone has this page, kids too. */
export function Account({ me, refreshMe }: { me: any; refreshMe: () => void }) {
  const { data, reload } = useData<any>('/account')
  return (
    <>
      <h1>Your settings</h1>
      <div className="cols even">
        <div className="side">
          <Look me={me} avatars={data?.avatars} refreshMe={refreshMe} />
          {me.settings.chores && me.role === 'admin' && <Plays me={me} refreshMe={refreshMe} />}
          {me.settings.chores && me.plays && <Color me={me} refreshMe={refreshMe} />}
        </div>
        <div className="side">
          {me.role === 'admin' && data?.parent && <OwnEmail parent={data.parent} reload={reload} />}
          <Password name={data?.parent?.email ?? me.name} />
        </div>
      </div>
    </>
  )
}

const COLORS = ['', 'teal', 'blue', 'purple', 'pink', 'green', 'orange']
function Color({ me, refreshMe }: { me: any; refreshMe: () => void }) {
  const action = useAction()
  return (
    <section className="card panel">
      <h2>Color of your minutes</h2>
      <div className="colors" role="group" aria-label="Color of your minutes">
        {COLORS.map(color => (
          <button
            type="button"
            key={color}
            className={`hero ${color}`}
            aria-label={color || 'yellow'}
            aria-pressed={color === (me.color ?? '')}
            disabled={action.busy}
            onClick={() =>
              void action.run(async () => {
                await api('/account/color', { color }, 'PUT')
                refreshMe()
              })
            }
          >
            {color === (me.color ?? '') && '✓'}
          </button>
        ))}
      </div>
      <Err>{action.error}</Err>
    </section>
  )
}

function Plays({ me, refreshMe }: { me: any; refreshMe: () => void }) {
  const action = useAction()
  return (
    <section className="card panel">
      <Switch
        label="I play too"
        hint={
          me.plays
            ? 'On. Your own chores, savings and bets are under My minutes.'
            : 'Off. Turn it on to do chores, save and bet alongside your kids.'
        }
        on={me.plays}
        disabled={action.busy}
        onChange={on =>
          void action.run(async () => {
            await api('/account/plays', { on }, 'PUT')
            refreshMe()
          })
        }
      />
      {!me.plays && me.minutes > 0 && <p className="mute">Your minutes are kept for when you turn it on.</p>}
      <Err>{action.error}</Err>
    </section>
  )
}

const SIDE = 256
/** The middle of a picture, small and square. Drawing it again also leaves out where a phone took it. */
async function small(file: File) {
  const address = await new Promise<string>((done, fail) => {
    const reader = new FileReader()
    reader.onload = () => done(String(reader.result))
    reader.onerror = () => fail(new Error('This picture could not be opened.'))
    reader.readAsDataURL(file)
  })
  const picture = new Image()
  picture.src = address
  await picture.decode().catch(() => {
    throw new Error('This picture could not be opened. Try a JPEG or PNG.')
  })
  const { naturalWidth: width, naturalHeight: height } = picture
  const side = Math.min(width, height)
  const canvas = document.createElement('canvas')
  canvas.width = canvas.height = SIDE
  const draw = canvas.getContext('2d')!
  draw.fillStyle = '#fff'
  draw.fillRect(0, 0, SIDE, SIDE)
  draw.imageSmoothingQuality = 'high'
  draw.drawImage(picture, (width - side) / 2, (height - side) / 2, side, side, 0, 0, SIDE, SIDE)
  return canvas.toDataURL('image/jpeg', 0.85).split(',')[1]
}

function Look({ me, avatars, refreshMe }: { me: any; avatars?: string[]; refreshMe: () => void }) {
  const action = useAction()
  const file = useRef<HTMLInputElement>(null)
  const choose = (avatar: string) =>
    void action.run(async () => {
      await api('/account/avatar', { avatar }, 'PUT')
      refreshMe()
    })
  return (
    <section className="card panel">
      <div className="you">
        <Avatar person={me} size={72} />
        <h2>
          {me.name}
          <small className="mute">Your family sees this next to your name.</small>
        </h2>
      </div>
      <div className="avatars" role="group" aria-label="Choose an avatar">
        {avatars?.map(a => (
          <button
            type="button"
            key={a}
            aria-label={`Avatar ${a}`}
            aria-pressed={a === me.avatar}
            disabled={action.busy}
            onClick={() => choose(a)}
          >
            {a}
          </button>
        ))}
      </div>
      <Err>{action.error}</Err>
      <div className="btns">
        <input
          ref={file}
          type="file"
          accept="image/*"
          hidden
          onChange={e => {
            const picked = e.target.files?.[0]
            e.target.value = '' // so the same one can be chosen again
            if (picked)
              void action.run(async () => {
                await api('/account/photo', { jpeg: await small(picked) }, 'PUT')
                refreshMe()
              })
          }}
        />
        <button type="button" className="b" disabled={action.busy} onClick={() => file.current?.click()}>
          Use a picture
        </button>
        {me.avatar && (
          <button type="button" className="b alt" disabled={action.busy} onClick={() => choose('')}>
            Use my first letter
          </button>
        )}
      </div>
    </section>
  )
}

function Password({ name }: { name: string }) {
  const action = useAction()
  const [saved, setSaved] = useState(false)
  const submit = (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault()
    const form = e.currentTarget
    const { old, password } = Object.fromEntries(new FormData(form))
    setSaved(false)
    void action.run(async () => {
      await api('/account/password', { old, password })
      form.reset()
      setSaved(true)
    })
  }
  return (
    <form className="card panel" onSubmit={submit}>
      <h2>Change your password</h2>
      <input type="hidden" name="username" value={name} autoComplete="username" />
      <Field label="Password now">
        <input name="old" type="password" required maxLength={200} autoComplete="current-password" />
      </Field>
      <Field label="New password" hint="10 or more characters">
        <input
          name="password"
          type="password"
          required
          minLength={10}
          maxLength={200}
          autoComplete="new-password"
        />
      </Field>
      <Err>{action.error}</Err>
      {saved && <p role="status">Saved. Your other devices have been logged out.</p>}
      <button className="b" disabled={action.busy}>
        Save password
      </button>
    </form>
  )
}
