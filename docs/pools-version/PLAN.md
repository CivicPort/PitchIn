# BetLocal plan

BetLocal runs betting pools. It holds everyone's stakes in escrow, then splits the pot among
the people who backed the right outcome.

**Status:** proposal, version 2 (group pools, bigger stakes, many users). No application code exists yet.
**Clickable mockup:** [mockup.html](mockup.html)

## Scope of v1

- Pools with 2 to 8 outcomes and any number of bettors
- Head-to-head bets, which are pools with one seat on each side
- Groups with their own members, roles and limits
- Play-money balances, added by a group admin
- Limits and second-person checks for large amounts
- No odds feeds, house betting, fees or real payments

**Real money is out of scope.** Pooling many people's stakes and paying winners can require
gambling and money-transmission licences, identity and age checks, and an approved payment
provider. More users and larger amounts make this more important. Get legal advice before
connecting any payment method.

### Size to design for

These are targets to test against, not measured results.

| Measure | Target |
| --- | ---: |
| Registered users | 1,000 |
| Online at once | 200 |
| Stakes in one pool | 5,000 |
| Stakes accepted per second, at peak | 100 |
| Time to accept a stake (95th percentile) | under 300 ms |
| Time to pay out a 5,000-stake pool | under 10 s |

## Roles

| Role | Can do | Cannot do |
| --- | --- | --- |
| Member | Create pools, stake, challenge a result | |
| Resolver | Close a pool and post its result | Bet in that pool |
| Reviewer | Approve large payouts, decide challenges | Bet in that pool, or be its resolver |
| Group admin | Manage members, limits and play money | Change a ledger entry or a posted result |

Each pool names its resolver and reviewer before anyone can stake.

## How a pool pays out

Winners split the whole pot in proportion to their stakes.

Example: the pot is $1,000.00. $400.00 is on Yes and $600.00 is on No. Yes wins.
Someone who staked $100.00 on Yes holds a quarter of the winning side, so they receive $250.00.

- `payout = pot x stake / total staked on the winning outcome`, rounded down to a cent
- Leftover cents go one each to the stakes with the largest remainders; ties go to the earliest stake
- If nobody backed the winning outcome, everyone is refunded
- If only one outcome has stakes when betting closes, everyone is refunded
- The return shown before closing is an estimate, because later stakes change it
- A stake cannot be withdrawn, but anyone can add more until betting closes

## Pool lifecycle

```text
OPEN ──closing time──> CLOSED ──resolver posts result──> RESULT POSTED
  |                       |                                |        |
  |                       |                       challenged      24h, no challenge
  |                       |                                |        |
  |                       |                                v        ├─ pot under $5,000 ──> PAID
  |                       |                         CHALLENGED      |
  |                       |                                |        └─ $5,000 or more ──> NEEDS APPROVAL
  |                       |                     reviewer decides              |
  |                       |                                |          reviewer approves ──> PAID
  |                       |                                └──> PAID or REFUNDED
  |                       └── no result after 7 days ──> CHALLENGED
  └── creator cancels ──> REFUNDED
```

- Outcomes, closing time, resolver and reviewer cannot change after the first stake.
- The server's clock decides whether a stake arrived in time.
- Any bettor in the pool can challenge, with a reason.
- A reviewer who does not approve a large payout sends it to CHALLENGED.
- **Changed from version 1:** silence can now lead to a payout. One quiet person must not be able to
  block a pool of hundreds, so small pots pay automatically after the 24-hour challenge window.
  Head-to-head bets pay sooner if both people confirm.

## Bigger stakes

Defaults below can be changed by a group admin. A change applies to new pools only.

| Control | Default |
| --- | ---: |
| Smallest stake | $1.00 |
| Most one person can stake in a pool | $2,500.00 |
| Most one person can stake in a day | $5,000.00 |
| Extra confirmation step | stakes of $500.00 or more |
| Reviewer must approve the payout | pots of $5,000.00 or more |
| Largest pot | $250,000.00 |

- Members can set lower personal limits. Lowering applies at once; raising takes 24 hours.
- Members can pause their own betting for a chosen period.
- Adding $5,000.00 or more in play money needs a second admin.
- Resolvers, reviewers and admins must use an authenticator app when logging in.

## Architecture

```text
Browser ──> Ingress ──> app (2 to 6 pods) ──> PgBouncer ──> Postgres
                        API + web UI                          ^
                        worker (2 pods) ----------------------+
                        closing, payouts, reminders
```

| Part | Choice | Why |
| --- | --- | --- |
| Shape | One codebase, run as `app` and `worker` | Money stays in one database transaction, while web traffic and payouts scale separately |
| API | TypeScript, Fastify | One language throughout |
| UI | React, Vite | Static files served by the API |
| Database | PostgreSQL | Transactions, row locks and constraints protect balances |
| Jobs | A jobs table in Postgres | A job is saved in the same transaction as the change that caused it; no separate queue |
| Updates | Poll every 5 seconds, with pool totals cached for 1 second | Handles the target load without a message broker |
| Packaging | Helm, with `local` and `cluster` settings | The same chart runs on the Mac and on a larger cluster |

Modules: `auth`, `groups`, `ledger`, `pools`, `jobs`. Only `ledger` may write money rows.

