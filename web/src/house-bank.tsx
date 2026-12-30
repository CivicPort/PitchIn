import { useEffect, useState, type ReactNode } from 'react'
import { api, day, useAction, useData } from './lib.ts'
import { owedAfter, roomToFall } from './loan-math.ts'
import { Err, Field, Seg, Switch } from './parts.tsx'

/** House, Bank tab: the Bank and what it offers. Each part keeps its own settings under its switch. */
export function HouseBank({ me, done }: { me: any; done: () => Promise<void> }) {
  const { data, error, reload } = useData('/bank')
  const { bank, bonds, fund, inflation, borrowing } = me.settings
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
        {data?.prices?.on && (
          <>
            <InflationRate data={data} bank={bank} done={saved} />
            <Part
              label="Prices vary"
              path="/admin/prices-vary"
              on={data.prices.vary}
              hint="The change is different each month, around the percent you set. About one month in ten, prices dip a little, but never below the prices you set."
              done={saved}
            />
          </>
        )}
      </Part>
      <Part
        label="Borrowing"
        path="/admin/borrowing"
        on={borrowing}
        hint="People can ask for a loan to get a reward sooner. You approve each one, and chores pay it back with interest."
        warning="Turn borrowing off? Requests are turned down. Loans people already have stop growing but are still paid back."
        done={saved}
      >
        {data?.borrowing?.on && (
          <>
            <LoanTerms terms={data.borrowing} done={saved} />
            <Part
              label="Limit the interest"
              path="/admin/loan-limit"
              on={data.borrowing.capped}
              hint="A safety net for new loans: interest stops at half of what was borrowed. When this is off, it goes on until the loan is paid, like a real loan."
              warning="Turn the limit off? Interest on new loans goes on until they are paid."
              done={saved}
            />
            <Part
              label="Collateral (advanced)"
              path="/admin/loan-collateral"
              on={data.borrowing.collateral}
              hint="For older kids. Instead of putting minutes in first, they can promise savings, bonds and fund shares. Those stay locked, and pay the loan if it is late."
              warning="Turn collateral off? It is for new loans only. What is promised now stays promised."
              done={saved}
            >
              <Cover terms={data.borrowing} done={saved} />
            </Part>
          </>
        )}
      </Part>
      <Err>{error}</Err>
    </section>
  )
}

