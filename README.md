# BetLocal

A play-money prediction market that runs in a local Kubernetes cluster. People trade Yes and No
shares with each other, winning shares pay $1.00, and the house keeps a small fee on trades.

## Start

Needs Docker (or Podman's Docker mode), kind, kubectl, Helm, Node 24 or newer, and make.

    make up            # creates the cluster and starts BetLocal at http://localhost:8090
    make admin-code    # prints the invite code for the first admin

Open the page, choose "I have an invite code", and create your admin account. Then use **House** to
invite people. Each market needs a resolver and a reviewer, and neither can trade in it, so two
people trading with each other means four accounts. The starter trader can stand in for one trader.

## Playing for chores

In **House**, turn on **Chores instead of money**. New markets are then bet in minutes, with no fees.

- Everyone starts at 0 and earns minutes by doing chores. An admin confirms each one.
- A winning share pays 1 minute. Losing costs minutes already earned, so nobody ends up owing chores.
- Minutes can be spent on rewards, such as skipping a chore. The admin sets both lists in **House**.
- A starter trader's minutes come from the house, not from chores.

Markets already open finish the way they started. Cash and minutes are kept when the switch changes.

## Everyday commands

| Command | What it does |
| --- | --- |
| `make up` | Start, or update after changing the code |
| `make down` | Stop, keeping the data |
| `make status`, `make logs` | See what is running |
| `make backup` | Save the database to `backups/` |
| `make restore FILE=backups/x.dump` | Replace the data with a backup (backs up first) |
| `make destroy` | Delete the cluster and its data (backs up first) |
| `make test` | Type check, and ledger and trading tests on a throwaway database |
| `make e2e`, `make load`, `make test-backup` | Test a temporary copy in the cluster, never your data |

Backups hold everyone's names, balances and password hashes. Keep them private.

## Where things are

| Path | Holds |
| --- | --- |
| `migrations/` | Database tables and the rules the database enforces itself |
| `src/ledger.ts` | The only code that writes cash, and the ledger check |
| `src/matching.ts` | Placing, matching and cancelling orders |
| `src/questions.ts` | Creating, closing, settling and voiding markets |
| `src/chores.ts` | Playing for chores: who owes what, and confirming it |
| `src/starter.ts` | The optional automatic trader |
| `src/worker.ts` | Closing times, payouts and the hourly ledger check |
| `src/server.ts` | The API and web server |
| `src/config.ts` | Limits and fee rates |
| `web/` | The web app |
| `chart/`, `kind.yaml` | Kubernetes setup |

Change a limit by adding it to `env` in `chart/values.yaml`, then run `make up`.
See [docs/PLAN.md](docs/PLAN.md) for the design and what is not built yet.
