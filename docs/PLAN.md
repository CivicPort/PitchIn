# Pitch In plan

Pitch In is a prediction market. People buy and sell shares in what will happen.
A winning share pays $1.00 and a losing share pays nothing. The house earns a small fee on trades.

**Status:** version 1 is built and runs in a local cluster. See [the README](../README.md) to use it.
Where this plan and the code differ, the table below is right.
**Clickable mockup:** [mockup.html](mockup.html)
**Earlier version:** [group pools](pools-version/PLAN.md)

## What was built differently, or not yet

| Plan | Built |
| --- | --- |
| Several groups | One group for each installation |
| Authenticator app for staff | Not built. Passwords only, so do not open this to a wider network yet. |
| Extra setup for a larger cluster, HTTPS | Not built. Runs on one Mac, reachable from that Mac only. |
| PgBouncer | Left out. Two app pods do not need it. |
| Migration job | Runs as each pod starts, one at a time |
| Jobs table | Left out. The worker reads what is due from the markets themselves. |
| Creator can delete an untraded market | Not built |
| Port 8080 | Port 8090 |
| Cash only | An admin switch replaces cash with minutes earned by doing chores, for new markets. Minutes also buy rewards and fill a shared family jar. Betting can be ended for good, leaving the chores |

Load test on December 29, 2026, on one Mac with everything in the local cluster: 200 people connected,
200 orders a second for 25 seconds, 50 a second in one market. All 5,000 orders were accepted. 95% were
answered within 6 ms and the slowest took about 45 ms. The ledger balanced afterwards. The test had
200 accounts, not the 1,000 in the target.

## What we match, and what we do not

| Polymarket | Pitch In |
| --- | --- |
| Yes and No shares that pay $1 or $0 | Same |
| Order book, where users trade with each other | Same |
| Selling before the result | Same |
| Fee paid only by the taker, using `shares x rate x price x (1 - price)` | Same formula and category rates |
| Rebates in tiers for makers and takers | One flat maker rebate |
| Results proposed, then open to challenge | Same idea, decided by a named reviewer |
| Crypto wallets and stablecoins | Play money in our own ledger |
| Name, logo and design | Our own |

**Real money is out of scope.** A real-money exchange like this is regulated, and Polymarket itself
faces legal challenges from US states. Get legal advice before connecting any payment method.

## How trading works

- A share price runs from 1¢ to 99¢ and reads as a chance: 62¢ means about 62%.
- One Yes share plus one No share is always worth $1.00.
- **New shares:** if one person bids 62¢ for Yes and another bids 38¢ for No, the two amounts make
  $1.00. That dollar goes into escrow, and each person receives a share.
- **Resale:** a holder can sell to someone else at any time before trading closes. Escrow does not change.
- **Both selling:** if a Yes holder and a No holder sell at prices that add up to $1.00, the pair is
  cancelled and the dollar leaves escrow.
- **Result:** each winning share is paid $1.00 from escrow. Escrow then holds exactly zero.

Because every pair is backed by a dollar, the house never owes more than it holds.

### Orders

| Type | Meaning |
| --- | --- |
| Trade now | Takes the best offers available. Anything that cannot be filled is dropped. A price limit protects against the price moving. |
| Name my price | Fills what it can at that price or better, then waits in the order book |

- Best price goes first; at the same price, the earliest order goes first.
- Waiting buy orders set aside cash. Waiting sell orders set aside shares.
- People cannot trade with themselves; their older order is cancelled.
- Shares are whole numbers and prices are whole cents.

### Questions with several outcomes

Each outcome is its own Yes/No market, such as "Dana wins" and "Luis wins". Exactly one ends as Yes.
Their prices can add up to a little more or less than 100%.

## How the house gets paid

`fee = shares x rate x price x (1 - price)`

| Category | Rate | Fee on 100 shares at 50¢ |
| --- | ---: | ---: |
| Sports, elections, finance, tech, other | 0.05 | $1.25 |
| Culture, weather, economics, other politics, other crypto | 0.01 | $0.25 |
| Geopolitics | 0 | none |

