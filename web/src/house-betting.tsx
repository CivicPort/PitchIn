import { useState } from 'react'
import { api, dollars, useAction, usd } from './lib.ts'
import { Err, Field } from './parts.tsx'
import { BettingSwitch } from './settings.tsx'

type Props = { me: any; data: any; reload: () => Promise<void>; refreshMe: () => void }

/** House, Betting tab: the switch and limit for chores, or cash and earnings for money. */
export function HouseBetting({ me, data, reload, refreshMe }: Props) {
  if (me.settings.chores) return <BettingSwitch me={me} done={refreshMe} />
  return (
    <>
      <div className="tiles gap">
        <div className="card padded">
          <span>Fees earned</span>
          <b>{usd(data.house.fees)}</b>
        </div>
        <div className="card padded">
          <span>Paid to makers</span>
          <b>{usd(data.house.rebates)}</b>
        </div>
        <div className="card padded">
          <span>Traded</span>
          <b>{usd(data.house.volume)}</b>
        </div>
      </div>
      <p className="mute">The house keeps {100 - me.settings.rebatePercent}% of each taker fee.</p>
      <AddCash me={me} data={data} reload={reload} refreshMe={refreshMe} />
      <section>
        <h2>Earnings by bet</h2>
        <div className="card scroll">
          <table>
            <thead>
              <tr>
                <th>Bet</th>
                <th>Traded</th>
                <th>Fees</th>
              </tr>
            </thead>
            <tbody>
              {data.byQuestion.map((question: any) => (
                <tr key={question.id}>
                  <td>
                    <a href={`#/q/${question.id}`}>{question.title}</a>
                    <br />
                    <small className="mute">
                      {question.category}, rate {question.fee_rate ? `0.0${question.fee_rate}` : 0}
                    </small>
                  </td>
                  <td className="nw">{usd(question.volume)}</td>
                  <td>{usd(question.fees)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>
    </>
  )
}

function AddCash({ me, data, reload, refreshMe }: Props) {
  const crediting = useAction()
  const [who, setWho] = useState('')
  const [amount, setAmount] = useState('100')
  const [msg, setMsg] = useState('')
  return (
    <form
      className="card panel"
      onSubmit={e => {
        e.preventDefault()
        void crediting.run(async () => {
          setMsg('')
          if (!who) throw new Error('Choose a person.')
          const created = await api('/admin/credits', { userId: +who, amount: dollars(amount) })
          setMsg(created.waiting ? 'Waiting for a second admin to approve.' : 'Added.')
          await reload()
          refreshMe()
        })
      }}
    >
      <h2>Add cash</h2>
      <Field label="Person">
        <select value={who} onChange={e => setWho(e.target.value)}>
          <option value="">Choose</option>
          {data.people.map((p: any) => (
            <option key={p.id} value={p.id}>
              {p.name}
            </option>
          ))}
        </select>
      </Field>
      <Field label="Amount ($)" hint={`${usd(me.settings.secondAdminFrom)} or more needs a second admin`}>
        <input inputMode="decimal" value={amount} onChange={e => setAmount(e.target.value)} />
      </Field>
      <Err>{crediting.error}</Err>
      <button className="b" disabled={crediting.busy}>
        Add cash
      </button>
      {msg && <p role="status">{msg}</p>}
    </form>
  )
}
