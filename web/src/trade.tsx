import { useEffect, useState, type FormEvent, useRef } from 'react'
import { amt, api, num, USD, usd, useAction, word, CENT, price, usdFee, uuid, type Side } from './lib.ts'
import { Err, Field, Seg } from './parts.tsx'

export function Trade({ question, market, me, refresh }: any) {
  const [act, setAct] = useState<'buy' | 'sell'>('buy')
  const [side, setSide] = useState<Side>('Y')
  const [type, setType] = useState<'now' | 'wait'>('now')
  const [qty, setQty] = useState(String(Math.min(50, question.max_stake ?? 50)))
  const [px, setPx] = useState('50')
  const [quote, setQuote] = useState<any>()
  const [check, setCheck] = useState(false)
  const [msg, setMsg] = useState('')
  const action = useAction()
  const key = useRef(uuid())
  const shares = /^\d{1,6}$/.test(qty.trim()) ? +qty : 0
  const myPrice = /^\d{1,2}$/.test(px.trim()) ? +px : 0
  const now = type === 'now'
  const buy = act === 'buy'
  const sideName = word[side]
  const limit = now ? (buy ? 99 : 1) : myPrice
  const position = market.position
  const best = (s: Side) => {
    const y = (s === 'Y') === buy ? market.ask : market.bid
    return y == null ? null : s === 'Y' ? y : 100 - y
  }
  useEffect(() => {
    key.current = uuid()
    setCheck(false)
    action.setError('')
  }, [act, side, type, qty, px, market.id])
  useEffect(() => {
    setMsg('')
  }, [market.id])
  useEffect(() => {
    if (!shares || !limit) {
      setQuote(undefined)
      return
    }
    let live = true
    const t = setTimeout(
      () =>
        api(`/markets/${market.id}/quote`, { act, side, px: limit, qty: shares })
          .then(r => {
            if (live) setQuote({ ...r, for: `${market.id}${act}${side}${limit}/${shares}` })
          })
          .catch(e => {
            if (live) action.setError(e.message)
          }),
      120,
    )
    return () => {
      live = false
      clearTimeout(t)
    }
  }, [market.id, market.book, act, side, limit, shares])
  const current = quote?.for === `${market.id}${act}${side}${limit}/${shares}` ? quote : undefined
  const rest = current && !now ? current.left : 0
  const spend = current ? current.cost + rest * myPrice * CENT : 0
  const choose = (t: 'now' | 'wait') => {
    setType(t)
    if (t === 'wait') setPx(String(best(side) ?? 50))
  }
  const send = () =>
    action.run(async () => {
      const placed = await api(`/markets/${market.id}/orders`, {
        act,
        side,
        px: now ? current.worst : myPrice,
        qty: shares,
        wait: !now,
        key: key.current,
      })
      key.current = uuid()
      setCheck(false)
      setMsg(
        (placed.filled
          ? `${buy ? 'Bought' : 'Sold'} ${num(placed.filled)} ${sideName} for ${amt(placed.cost, question.chores)}${placed.fee ? `, ${buy ? 'plus' : 'minus'} a fee of ${usdFee(placed.fee)}` : ''}. `
          : '') +
          (placed.waiting
            ? `${num(placed.waiting)} ${sideName} waiting at ${price(myPrice, question.chores)}.`
            : now && placed.filled < shares
              ? `${num(shares - placed.filled)} were not available.`
              : ''),
      )
      await refresh()
    })
  const submit = (e: FormEvent) => {
    e.preventDefault()
    setMsg('')
    if (!shares) return action.setError('Enter a whole number of shares.')
    if (!limit) return action.setError(`Enter a price from 1 to 99${question.chores ? '%' : ' cents'}.`)
    if (!current) return
    if (now && !current.filled)
      return action.setError(
        'Nobody is offering this right now. Choose “Name my price” to post your own offer.',
      )
    if (buy && !question.chores && spend >= me.settings.confirmFrom) return setCheck(true)
    void send()
  }
  if (check)
    return (
      <div className="card panel">
        <h2>Check this large trade</h2>
        <p>
          You are buying {num(current ? current.filled + rest : shares)} {sideName} shares for up to{' '}
          <b>{usd(spend + (current?.fee ?? 0))}</b>, including fees. You could lose this full amount.
        </p>
        <Err>{action.error}</Err>
        <div className="btns">
          <button className="b" disabled={action.busy || !current} onClick={send}>
            Confirm trade
          </button>
          <button className="b alt" onClick={() => setCheck(false)}>
            Go back
          </button>
        </div>
      </div>
    )
  return (
    <form className="card panel" onSubmit={submit} noValidate>
      <h2>{question.markets.length > 1 ? market.name : 'Trade'}</h2>
      <Seg
        label="Buy or sell"
        value={act}
        options={[
          ['buy', 'Buy'],
          ['sell', 'Sell'],
        ]}
        onChange={setAct}
      />
      <Seg
        label="Yes or No"
        value={side}
        options={(['Y', 'N'] as const)
          .filter(s => s === 'Y' || question.about_id !== me.id)
          .map(s => [s, `${word[s]} ${best(s) == null ? 'no offers' : price(best(s)!, question.chores)}`])}
        onChange={setSide}
      />
      <Seg
        label="How to trade"
        value={type}
        options={[
          ['now', 'Trade now'],
          ['wait', 'Name my price'],
        ]}
        onChange={choose}
      />
      <div className={now ? '' : 'two'}>
        <Field label="Shares">
          <input inputMode="numeric" value={qty} onChange={e => setQty(e.target.value)} />
        </Field>
        {!now && (
          <Field label={question.chores ? 'Price (%)' : 'Price (¢)'}>
            <input inputMode="numeric" value={px} onChange={e => setPx(e.target.value)} />
          </Field>
        )}
      </div>
      {current && (
        <dl>
          {current.filled > 0 && (
            <>
              <dt>{buy ? 'Cost' : 'You receive'}</dt>
              <dd>{amt(current.cost, question.chores)}</dd>
              <dt>Average price</dt>
              <dd>{price((current.cost / current.filled / CENT).toFixed(1), question.chores)}</dd>
              {!question.chores && (
                <>
                  <dt>Fee</dt>
                  <dd>{question.fee_rate ? usdFee(current.fee) : 'none'}</dd>
                </>
              )}
              {buy && (
                <>
                  <dt>Pays if {sideName} wins</dt>
                  <dd>{amt(current.filled * USD, question.chores)}</dd>
                  {!question.chores && (
                    <>
                      <dt>Most you can lose</dt>
                      <dd>{usd(current.cost + current.fee)}</dd>
                    </>
                  )}
                </>
              )}
            </>
          )}
          {buy && question.chores && spend > 0 && (
            <>
              <dt>Chore time you could lose</dt>
              <dd>{amt(spend, true)}</dd>
            </>
          )}
          {rest > 0 && (
            <>
              <dt>Waiting in the book</dt>
              <dd>
                {num(rest)} at {price(myPrice, question.chores)}
                {!question.chores && ', no fee'}
              </dd>
            </>
          )}
          {now && current.filled > 0 && current.left > 0 && (
            <>
              <dt>Not available</dt>
              <dd>{num(current.left)} shares</dd>
            </>
          )}
        </dl>
      )}
      <Err>{action.error}</Err>
      <button className="b" disabled={action.busy || (!!shares && !!limit && !current)}>
        {buy ? 'Buy' : 'Sell'}{' '}
        {current?.filled && !rest
          ? `${num(current.filled)} ${sideName} for ${amt(current.cost, question.chores)}`
          : shares && myPrice && !now
            ? `${num(shares)} ${sideName} at ${price(myPrice, question.chores)}`
            : sideName}
      </button>
      {msg && <p role="status">{msg}</p>}
      {question.chores && me.minutes < USD && (
        <p>
          You have {amt(me.minutes, true)} to bet. <a href="#/chores">Do a chore to earn more</a>
        </p>
      )}
      {position && position.yes + position.no + position.yes_held + position.no_held > 0 && (
        <p className="mute">
          You hold{' '}
          {[
            position.yes + position.yes_held && `${num(position.yes + position.yes_held)} Yes`,
            position.no + position.no_held && `${num(position.no + position.no_held)} No`,
          ]
            .filter(Boolean)
            .join(' and ')}
          {position.yes_held + position.no_held > 0 &&
            `, with ${num(position.yes_held + position.no_held)} set aside for sale`}
          .
        </p>
      )}
    </form>
  )
}
