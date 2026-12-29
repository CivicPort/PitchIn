import { useEffect, useState, type ReactNode } from 'react'
import { api, day, useAction, useData } from './lib.ts'
import { Err, Field, Seg, Switch } from './parts.tsx'

/** House, Bank tab: the Bank and what it offers. Each part keeps its own settings under its switch. */
export function HouseBank({ me, done }: { me: any; done: () => Promise<void> }) {
  const { data, error, reload } = useData('/bank')
  const { bank, bonds, fund, inflation } = me.settings
  const saved = async () => {
    await reload()
    await done()
  }
  return (
    <section className="card panel form parts">
      <Part
        label="Bank"
        path="/admin/bank"
        on={bank}
        hint="People can save minutes, and savings grow every month."
        warning="Turn the Bank off? Bonds and the funds end too, and everyone gets back what theirs is worth now."
        done={saved}
      >
        {data?.savings && <SavingsRate data={data} bonds={bonds} done={saved} />}
      </Part>
      {bank && (
        <>
          <Part
            label="Bonds"
            path="/admin/bonds"
            on={bonds}
            hint="People can lock minutes for a set time, and they grow faster than savings."
            warning="Turn bonds off? Everyone gets back what they put in, with the growth so far."
            done={saved}
          >
            {data?.bonds?.rates && <BondRates rates={data.bonds.rates} done={saved} />}
          </Part>
          <Part
            label="Funds"
            path="/admin/fund"
            on={fund}
            hint="People can buy shares in a steady, a market or a wild fund. Prices go up and down, so they can lose minutes."
            warning="Turn the funds off? Waiting orders are cancelled and everyone gets what their shares are worth now."
            done={saved}
          >
            {data?.fund?.on && <FundSource fund={data.fund} done={saved} />}
          </Part>
        </>
      )}
      <Part
        label="Rising prices"
        path="/admin/inflation"
        on={inflation}
        hint="Rewards cost a little more every month, so minutes that sit still buy less. It teaches inflation."
        warning="Turn rising prices off? Rewards go back to the prices you set."
        done={saved}
      >
        {data?.prices?.on && <InflationRate data={data} bank={bank} done={saved} />}
      </Part>
      <Err>{error}</Err>
    </section>
  )
}

/** Made up works with no internet. Real looks the market up online with the family's own key. */
function FundSource({ fund, done }: { fund: any; done: () => Promise<void> }) {
  const action = useAction()
  const [real, setReal] = useState<boolean>(fund.real)
  const [key, setKey] = useState('')
  const save = (body: object) =>
    action.run(async () => {
      await api('/admin/fund-source', body, 'PUT')
      setKey('')
      await done()
    })
  return (
    <div className="source">
      <h3>Where the prices come from</h3>
      <Seg
        label="Where the prices come from"
        value={real ? 'real' : 'made'}
        options={[
          ['made', 'Made up (offline)'],
          ['real', 'Real market (online)'],
        ]}
        onChange={to => {
          if (to === 'real') return setReal(true)
          if (!fund.real) return setReal(false)
          if (confirm('Go back to made-up prices? The saved key is deleted.'))
            void save({ real: false }).then(() => setReal(false))
        }}
      />
      {real ? (
        <form
          noValidate
          onSubmit={e => {
            e.preventDefault()
            void save({ real: true, key: key.trim() })
          }}
        >
          <p className="mute">
            Follows the S&amp;P 500 through a fund called SPY. The market fund moves the same, the steady one
            half as much, and the wild one three times as much. It needs the internet and your own free key
            from{' '}
            <a href="https://www.alphavantage.co/support/#api-key" target="_blank" rel="noreferrer">
              Alpha Vantage
            </a>
            , for personal use at home. Only the key and the name SPY are sent.
          </p>
          {fund.real && (
            <p role="status">
              {fund.trouble ||
                (fund.lookedAt ? 'Working. The key is saved.' : 'The key is saved. Checking it now.')}
            </p>
          )}
          <Field label={fund.real ? 'New key' : 'Your key'}>
            <span className="with">
              <input
                value={key}
                autoComplete="off"
                spellCheck={false}
                onChange={e => setKey(e.target.value)}
              />
              <button className="b alt" disabled={action.busy || !/^[A-Za-z0-9]{8,64}$/.test(key.trim())}>
                Save
              </button>
            </span>
          </Field>
        </form>
      ) : (
        <p className="mute">The app makes up each day's changes. Nothing goes online.</p>
      )}
      <Err>{action.error}</Err>
    </div>
  )
}

/** A switch, with its settings under it while it is on. */
function Part({
  label,
  path,
  on,
  hint,
  warning,
  done,
  children,
}: {
  label: string
  path: string
  on: boolean
  hint: string
  warning: string
  done: () => Promise<void>
  children: ReactNode
}) {
  const action = useAction()
  return (
    <div className="part">
      <Switch
        label={label}
        on={on}
        hint={hint}
        disabled={action.busy}
        onChange={to => {
          if (to || confirm(warning))
            void action.run(async () => {
              await api(path, { on: to }, 'PUT')
              await done()
            })
        }}
      />
      <Err>{action.error}</Err>
      {on && children}
    </div>
  )
}

const whole = (typed: string, most: number) =>
  /^\d+$/.test(typed.trim()) && +typed >= 1 && +typed <= most ? +typed : null
