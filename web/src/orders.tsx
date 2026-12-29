import { useState } from 'react'
import { api, num, useAction, word, price, type Side } from './lib.ts'
import { Err, Seg } from './parts.tsx'

export function Book({ market, multi, chores }: { market: any; multi: boolean; chores: boolean }) {
  const [side, setSide] = useState<Side>('Y')
  const ownPrice = (y: number) => (side === 'Y' ? y : 100 - y)
  const sells = market.book
    .filter((b: any) => b.bid === (side === 'N'))
    .map((b: any) => [ownPrice(b.y), b.qty])
    .sort((a: any, b: any) => a[0] - b[0])
    .slice(0, 5)
    .reverse()
  const buys = market.book
    .filter((b: any) => b.bid === (side === 'Y'))
    .map((b: any) => [ownPrice(b.y), b.qty])
    .sort((a: any, b: any) => b[0] - a[0])
    .slice(0, 5)
  return (
    <section>
      <h2>Order book{multi && `: ${market.name}`}</h2>
      {sells.length + buys.length ? (
        <div className="card scroll">
          <div className="bookhead">
            <Seg
              label="Shares shown in the order book"
              value={side}
              options={[
                ['Y', 'Yes shares'],
                ['N', 'No shares'],
              ]}
              onChange={setSide}
            />
          </div>
          <table className="bk">
            <thead>
              <tr>
                <th>Offers</th>
                <th>Price</th>
                <th>Shares</th>
              </tr>
            </thead>
            <tbody>
              {sells.map(([y, n]: any) => (
                <tr key={'s' + y}>
                  <td>For sale</td>
                  <td>{price(y, chores)}</td>
                  <td>{num(n)}</td>
                </tr>
              ))}
              {buys.map(([y, n]: any) => (
                <tr className="buy" key={'b' + y}>
                  <td>Wanted</td>
                  <td>{price(y, chores)}</td>
                  <td>{num(n)}</td>
                </tr>
              ))}
            </tbody>
          </table>
          {market.starter && (
            <p className="mute padded">Some offers here come from the automatic starter trader.</p>
          )}
        </div>
      ) : (
        <div className="card padded">
          <p>No offers yet. Name your price to start this bet.</p>
        </div>
      )}
    </section>
  )
}

export function Orders({ orders, after }: { orders: any[]; after: () => Promise<void> }) {
  const action = useAction()
  if (!orders.length) return null
  return (
    <section>
      <h2>Your waiting orders</h2>
      <Err>{action.error}</Err>
      <div className="card">
        {orders.map(order => (
          <div className="line" key={order.id}>
            <span>
              {order.act === 'buy' ? 'Buy' : 'Sell'} {num(order.left)} {word[order.side as Side]} at{' '}
              {price(order.px, order.chores)}
              {(order.title || order.name) && (
                <small>
                  {order.title ? <a href={`#/q/${order.question_id}`}>{order.title}</a> : order.name}
                  {order.title && order.outcomes > 1 ? `, ${order.name}` : ''}
                </small>
              )}
            </span>
            <button
              className="b alt"
              disabled={action.busy}
              aria-label={`Cancel order for ${order.left} ${word[order.side as Side]} at ${price(order.px, order.chores)}`}
              onClick={() =>
                action.run(async () => {
                  await api(`/orders/${order.id}`, undefined, 'DELETE')
                  await after()
                })
              }
            >
              Cancel
            </button>
          </div>
        ))}
      </div>
    </section>
  )
}
