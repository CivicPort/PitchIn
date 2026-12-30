import { useState } from 'react'
import { Compound } from './compound.tsx'
import { wholeMinutes } from './bank.tsx'
import { amt, api, mins, USD, useAction } from './lib.ts'
import { Err, Field, Seg } from './parts.tsx'

const lengths = { 1: '1 month', 3: '3 months', 6: '6 months' } as const
type Months = '1' | '3' | '6'

export function Bonds({ me, bonds, done }: { me: any; bonds: any; done: () => Promise<void> }) {
  const buying = useAction()
  const cashing = useAction()
  const [months, setMonths] = useState<Months>('1')
  const [minutes, setMinutes] = useState('10')
  const rate = bonds.rates[months]
  const typed = Number(minutes)
  const valid = Number.isInteger(typed) && typed > 0 && typed <= 100_000
  return (
    <>
      <p>
        Lock your minutes away and they grow faster than savings. You know what you will get before you buy.
        Cash in early and you only get back what you put in.
      </p>
      <Seg
        label="How long"
        value={months}
        options={[
          ['1', lengths[1]],
          ['3', lengths[3]],
          ['6', lengths[6]],
        ]}
        onChange={setMonths}
      />
      <Field label="Minutes to lock">
        <input inputMode="numeric" value={minutes} onChange={e => setMinutes(e.target.value)} />
      </Field>
      <dl>
        <dt>Growth each month</dt>
        <dd>{rate}%</dd>
      </dl>
      {valid && <Compound key={months} own={typed * USD} percent={rate} months={+months} />}
      <Err>{buying.error}</Err>
      <div>
        <button
          className="b"
          disabled={buying.busy || me.minutes < USD}
          onClick={() =>
            void buying.run(async () => {
              await api('/bonds', { months: +months, minutes: wholeMinutes(minutes) })
              await done()
            })
          }
        >
          Buy bond
        </button>
      </div>
      {bonds.list.length > 0 && (
        <div>
          <h3>Your bonds</h3>
          {bonds.list.map((bond: any) => (
            <div className="line flat" key={bond.id}>
              <span>
                {amt(bond.amount, true)} becomes {amt(bond.pays, true)}
                <small>
                  Pays on{' '}
                  {new Date(bond.ends_at).toLocaleDateString('en-US', {
                    month: 'long',
                    day: 'numeric',
                    year: 'numeric',
                  })}
                  , at {bond.rate}% a month
                </small>
              </span>
              {bond.promised ? (
                <small>Promised for your loan</small>
              ) : (
                <button
                  className="b alt"
                  disabled={cashing.busy}
                  aria-label={`Cash in the bond of ${amt(bond.amount, true)} early`}
                  onClick={() => {
                    if (confirm(`Cash in early? You get back ${mins(bond.amount / USD)}, with no growth.`))
                      void cashing.run(async () => {
                        await api(`/bonds/${bond.id}/cash-in`, {})
                        await done()
                      })
                  }}
                >
                  Cash in
                </button>
              )}
            </div>
          ))}
          <Err>{cashing.error}</Err>
        </div>
      )}
    </>
  )
}
