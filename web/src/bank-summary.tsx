import { type ReactNode } from 'react'
import { amt, soon } from './lib.ts'

const sum = (list: any[], field: string) => list.reduce((total, item) => total + item[field], 0)
/** What a person is waiting to put in one fund. */
export const waitingToBuy = (fund: any): number =>
  sum(
    fund.waiting.filter((order: any) => order.kind === 'buy'),
    'amount',
  )
/** Says up or down in words, with an arrow and a color. */
export function Change({ by }: { by: number }) {
  if (!by) return <span className="change">No change yet</span>
  return (
    <span className={by > 0 ? 'change up' : 'change down'}>
      <i aria-hidden="true">{by > 0 ? '▲' : '▼'}</i> {by > 0 ? 'Up' : 'Down'} {amt(Math.abs(by), true)}
    </span>
  )
}

/** Adds up what a person has in the Bank, with the funds they are in. */
export function inBank({ savings, bonds, fund }: any) {
  const locked: number = bonds.on ? sum(bonds.list, 'amount') : 0
  const funds: any[] = (fund.on ? fund.funds : []).filter(
    (one: any) => one.worth > 0 || waitingToBuy(one) > 0,
  )
  const inFunds = funds.reduce((all: number, one: any) => all + one.worth + waitingToBuy(one), 0)
  return { locked, funds, total: savings.saved + locked + inFunds }
}

/** What a person has in the Bank and how each part is doing. Only what they have gets a row. */
export function BankSummary({ data }: { data: any }) {
  const { savings, bonds, fund } = data
  const { locked, funds, total } = inBank(data)
  const goingIn = (minutes: number) =>
    `${amt(minutes, true)} going in ${fund.next ? soon(fund.next) : 'at the next price'}`
  return (
    <section className="card panel bank-summary" aria-labelledby="bank-summary">
      <div className="top">
        <h2 id="bank-summary">Your Bank</h2>
        <a className="b alt" href="#/bank">
          Open the Bank
        </a>
      </div>
      {total > 0 ? (
        <ul className="owned">
          {savings.saved > 0 && (
            <Owned name="Savings" minutes={savings.saved} note={`Grows ${savings.rate}% a month`}>
              <Change by={savings.grown} />
            </Owned>
          )}
          {locked > 0 && (
            <Owned name="Bonds" minutes={locked} note="Locked until they are done">
              <span className="change up">Will be {amt(sum(bonds.list, 'pays'), true)}</span>
            </Owned>
          )}
          {funds.map((one: any) => {
            const waiting = waitingToBuy(one)
            return (
              <Owned
                key={one.id}
                name={`${one.name} fund`}
                minutes={one.worth || waiting}
                note={waiting > 0 ? goingIn(waiting) : `You put in ${amt(one.cost, true)}`}
              >
                {one.worth > 0 ? (
                  <Change by={one.worth - one.cost} />
                ) : (
                  <span className="change">Not started yet</span>
                )}
              </Owned>
            )
          })}
        </ul>
      ) : (
        <p>Nothing in here yet. Put some minutes in and watch what happens to them.</p>
      )}
    </section>
  )
}

/** One thing someone has, with how it is doing. Without minutes, it is over and only the result counts. */
export function Owned({
  name,
  minutes,
  note,
  children,
}: {
  name: string
  minutes?: number
  note: string
  children: ReactNode
}) {
  return (
    <li>
      <span>
        <strong>{name}</strong>
        <small>{note}</small>
      </span>
      <span>
        {minutes !== undefined && <b>{amt(minutes, true)}</b>}
        {children}
      </span>
    </li>
  )
}
