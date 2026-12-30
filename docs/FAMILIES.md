# Plan: many families and a super admin

Status: steps 1 and 2 are built and are off unless the app is started with `FAMILIES=many`. Step 3 is not built.

## Goal

One copy of Pitch In can hold many families. Each family sees only its own people, chores, minutes, Bank and settings. One super admin sees the list of families and their subscriptions, but not what the kids do.

The home version for one family keeps working as it does today.

## How families are kept apart

**Each family gets its own full set of tables** (a Postgres schema), and its own database role that can open only those tables.

| Option | Why or why not |
|---|---|
| **Own tables for each family (chosen)** | Existing queries stay as they are. A forgotten filter cannot show another family's data. One family can be backed up or deleted alone. |
| One set of tables with a family column | Handles very large numbers better, but nearly every query changes and each one is a chance to leak. |
| A whole copy of the app for each family | Strongest separation, but needs about 175 MB of memory for each family. |

Tried on a throwaway database with 200 families, using the current migrations:

- Adding a family took 44 ms and about 1.6 MB.
- Two families could have the same names and the same ids.
- Reading or changing another family's tables was refused: "permission denied".
- With no family chosen, queries failed instead of guessing.
- Deleting one family left the others in place.

Limits of that test: it did not go past 200 families. The role protects against mistakes in our code, not against someone who can run any SQL they like, so queries must stay parameterized as they are now.

## Step 1: Separate the families

1. **Family list.** A new `platform` schema holds each family's sign-in name, its schema, its sign-up date and its subscription status.
2. **Database access.** All of it already goes through `src/db.ts`. Each request and each worker job runs inside one family. If none is set, the query fails.
3. **Signing in.** Parents log in with their email address, which belongs to one parent among all families, or with their name. Kids' names are unique only within a family. The device remembers its family, and on a new device the family is worked out from the name when only one family has it. Otherwise the page asks for the family name, such as `smith-home`. A failed sign-in gives the same answer either way. The session belongs to that family only.
4. **Live updates.** Ids will repeat between families, so each update is sent only to that family's open pages.
5. **Worker.** Growth, bonds, funds, prices and bets run for each family. A problem in one family is logged and does not stop the others. Five families are looked after at a time. One where nothing happens is checked less often, down to every 10 seconds, and every second again as soon as someone there does something.
6. **Migrations.** They run for each family in turn. If one fails, the new version does not start and the old one keeps running. Families already updated stay updated, so each migration must still work with the version before it.
7. **First admin.** Adding a family gives a setup code. Only someone with that code can sign up as its first admin.
8. **Backups.** The full backup covers every family. Saving one family alone is not built yet; a deleted family is kept for 30 days instead (step 2).

**Done when:**

- A test signs in as one family and calls every API route with another family's ids, and gets nothing back.
- Every existing test and the full run-through pass in both home and many-family mode.
- A load test with 200 families passes.

## Step 2: Super admin page

- It is at `/platform`, with its own sign-in. It is not a family account, and no family admin can become one from inside the app.
- The first super admin is made with a command on the server, never by whoever signs up first.
- For each family it shows the family name, email, sign-up date, when a trial ends, and license: trial, active, overdue, paused or canceled.
- It can change a status by hand, pause a family, and delete a family after its name is typed. A deleted family can be brought back for 30 days, then it is erased for good. This takes the place of a separate backup of that family.
- A new family's trial lasts 60 days, and the last day can be changed. After it the family is paused like any other: its data is kept, and changing the date or the status brings it back. Parents see a notice in the last week, with the contact address set under **Settings**. Kids are only told to ask a parent. Without a date a trial does not end.
- A Users page lists the parents in each family, and can sign one out on every device. It says nothing about kids, not even how many there are.
- It does not show kids' names, or anyone's chores, balances or bets.
- A log records every change a super admin makes.
- A parent can sign up a new family and gives an email address, for logging in, billing and getting back in. Other parents give their own when they join. Kids are never asked for one.
- A paused family keeps all its data. Parents see why, and kids see "Ask a parent".

- Parents can start a family themselves only while sign-ups are switched on there. The switch starts off.
- Someone signed in to a family gets "not found" at `/platform`, even the owner. Log out of the family first, or use a private window.
- Tries at signing in are counted by address. Behind a proxy, the app has to be given the visitor's real address, or everyone shares one count.

**Done when:** family accounts get "not found" at `/platform` and its API, and the page works on a phone.

## Step 3: Payments (later)

Connect a payment provider so statuses update themselves. You open that account and enter its keys. Card details never touch this app.

## Your own copy

Your family's tables stay exactly where they are and become family number one, so nothing is moved. It stays in home mode, with no `/platform` page, until many-family mode is turned on. I would show it on the test copy first, and ask before turning it on in yours.

## Before strangers can sign up

These are outside steps 1 and 2:

- Legal advice on children's privacy. In the US, COPPA covers kids under 13 and can require a parent's consent.
- Advice on how betting features aimed at kids are treated by law and by payment providers, even with no real money. Betting could be off for new families.
- Public hosting with HTTPS, and backups kept somewhere else.
- Two-step sign-in for the super admin.
- An outside security review.