/** Made up works with no internet. Real looks the market up online, with the family's own key or one all families share. */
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
          if (to === 'real') {
            if (fund.shared && fund.ready && !fund.real)
              return void save({ real: true }).then(() => setReal(true))
            return setReal(true)
          }
          if (!fund.real) return setReal(false)
          if (confirm(`Go back to made-up prices?${fund.shared ? '' : ' The saved key is deleted.'}`))
            void save({ real: false }).then(() => setReal(false))
        }}
      />
      {real && fund.shared ? (
        <>
          <p className="mute">
            Follows the S&amp;P 500 through a fund called SPY. The market fund moves the same, the steady one
            half as much, and the wild one three times as much.
          </p>
          <p role="status">
            {!fund.real && !fund.ready
              ? 'This is not available yet. Whoever runs Pitch In has to set it up first.'
              : fund.trouble || (fund.lookedAt ? 'Working.' : 'Checking it now.')}
          </p>
        </>
      ) : real ? (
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
  /** Asked before turning it off, when that takes something away. */
  warning?: string
  done: () => Promise<void>
  children?: ReactNode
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
          if (to || !warning || confirm(warning))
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
          label={data.prices.vary ? 'Usual price rise each month' : 'Price rise each month'}
          value={typed}
          onChange={setTyped}
          note={
            rate === null
              ? 'Enter a whole number'
              : `A 100 minute reward costs ${data.prices.vary ? 'about ' : ''}${Math.round(100 * (1 + rate / 100) ** 6)} after 6 months`
          }
        />
      </div>
      <p className="mute">
        Prices next {data.prices.vary ? 'change' : 'go up'} on {day(data.prices.next)}.
      </p>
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

/** Like 1.5, meaning one and a half times the loan. Kept as a percentage. */
const times = (typed: string) => {
  const percent = Math.round(Number(typed.trim().replace(',', '.')) * 100)
  return /^\d([.,]\d{1,2})?$/.test(typed.trim()) && percent >= 100 && percent <= 300 ? percent : null
}
/** How much collateral a loan needs. Less makes shares riskier to promise, and the note says how much. */
function Cover({ terms, done }: { terms: any; done: () => Promise<void> }) {
  const now = [terms.savings, terms.shares].map(percent => String(percent / 100))
  const saved = now.join()
  const [typed, setTyped] = useState(now)
  useEffect(() => setTyped(saved.split(',')), [saved])
  const [savings, shares] = typed.map(times)
  const wrong = 'Enter 1 to 3, like 1.5'
  const locks = (percent: number) => `To borrow 30, they lock ${Math.ceil((30 * percent) / 100)}`
  return (
    <RateForm
      changed={typed.join() !== saved}
      undo={() => setTyped(now)}
      save={async () => {
        if (savings === null || shares === null) throw new Error('Enter a number from 1 to 3, like 1.5.')
        await api('/admin/loan-cover', { savings, shares }, 'PUT')
        await done()
      }}
    >
      <div className="rates">
        <Rate
          label="Savings or bond needed"
          unit=" × loan"
          value={typed[0]}
          onChange={value => setTyped([value, typed[1]])}
          note={savings === null ? wrong : locks(savings)}
        />
        <Rate
          label="Fund shares needed"
          unit=" × loan"
          value={typed[1]}
          onChange={value => setTyped([typed[0], value])}
          note={shares === null ? wrong : locks(shares)}
        />
      </div>
      {shares !== null && (
        <p className="mute">
          {roomToFall(shares) > 0
            ? `Shares can fall ${roomToFall(shares)}% before they no longer cover what was borrowed.`
            : 'If shares fall at all, they no longer cover what was borrowed.'}{' '}
          A lower number is riskier. Changes are for new loans.
        </p>
      )}
    </RateForm>
  )
}

function LoanTerms({ terms, done }: { terms: any; done: () => Promise<void> }) {
  const now = [terms.down, terms.interest, terms.most, terms.weeks, terms.late, terms.wait].map(String)
  const saved = now.join()
  const [typed, setTyped] = useState(now)
  useEffect(() => setTyped(saved.split(',')), [saved])
  const [down, interest, most] = [whole(typed[0], 90), whole(typed[1], 25), whole(typed[2], 600)]
  const weeks = whole(typed[3], 12)
  const late = typed[4].trim() === '0' ? 0 : whole(typed[4], 60)
  const wait = typed[5].trim() === '0' ? 0 : whole(typed[5], 52)
  const type = (i: number) => (value: string) => setTyped(typed.map((old, at) => (at === i ? value : old)))
  const wrong = 'Enter a whole number'
  return (
    <RateForm
      changed={typed.join() !== saved}
      undo={() => setTyped(now)}
      save={async () => {
        if (down === null || down < 5) throw new Error('What they put in must be from 5 to 90%.')
        if (interest === null) throw new Error('Interest must be from 1 to 25%.')
        if (most === null || most < 5) throw new Error('The most to borrow must be from 5 to 600 minutes.')
        if (weeks === null) throw new Error('The time to pay back must be from 1 to 12 weeks.')
        if (late === null) throw new Error('The late fee must be from 0 to 60 minutes.')
        if (wait === null) throw new Error('The wait must be from 0 to 52 weeks.')
        await api('/admin/loan-terms', { down, interest, most, weeks, late, wait }, 'PUT')
        await done()
      }}
    >
      <div className="rates">
        <Rate
          label="They put in first"
          value={typed[0]}
          onChange={type(0)}
          note={down === null ? wrong : `${Math.ceil((down * 45) / 100)} minutes of a 45 minute reward`}
        />
        <Rate
          label="Interest each week"
          value={typed[1]}
          onChange={type(1)}
          note={interest === null ? wrong : `36 minutes become ${owedAfter(36, interest, 1)} after a week`}
        />
        <Rate label="Most to borrow" unit=" min" value={typed[2]} onChange={type(2)} note="At one time" />
        <Rate
          label="Time to pay back"
          unit=" weeks"
          value={typed[3]}
          onChange={type(3)}
          note="Then it is overdue"
        />
        <Rate
          label="Late fee"
          unit=" min"
          value={typed[4]}
          onChange={type(4)}
          note={late === 0 ? 'No late fee' : 'Added once, when overdue'}
        />
        <Rate
          label="Wait after a late loan"
          unit=" weeks"
          value={typed[5]}
          onChange={type(5)}
          note={wait === 0 ? 'They can borrow again at once' : 'No new loans, once it is over'}
        />
      </div>
      <p className="mute">
        While a loan is overdue, all chore minutes go to it and that person cannot get rewards or bet. You can
        always forgive a loan. Changes are for new loans, but the wait changes for everyone at once. Nobody
        can bet or save borrowed minutes, because they go straight to the reward.
      </p>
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
  unit = '%',
  onChange,
}: {
  label: string
  value: string
  note: string
  unit?: string
  onChange: (value: string) => void
}) {
  return (
    <div>
      <Field label={label}>
        <span className="percent">
          <input
            inputMode={unit.includes('×') ? 'decimal' : 'numeric'}
            value={value}
            onChange={e => onChange(e.target.value)}
          />
          {unit}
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