These rates were read from [Polymarket's fee page](https://docs.polymarket.com/trading/fees) on
December 29, 2026. They are settings in Pitch In and will not follow later changes automatically.

- The taker pays: the person whose order fills straight away against a waiting order.
- The maker, whose order was waiting, pays nothing and receives 15% of the fee. The flat 15% is our
  simplification. The house keeps the remaining 85%.
- The fee is shown before the trade. A market's rate cannot change after it opens.
- There is no fee on payouts, deposits or cancelled orders.
- The house earns the same whichever side wins.

## The empty-market problem

Trading needs offers on both sides. A small group will often find none, so:

- A new market asks its creator to post the first prices.
- The screen says plainly when nobody is offering, and suggests naming a price.
- A group admin can switch on a **starter trader**, an automatic account that offers both sides.
  It is off by default. It uses a fixed play-money budget and **can lose all of it**, because it is
  really taking bets. Its orders are labelled.

If groups stay under about 20 active people, the pool version is likely to work better.

## Market lifecycle

```text
OPEN ──closing time──> CLOSED ──resolver posts result──> RESULT POSTED
                          |                                |        |
                          |                       challenged      24h, no challenge
                          |                                |        |
                          └── no result after 7 days ──> UNDER REVIEW   ├─ under $5,000 held ──> PAID
                                                           |        └─ $5,000 or more ──> NEEDS APPROVAL ──> PAID
                                                           └── reviewer decides ──> PAID or VOID
```

- Closing cancels every waiting order and returns the cash or shares set aside.
- The resolver, the reviewer and the house account cannot trade in the market.
- **VOID pays 50¢ for every share**, Yes or No. Original prices cannot simply be refunded, because
  shares may have changed hands many times. Some people gain and some lose, and trading fees are not
  returned, so the question must be written carefully.
- A creator can delete a market only before its first trade.

## Limits

| Control | Default |
| --- | ---: |
| Most one person can have at stake in a market | $2,500.00 |
| Most one person can spend in a day | $5,000.00 |
| Extra confirmation step | trades of $500.00 or more |
| Reviewer must approve the payout | $5,000.00 or more in escrow |
| Most escrow in one question | $250,000.00 |

Members can set lower personal limits or pause their own trading. Raising a personal limit takes 24
hours. Resolvers, reviewers and admins must use an authenticator app when logging in.

## Architecture

```text
Browser ──> Ingress ──> app (2 to 6 pods) ──> PgBouncer ──> Postgres
                        API + web UI                          ^
                        worker (2 pods) ----------------------+
                        closing, payouts, starter trader
```

| Part | Choice | Why |
| --- | --- | --- |
| Shape | One codebase, run as `app` and `worker` | A trade changes orders, shares, cash and fees together, in one database transaction |
| Matching | Inside Postgres transactions, one market at a time | Correct and simple. No separate matching service to keep in step with the ledger. |
| API | TypeScript, Fastify | Shares one language with the UI. Saving trades in Postgres is the slow part, so Rust would gain little at this size; Python would also work. |
| UI | React, Vite | Static files served by the API |
| Live prices | Server-sent events, sent from Postgres notifications | Prices change too often for 5-second polling |
| Packaging | Helm, with `local` and `cluster` settings | The same chart runs on the Mac and on a larger cluster |

Modules: `auth`, `groups`, `ledger`, `markets`, `matching`, `jobs`. Only `ledger` may write cash or share rows.

**The limit of this design:** orders in the same market are handled one after another. If a single
market needs more than the target below, matching moves to an in-memory service, where Rust would
be a good choice. That is much more work, so build it only if the load test shows a need.

| Target, to be tested | |
| --- | ---: |
| Registered users | 1,000 |
| Online at once | 200 |
| Orders per second in one market | 50 |
| Orders per second overall | 200 |
| Time to accept an order (95th percentile) | under 300 ms |

## Ledger rules

1. Amounts are whole numbers of $0.00001, because fees use five decimal places. Never floating point.
2. Every transfer adds up to zero, and entries are never edited or deleted.
3. Yes shares and No shares in a market are always equal in number.
4. Escrow in a market always equals $1.00 times that number.
5. Cash and shares cannot go below zero, including amounts set aside for orders.
6. A market pays out once, enforced by a unique constraint.
7. Each order carries an idempotency key, so repeating a request has no extra effect.

Rules 3 and 4 are checked inside every trade. A nightly job checks the whole ledger.

## Data model

| Table | Holds |
| --- | --- |
| `users`, `sessions`, `groups`, `memberships`, `limits` | People, roles and limits |
| `questions` | Terms, category, fee rate, closing time, resolver, reviewer, state |
| `markets` | One Yes/No market per outcome |
| `orders` | Side, buy or sell, price, shares, shares filled, state |
| `trades` | Maker order, taker order, price, shares, fee, rebate |
| `positions` | Yes and No shares per person, including shares set aside |
| `accounts`, `transfers`, `entries` | Cash ledger: wallets, set-aside cash, escrow, house |
| `results`, `challenges`, `approvals`, `audit_events`, `jobs` | Decisions, history and background work |

## API

| Request | Purpose |
| --- | --- |
| `GET /api/questions`, `POST /api/questions` | Browse and create |
| `GET /api/markets/:id/book`, `/trades` | Order book and price history |
| `POST /api/markets/:id/quote` | Cost, fee and payout before trading |
| `POST /api/markets/:id/orders` | Trade now, or name a price |
| `DELETE /api/orders/:id` | Cancel a waiting order |
| `GET /api/portfolio` | Shares, orders and cash |
| `POST /api/questions/:id/result`, `/challenge`, `/approve`, `/rule` | Settle the question |
| `GET /api/house` | Fees earned and ledger health |
| `GET /api/stream` | Live prices |

## UI

| Screen | What it does |
| --- | --- |
| Markets | Chance, amount traded, search and filter |
| Market | Chance, price history, order book, trade panel, your shares and waiting orders |
| Portfolio | What you hold, what you paid, what it is worth now, and waiting orders |
| New market | Question, outcomes, category and its fee rate, closing time, first prices |
| Review queue | Results to approve and challenges to decide |
| House | Fees earned by market, rebates paid, ledger health |

Look and feel: bright, rounded and friendly, like a party game rather than a casino or a bank.

- Each question is a jar of coins. Coin colours show the current chances.
- Confetti falls once when you win. It respects the reduced-motion setting.
- Amounts are large and plain, and losses are stated clearly.
- No countdown pressure, "almost won" messages or nudges to trade again after a loss.

Design rules:

- Before every trade, show the cost, the fee, and the most you can win or lose.
- Say "Trade now" and "Name my price", not "market order" and "limit order".
- Buttons name the effect: "Buy 50 Yes for $31.50".
- State is written in words, never shown by colour alone.
- Works at phone width.

## Kubernetes

| Resource | Local (kind on the Mac) | Larger cluster |
| --- | --- | --- |
| `app` | 2 pods | 2 to 6 pods |
| `worker` | 1 pod | 2 pods |
| Postgres | 1 pod with a volume | 3 instances run by CloudNativePG, or a managed database |
| PgBouncer | 1 pod | 2 pods |
| Address | `localhost:8080` | A real domain with HTTPS |
| Backups | `make backup` | Continuous backup to separate storage, with restore tests |

Live-price connections listen to Postgres directly, because notifications do not work through
PgBouncer in transaction mode.

One Mac is fine for building, testing and small groups. If it sleeps or restarts, everyone is locked
out. Move to the larger setup before inviting a wide group. Deleting the kind cluster deletes its
data, so that script takes a backup first.

## Build order

1. **Ledger and matching**, tested against real Postgres with thousands of random orders, checking the ledger rules after each one
2. **Fees, rebates, results and payouts**
3. **API, login, groups and limits**
4. **UI**, following the mockup
5. **Local Kubernetes**: image, chart, `make` commands, backup and restore
6. **Starter trader**
7. **Load test** against the targets, with results written down

v1 is done when buying, selling, payout, challenge, approval and void all work in the local cluster,
the ledger rules hold after each, and balances survive a Postgres pod restart.