## Escrow and the ledger

Every movement is a transfer whose entries add up to zero. Entries are never edited or deleted.

1. Amounts are whole cents. Payout maths uses big integers, so large pots cannot overflow.
2. A wallet cannot go below zero.
3. A finished pool has exactly zero in escrow.
4. A pool pays out once, enforced by a unique constraint.
5. Each money request carries an idempotency key, so repeating it has no extra effect.

**Keeping a busy pool fast**

- Placing a stake takes a shared lock on the pool, so stakes from different people do not queue behind each other.
- It takes an exclusive lock only on the bettor's own wallet.
- Closing and paying out take an exclusive lock on the pool, so no stake can slip in.
- There is no running escrow balance to fight over. The total is added up from the stakes.
- A payout is one transaction: everyone is paid or nobody is. Wallets are locked in a fixed order to avoid deadlocks.

A nightly job adds up the whole ledger and raises an alert if it is not zero.

## Data model

| Table | Holds |
| --- | --- |
| `users`, `sessions` | Accounts, logins, authenticator setup |
| `groups`, `memberships`, `invites` | Who belongs where, and their role |
| `group_limits`, `user_limits` | Group and personal limits, with history |
| `pools`, `outcomes` | Terms, closing time, resolver, reviewer, state |
| `stakes` | Pool, outcome, person, amount, time |
| `results`, `challenges`, `approvals` | Who decided what, when and why |
| `accounts`, `transfers`, `entries` | The ledger |
| `jobs` | Work for the worker |
| `audit_events` | Every state, role and limit change |

## API

| Request | Purpose |
| --- | --- |
| `GET /api/groups/:id/pools` | Search and filter, one page at a time |
| `POST /api/groups/:id/pools` | Create a pool |
| `GET /api/pools/:id` | Terms, totals and history |
| `POST /api/pools/:id/stakes` | Put money on an outcome |
| `POST /api/pools/:id/close`, `/cancel` | Close early, or cancel and refund |
| `POST /api/pools/:id/result`, `/challenge` | Post or challenge a result |
| `POST /api/pools/:id/approve`, `/rule` | Reviewer's decision |
| `GET /api/wallet` | Balances and movements, one page at a time |
| `PUT /api/me/limits` | Personal limits and pauses |
| `POST /api/groups/:id/invites`, `/credits` | Invite people, add play money |

Login, staking and invites are rate limited.

## UI

| Screen | What it does |
| --- | --- |
| Pools | Search and filter; pools needing your action come first |
| Pool | Shows the pot, how it is split, your stake, the estimated return and the history |
| Place a stake | Pick an outcome and amount; large stakes get a second step that repeats the amount |
| New pool | Sets outcomes, closing time, resolver and reviewer |
| Payout | Shows the winning outcome and how your payout was worked out |
| Wallet | Available, in escrow, and every movement |
| Review queue | Results waiting for approval, and challenges |
| Group admin | Members, roles, limits, play money and ledger health |

Look and feel: bright, rounded and friendly, like a party game rather than a casino or a bank.

- The pot is a jar of coins. Coin colours show how the pot is split between outcomes.
- Coins drop in when you stake, and confetti falls once when you win. Both respect the reduced-motion setting.
- Fun never hides the facts: amounts are large and plain, and losses are stated clearly.
- No countdown pressure, "almost won" messages or nudges to bet again after a loss.

Design rules:

- Always show available money and escrowed money separately.
- Buttons name the money effect: "Put $25.00 on Yes", not "Submit".
- Label every return as an estimate until betting closes.
- Show only the actions the current person can take.
- State is written in words, never shown by colour alone.
- Works at phone width.

## Kubernetes

| Resource | Local (kind on the Mac) | Larger cluster |
| --- | --- | --- |
| `app` | 2 pods | 2 to 6 pods, scaled on CPU |
| `worker` | 1 pod | 2 pods |
| Postgres | 1 pod with a volume | 3 instances run by CloudNativePG, or a managed database |
| PgBouncer | 1 pod | 2 pods |
| Address | `localhost:8080` | A real domain with HTTPS |
| Backups | `make backup` | Continuous backup to separate storage, with restore tests |

**One Mac is fine for building, testing and small groups.** It is not a safe home for many users:
if it sleeps, restarts or fails, everyone is locked out, and extra pods do not help. Move to the
larger setup before inviting a wide group.

`make up` builds and installs everything. `make down` removes the application but keeps its data.
Deleting the kind cluster deletes the data, so that script takes a backup first.

## Build order

1. **Ledger and pool rules**, tested against real Postgres: rounding, refunds, late stakes, simultaneous stakes, repeated payouts
2. **API, login, groups and roles**
3. **Limits, approvals and challenges**
4. **UI**, following the mockup
5. **Local Kubernetes**: image, chart, `make` commands, backup and restore
6. **Load test** against the targets above, then fix what falls short
7. **Larger-cluster settings**, once a host is chosen

v1 is done when payout, refund, challenge and approval all work in the local cluster, the ledger
adds up to zero after each, balances survive a Postgres pod restart, and the load test has been run
and its results written down.

## Later

Fixed-odds bets, notifications, live updates and seasonal leaderboards.
