import { useState } from 'react'
import { api, USD, useAction } from './lib.ts'
import { Err, Field } from './parts.tsx'

export function Starter({ market, chores, multi, max, refresh }: any) {
  const action = useAction()
  const [price, setPrice] = useState(String(market.chance ?? 50))
  const [budget, setBudget] = useState('200')
  return (
    <details className="card panel">
      <summary>Add a starter trader{multi && ` for ${market.name}`}</summary>
      <form
        onSubmit={e => {
          e.preventDefault()
          void action.run(async () => {
            await api(`/admin/markets/${market.id}/starter`, {
              price: Number(price),
              budget: Math.round(Number(budget) * USD),
            })
            await refresh()
          })
        }}
      >
        <p>
          It offers to buy and sell automatically so people always have someone to trade with. It can lose its
          whole budget.{chores && ' Its minutes come from the house, so nobody did chores for them.'}
        </p>
        <div className="two">
          <Field label="Starting chance (%)">
            <input type="number" min="5" max="95" value={price} onChange={e => setPrice(e.target.value)} />
          </Field>
          <Field label={chores ? 'Budget (minutes)' : 'Budget ($)'}>
            <input
              type="number"
              min="20"
              max={max / USD}
              value={budget}
              onChange={e => setBudget(e.target.value)}
            />
          </Field>
        </div>
        <Err>{action.error}</Err>
        <button className="b" disabled={action.busy}>
          Add starter trader
        </button>
      </form>
    </details>
  )
}