/** What 100 minutes turn into, so a percentage means something. */
const becomes = (rate: number | null, months: number) =>
  rate === null
    ? 'Enter a whole number'
    : `100 minutes become ${Math.round(100 * (1 + rate / 100) ** months)}`

function SavingsRate({ data, bonds, done }: { data: any; bonds: boolean; done: () => Promise<void> }) {
  const now: number = data.savings.rate
  const [typed, setTyped] = useState(String(now))
  useEffect(() => setTyped(String(now)), [now])
  const rate = whole(typed, 20)
  const { 1: one, 3: three, 6: six } = data.bonds.rates ?? {}
  const lifts = bonds && rate !== null && (rate >= one || rate + 1 >= three || rate + 2 >= six)
  return (
    <RateForm
      changed={typed !== String(now)}
      undo={() => setTyped(String(now))}
      save={async () => {
        if (rate === null) throw new Error('Enter a whole number from 1 to 20.')
        await api('/admin/bank-rate', { percent: rate }, 'PUT')
        await done()
      }}
    >
      <div className="rates">
        <Rate label="Growth each month" value={typed} onChange={setTyped} note={becomes(rate, 1)} />
      </div>
      <p className="mute">The house gives these extra minutes, so a small number is best.</p>
      {lifts && <p>Bonds will go up too, because they always grow faster than savings.</p>}
    </RateForm>
  )
}

function InflationRate({ data, bank, done }: { data: any; bank: boolean; done: () => Promise<void> }) {
  const now: number = data.prices.rate
  const [typed, setTyped] = useState(String(now))
  useEffect(() => setTyped(String(now)), [now])
  const rate = whole(typed, 10)
  const savings: number = data.savings.rate
  return (
    <RateForm
      changed={typed !== String(now)}
      undo={() => setTyped(String(now))}
      save={async () => {
        if (rate === null) throw new Error('Enter a whole number from 1 to 10.')
        await api('/admin/inflation-rate', { percent: rate }, 'PUT')
        await done()
      }}
    >
      <div className="rates">
        <Rate
          label="Price rise each month"
          value={typed}
          onChange={setTyped}
          note={
            rate === null
              ? 'Enter a whole number'
              : `A 100 minute reward costs ${Math.round(100 * (1 + rate / 100) ** 6)} after 6 months`
          }
        />
      </div>
      <p className="mute">Prices next go up on {day(data.prices.next)}.</p>
      {bank && rate !== null && (
        <p>
          Savings grow {savings}% a month, so they{' '}
          {savings < rate
            ? 'fall behind prices.'
            : savings > rate
              ? 'stay ahead of prices.'
              : 'just keep up.'}
        </p>
      )}
    </RateForm>
  )
}

const LOCKS = [
  [1, 'one', '1 month'],
  [3, 'three', '3 months'],
  [6, 'six', '6 months'],
] as const
function BondRates({ rates, done }: { rates: Record<number, number>; done: () => Promise<void> }) {
  const now = LOCKS.map(([months]) => String(rates[months]))
  const saved = now.join()
  const [typed, setTyped] = useState(now)
  useEffect(() => setTyped(saved.split(',')), [saved])
  return (
    <RateForm
      changed={typed.join() !== saved}
      undo={() => setTyped(now)}
      save={async () => {
        const body: Record<string, number> = {}
        LOCKS.forEach(([, name], i) => {
          const rate = whole(typed[i], 25)
          if (rate === null) throw new Error('Enter whole numbers from 1 to 25.')
          body[name] = rate
        })
        await api('/admin/bond-rates', body, 'PUT')
        await done()
      }}
    >
      <h3>Growth each month, if locked for</h3>
      <div className="rates">
        {LOCKS.map(([months, name, label], i) => (
          <Rate
            key={name}
            label={label}
            value={typed[i]}
            onChange={value => setTyped(typed.map((old, at) => (at === i ? value : old)))}
            note={becomes(whole(typed[i], 25), months)}
          />
        ))}
      </div>
      <p className="mute">Changes are for new bonds. Bonds people already have stay the same.</p>
    </RateForm>
  )
}

function Rate({
  label,
  value,
  note,
  onChange,
}: {
  label: string
  value: string
  note: string
  onChange: (value: string) => void
}) {
  return (
    <div>
      <Field label={label}>
        <span className="percent">
          <input inputMode="numeric" value={value} onChange={e => onChange(e.target.value)} />%
        </span>
      </Field>
      <small className="mute">{note}</small>
    </div>
  )
}

/** Save and Undo appear only once something has changed. */
function RateForm({
  changed,
  undo,
  save,
  children,
}: {
  changed: boolean
  undo: () => void
  save: () => Promise<void>
  children: ReactNode
}) {
  const action = useAction()
  return (
    <form
      noValidate
      onSubmit={e => {
        e.preventDefault()
        if (changed) void action.run(save)
      }}
    >
      {children}
      {changed && (
        <>
          <Err>{action.error}</Err>
          <div className="btns">
            <button className="b" disabled={action.busy}>
              Save
            </button>
            <button type="button" className="b alt" disabled={action.busy} onClick={undo}>
              Undo
            </button>
          </div>
        </>
      )}
    </form>
  )
}
