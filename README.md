# Pitch In

Pitch In teaches kids about money through chores. They earn minutes by doing chores, then spend, save, invest or risk
them, and see for themselves how compound interest, inflation and betting work. A parent confirms the chores and
decides which parts are on. It never holds or moves real money, and it runs on your own computer.

| Home | Chores |
| --- | --- |
| ![Home, with all your minutes, the Bank and the next reward](docs/screenshots/home.webp) | ![Chores, for earning and spending minutes, the family jar and badges](docs/screenshots/chores.webp) |

| Bonds | Funds |
| --- | --- |
| ![Bonds, showing what 10 minutes grow to after a month](docs/screenshots/bonds.png) | ![Three funds with small, medium and big ups and downs](docs/screenshots/funds.webp) |

**Borrowing for a reward**, with a fund as collateral and what it costs to pay back:

<img src="docs/screenshots/borrowing.webp" width="620" alt="Borrowing 19 minutes for a reward, with part of a fund locked as collateral, the interest after 2 and 4 weeks, and what happens if it is late">

There is also a cash mode, a prediction market where people trade Yes and No shares with each other. Winning shares
pay $1.00 and the house keeps a small fee on trades. That cash is not real either.

## Start

Needs Docker (or Podman's Docker mode), kind, kubectl, Helm, Node 24 or newer, and make.

    make up            # creates the cluster and starts Pitch In at http://localhost:8090

Open the page and pick a name and password. The first person to sign up is the admin, so do this
before opening it to your Wi-Fi. Then add everyone else under **Family**, as members or
admins, or send them an invite or the family code. Each market needs a resolver and a reviewer, and neither can trade in it. One
admin can be both, so a single parent is enough. Otherwise they are two different people. In cash mode, the starter trader can stand in for one trader.

## What parents see

With chores on, an admin's menu is **Home**, **Chores**, **Bank**, **Bets** and **Family**.

- **Home** lists what is waiting for an answer, then a card for each kid in name order. Kids are never ranked or compared.
- A kid's page shows where their minutes are, how the total changed, what each investment gained or lost, any loan they have, what they earned and spent each week, and every line of their ledger.
- **See what [kid] sees** opens the app as that kid sees it. It is look-only: the server refuses any change.
- **I play too**, in **Your settings**, adds a **My minutes** tab for a parent who wants to do chores, save and bet too. It is off for new parents.

Everyone who plays can pick the color of their minutes in **Your settings**.

## Playing for chores

In **Family**, turn on **Minutes instead of money**. New bets are then made in minutes, with no fees.

- Everyone starts at 0 and earns minutes by doing chores. An admin confirms each one.
- A bet needs nobody on the other side. Pick an answer and how many minutes. A right answer pays double (with three or more answers, one times the bet for each of them), and those extra minutes are new, like growth in the Bank.
- Lost minutes go in that person's **lost bucket**, which they see on **Home** and **Bets** and a parent sees on the kid's page. Winning later does not empty it. Losing only costs minutes already earned, so nobody ends up owing chores because of a bet.
- A bet someone else opens waits for a parent to approve it, because winners are paid with new minutes.
- Minutes can be spent on rewards, such as skipping a chore. The admin sets both lists in **Chores**. An admin taps **Redeemed** once a reward is given. Rewards ticked **Automatic** are redeemed right away.
- An admin can give a chore to someone in **Chores**, or tick some chores and people and press **Randomize**, which deals them out so everyone gets about the same minutes. It shows on their **Chores** page with a **Complete** button. If the admin picks **Not done**, it goes back on their list.
- **Hand out chores automatically** does that without the admin, just after midnight. Each chore goes out every day, on the days of the week you pick, or never. It goes to the people you name, to someone at random, or to everyone. One that is not done stays on their list, and they do not get a second one.
- The family jar is a shared goal, such as pizza night. An admin starts it in **Chores** and people put minutes in. Cancelling it gives everyone their minutes back.
- Doing chores on days in a row builds a streak and earns badges, and so does doing 1, 10, 25, 50 or 100 chores. A badge is kept even when the streak ends. These badges are not worth any minutes.
- Parents can also make their own badges in **Chores**, with bonus minutes if they like, and give them to a child with a message.
- Each chore counts once a day for each person. The chore list can allow more, up to 10. A chore an admin does not accept is not counted.
- **Bet limits** are only for bets. They never stop anyone from doing chores, getting rewards or using the Bank.

Markets already open finish the way they started. Cash and minutes are kept when the switch changes.

### Bets about a person

A market can be about someone, such as "Will Steve clean his room by Friday?" Only that person or an admin can open
it. They can bet Yes on themselves but never No, and they cannot decide the result. When someone opens a bet on themselves, an admin has to approve it on **Home** first, and no minutes are used until then. Every minutes market has a bet limit for each person. The admin sets the highest
limit in **Bets**, and whoever opens a market can choose a lower one.

Whoever opens a bet about a person can also turn on **Keep this private**. Then only that person, parents, and
whoever decides the result can see it, and only that person can bet on it. To everyone else it does not exist.

For a big goal, like the honor roll, a parent can **raise the bet limit** on that one bet, up to 600 minutes. It
cannot go back down, and other bets keep the usual limit.

A parent can back a bet someone makes on themselves, like a match, with **I believe in you**. The minutes come out of
the parent's own right away. If that person bets and does it, they get them on top of what they won. If not, the
parent gets them back. A parent who does not play has no minutes, so theirs are new ones. The person
they back gets a message with confetti, on whatever page they are on.

### After the lesson

In **Bets**, an admin can choose what people can bet on:

- **Everything:** any market.
- **Themselves:** bets on things people cannot control end. Anyone can still bet Yes on themselves, up to the bet limit.
- **Nothing:** no betting at all.

When bets end, waiting orders are returned and bets already made still pay out. **How betting went** then shows each person what betting cost or won them, with bets on themselves counted apart. Chores, rewards, streaks and the family jar carry on.

### The Bank

An admin can turn on the **Bank** under **Bank**. Everyone then sees on **Home** what they have in it, and whether each part is up or down. It starts off. It has up to three choices, and bonds and the funds each have their own switch:

- **Savings** grow by a set percentage each month (5% unless changed), counted for the time the minutes were there. They cannot lose anything.
- **Bonds** lock minutes for 1, 3 or 6 months at a rate fixed when they are bought (6%, 7% and 8% a month unless changed). Cashing in early gives back only what was put in.
- **Funds** each have one new price a day, at 21:00 UTC, and can lose minutes. Buying and selling wait for the next price. There are three, so people can compare risks:

| Fund | Average daily change | Most in a day | Months in 100 that end lower |
| --- | --- | --- | --- |
| Steady | 0.18% up | 2% either way | about 8 |
| Market | 0.25% up | 5% either way | about 19 |
| Wild | 0.35% up | 12% either way | about 36 |

These numbers are for made-up prices, which the app draws at random when they are due. Prices can come from two places, chosen in **Bank**:

- **Made up (offline)** is the default. Nothing goes online.
- **Real market (online)** follows SPY, a fund that tracks the S&P 500. Each day Market moves by the same percentage, Steady by half of it and Wild by three times it. It needs a free key from [Alpha Vantage](https://www.alphavantage.co/support/#api-key), whose [terms](https://www.alphavantage.co/terms_of_service/) allow personal, non-commercial use. Selling a product with this in it needs their written permission. The app looks every 4 hours and sends only the key and the name SPY. The key is kept in the database, so backups contain it. With no internet or on a holiday, prices stay where they were. When one copy holds many families, the super admin sets one key under **Settings** at `/platform`, and all families share its lookups.

Minutes in the funds are always pretend. Turning any of these off gives everyone back what theirs is worth at that moment, and turning the Bank off ends all three.

Anyone can also **ask for a raise** on the **Chores** page. They pick a chore, say what it should pay and give a reason, and an admin answers on **Home**. A yes changes what that chore pays everyone.

A parent can also **change someone's minutes** from the kid's page or **Family**: add some for a birthday, or take some away to put a mistake right. They have to say why, and the person sees the reason in their ledger.

**Rising prices** is one more switch there, to teach inflation. While it is on, every reward costs a little more each month (3% unless changed), starting a month after it is turned on. The **Bank** page then compares what minutes grow to with what a reward will cost, so people can see when saving falls behind. With **Prices vary** on, the change is different each month, around the percent you set, and about one month in ten prices dip a little. The Bank page lists what they did, so people can see that slower inflation still means higher prices. Turning rising prices off puts rewards back at the prices you set.

**Borrowing** is a switch there too, and starts off. Anyone can ask for a loan for a reward. Someone who has enough can borrow too and keep their own minutes invested, and sees the loan next to what each fund did last week:

- They put in part of the price first (20% unless changed), and see what the loan will cost before they ask.
- An admin approves each loan. Nothing is taken before that. A yes takes the down payment and hands over the reward.
- Interest (10% a week unless changed) is added each week to what is still owed. Like a real loan, it goes on until the loan is paid. A switch, off at first, stops it at half of what was borrowed.
- Half of every chore pays the loan back, and people can pay early.
- It has a due date (4 weeks unless changed). After it, a late fee (5 minutes unless changed, 0 for none) is added once. While a loan is overdue, all chore minutes go to it, and that person cannot get rewards or bet. Once a late loan is over, they wait before they can borrow again (2 weeks unless changed, 0 for no wait).
- Collateral is an advanced switch, off at first. Instead of a down payment, someone can promise any mix of savings and whole bonds (1.05 × the loan unless changed, to help with the late fee) and fund shares (1.5 × unless changed, because prices fall). An admin can set both from 1 to 3. What is promised stays locked and keeps growing. A promised bond that ends first moves what the loan needs into savings, still locked. If the loan is late, what they promised pays as much as it can, bonds last, and the rest is still owed.
- An admin can take minutes off a loan, or forgive all of it. One loan at a time, up to 60 minutes unless changed. Borrowed minutes never reach the wallet, so nobody can bet or save them.

## Many families in one copy

This is off by default, and the home version does not need it. Turned on with `FAMILIES=many make up`, one copy holds many families. Each has its own tables. Parents sign up and log in with an email address, and kids only ever have a name. People type their family's ID once, when they join, or never if they open the family's link, like `/?family=smith-home`. Parents can copy it from **Family**. The super admin manages them at `/platform`, which shows each family's name, email, sign-up date and license, and the parents' names and email addresses. It never shows kids, how many people a family has, or what is inside. A new family gets a 60-day trial. Parents see a notice in its last 7 days, and after it the family is paused with its data kept. The notice shows the contact address set under **Settings** at `/platform`. A new family's ID is made from the parent's last name, like `smith`, or `smith-family` if that is taken. To make a super admin, or to reset their password, run the last command below and use the code on that page within an hour. Commands for the server:

```sh
node src/families.ts add smith-home   # prints a setup code for the family's first admin
node src/families.ts list
node src/families.ts code smith-home  # a new setup code, if the first was lost
node src/platform.ts admin alex       # prints a code for a super admin named alex
```

The setting stays on for later `make up` runs. With only one family, `FAMILIES= make up` turns it off again. Data that was used at home becomes the first family, named `home`. Once there are more families, the app refuses to start without `FAMILIES=many`, so none is hidden by mistake. The design and what comes next are in [docs/FAMILIES.md](docs/FAMILIES.md).

## Forgotten passwords

- **Kids:** a parent opens **Family** and taps **New password** next to the kid's name.
- **Parents, with many families in one copy:** they tap **Forgot your password?** and get a link at their own email address, which is in **Your settings**. A parent who has not added one gets it at the family's address. For this, copy `mail.env.example` to `mail.env`, fill in what your email provider gives you, and run `make up`. Then send yourself a test from `/platform`, **Settings**. `mail.env` holds a password and stays out of git.
- **Anyone, from the server:** this prints a link. Leave the family out at home.

```sh
kubectl --context kind-pitchin -n pitchin exec deploy/worker -c worker -- node src/reset.ts Alex smith-home
```

Every link works once, for an hour, and logs that person out everywhere else.

## Letting the family sign up

In **Family**, turn on the family code and share it. Anyone who can open the page and has the code can sign up with
their own name and password. They join as members with nothing in their wallet. **New code** stops the old one
working, and turning it off stops sign-up. Neither affects people who already joined. For one person, or to give
someone starting cash, create an invite instead.

## Opening it on phones

    make wifi-on     # phones on the same Wi-Fi can open Pitch In
    make wifi-off    # back to this Mac only

`make wifi-on` prints the address to type into the phone. Run it again if that address stops working, because your
router can give this Mac a new one. The Mac has to be awake. Only the web page is shared, never the database. Anyone
on the Wi-Fi can reach the login page, and the connection is not encrypted, so use a password you use nowhere else,
and turn it off on Wi-Fi you share with strangers.

## A tablet for everyone

A shared tablet can show everyone's faces, and each person taps their own. On the tablet, a parent logs in, opens
**Family** and chooses **Use this device as a family tablet**. That logs them out and leaves the faces.

- **Kids** type their password the first time, and then pick a 4-number PIN. A parent can choose or change it with
  **Tablet PIN** next to their name. A parent can also choose **Just tap** for a young child, and then anyone holding the tablet can be them.
- **Parents** always need their password.
- It goes back to the faces with **Done**, or after 2 minutes without a touch. The server ends it after 3.
- A PIN works only on a family tablet. After 5 wrong tries it rests for 5 minutes, then longer each time.
- Kids cannot change their password or settings there.
- **More than one?** Do the same on each. A PIN works on all of the family's tablets.
- **Lost it?** Remove the tablet under **Family**, and it is logged out at once.

## Two ways to run it

Both run the same code, and a backup from one can be restored into the other.

| | Simple | Kubernetes |
|---|---|---|
| Good for | One family, a Raspberry Pi | Many users, updates without a pause |
| Needs | Docker with Compose | Docker, kind, kubectl and Helm |
| Start | `make simple-up` | `make up` |
| Back up | `make simple-backup` | `make backup` |
| Restore | `make simple-restore FILE=...` | `make restore FILE=...` |

The simple version runs one copy of the app, so updates cause a short pause. `make simple-up WIFI=yes` lets other
devices on your network open it, and `WIFI=no` closes it again. Its passwords are in `simple.env`, so keep that file.
Both use port 8090. To run both on one computer, start the simple one the first time with `WEB_PORT=8092 make simple-up`.

To make a Raspberry Pi that sets itself up on a family's Wi-Fi and updates itself, see [docs/DEVICE.md](docs/DEVICE.md).

To let other families in over the internet, see [docs/HOSTING.md](docs/HOSTING.md): one server such as a DigitalOcean Droplet to start, and AWS later.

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
| `make deploy` | Send the code to your server on the internet and update it |
| `make release`, `make device PI=...` | Build a version for devices, and set up a Raspberry Pi with it |
| `make test-device` | Test device updates and the Wi-Fi page, on this computer |
| `make test-server` | Test the setup for a server on the internet, on this computer |
| `make e2e`, `make load`, `make test-backup` | Test a temporary copy in the cluster, never your data |

Backups hold everyone's names, balances and password hashes. Keep them private.

## Architecture

```mermaid
flowchart TB
  browser["Browser<br/>React web app"]
  subgraph cluster["Kubernetes (kind) or Docker Compose"]
    app["App: web pages and API<br/>Node and Fastify, 2 copies"]
    worker["Worker: timed jobs<br/>Node, 1 copy"]
    db[("Postgres 17<br/>ledger and everything else")]
  end
  market["Alpha Vantage<br/>real market prices"]
  browser -->|"pages and API"| app
  app -.->|"live updates"| browser
  app <-->|"SQL and change notices"| db
  worker <-->|"SQL and change notices"| db
  worker -.->|"only if an admin turns it on"| market
```

- **App** serves the web pages and the API. It keeps nothing itself, so Kubernetes runs two copies and can update them one at a time without a pause. The simple version runs one.
- **Worker** does what happens on a schedule: closing and paying out bets, monthly growth, daily fund prices, rising prices and the hourly ledger check.
- **Postgres** holds everything, and only the app and worker can reach it. New files in `migrations/` are applied before the app starts.
- **Live updates:** when something changes, the app or worker tells Postgres, Postgres tells every copy of the app, and open pages refresh themselves.

**The ledger.** Every minute and every dollar sits in an account, and moves only by a transfer whose entries add up to zero. Balances change through those entries and nowhere else, and the database itself refuses a transfer that does not balance. The worker checks the whole ledger every hour.

**One bet, start to finish.** An order locks its market, is matched with waiting orders, and moves minutes in the same database transaction, so it happens completely or not at all. When the bet ends, the resolver posts a result, there is time to challenge it, and then the worker pays the winners.

**Many families.** Each family has its own set of tables and its own database role, so one family's requests cannot read another's. The super admin's page reads a separate list of families. See [docs/FAMILIES.md](docs/FAMILIES.md).

## Where things are

| Path | Holds |
| --- | --- |
| `migrations/` | Database tables and the rules the database enforces itself |
| `src/ledger.ts` | The only code that writes cash, and the ledger check |
| `src/matching.ts` | Placing, matching and cancelling orders |
| `src/questions.ts` | Creating, closing, settling and voiding markets |
| `src/chores.ts` | Playing for chores: who owes what, and confirming it |
| `src/daily.ts` | Handing out chores every day or on chosen days without a parent |
| `src/bank.ts`, `src/bonds.ts`, `src/fund.ts` | The Bank: savings, bonds and the three funds |
| `src/loans.ts` | Borrowing for a reward, interest and paying it back |
| `src/raises.ts` | Asking for a chore to pay more |
| `src/prices.ts` | Rising reward prices |
| `src/real-market.ts` | Looking up the real market, only when an admin chose that |
| `src/bets.ts` | Bets that need no other side, and the lost bucket |
| `src/starter.ts` | The optional automatic trader |
| `src/family-badges.ts` | Badges parents make and give |
| `src/tablets.ts` | The tablet a family shares, and PINs |
| `src/reset.ts`, `src/mail.ts` | Choosing a new password, and sending email |
| `src/platform.ts` | The super admin's side, when one copy holds many families |
| `src/families.ts` | The list of families, when one copy holds many |
| `src/worker.ts` | Closing times, payouts and the hourly ledger check |
| `src/server.ts` | Starts the web server |
| `src/routes/` | The API, one file per topic: signing in, reading, trading, chores, the Bank and House |
| `src/config.ts` | Limits and fee rates |
| `chart/`, `kind.yaml` | Kubernetes setup |
| `compose.yaml`, `scripts/simple.sh` | The simple version |
| `deploy/server/` | One server on the internet: HTTPS and daily backups |
| `deploy/aws/` | AWS: ECS, RDS, S3 and CloudFront |
| `web/src/` | The web app, one file per page. `main.tsx` picks the page and `parts.tsx` holds shared pieces |

Run `make format` after editing to keep the layout consistent.

Change a limit by adding it to `env` in `chart/values.yaml`, then run `make up`.
See [docs/PLAN.md](docs/PLAN.md) for the design and what is not built yet.
