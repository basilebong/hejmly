# app-expenses

Shared expenses for a household of exactly two people: a **50/50** list and a
**by-salary** list where each month's split follows that month's salaries,
**settled month by month**. Exports FOUR subpaths:

- `./shared` — isomorphic: branded `Day` / `Month` / `ExpenseId` /
  `Fingerprint`, money parsing and formatting, `dayInZone`, the ledger
  (`computeLedger`, `deriveLedger`, `withMonthStatus`, `summarizeMonth`,
  `monthSettleability`, `monthUnsettleability`, `monthLock`, `ledgerLocks`),
  the CSV reader and column mapper, fingerprints, import selection, form
  drafts, Valibot input schemas and the response schemas.
- `./server` — Drizzle `expenses_items` / `expenses_salaries` /
  `expenses_settlements` / `expenses_household`, a service returning
  `Result<T, ExpensesError>`, Hono routes at `/api/expenses`,
  `createSettlementPurger` (embedded Bunqueue, every 15 minutes and once at
  startup) and `createExpensesAnnouncer` (push notifications).
- `./tools` — MCP `expenses__*` tools.
- `./ui` — presentational React components.

## Local rules

- **Pair access.** Every service call first resolves the pair: exactly two
  `HEJMLY_ALLOWED_EMAILS` members that have user rows, ordered by id.
  Anything else is `not_a_pair` (409), and a viewer outside the pair is
  `not_a_partner` (403). The check runs inside the same transaction as the
  read or write. Don't add a code path that skips `access()`.
- **Pinned household.** The first write stores the pair and the currency in
  `expenses_household` (one row, `slot = 1`). From then on `access()` compares
  them on every read and write: a different pair is `household_changed` (409)
  and a different `HEJMLY_CURRENCY` is `currency_changed` (409). This keeps a
  new allowlist member from inheriting the old pair's salaries and history.
  There is no in-app way to re-pin; it is a deliberate manual DB change.
- **Integrity lives in SQLite too.** CHECKs: `amount > 0`, known `split`,
  `month = substr(date, 1, 7)`, `origin = 'import'` ⇔ `fingerprint` set,
  salary `amount ≥ 0`; a settlement's `month` is `YYYY-MM`, its amount is `0`
  with no direction or `> 0` from one partner to the other, `total ≥ 0`,
  `purge_at > settled_at` and `purged_at ≥ settled_at`. The payer, salary and
  settlement direction FKs are `ON DELETE RESTRICT`: deleting a person must
  never silently rewrite the money history. `created_by_user_id` and
  `settled_by_user_id` are `SET NULL`; the former shows up as "Former member".
- **Money is integer minor units** (`MAX_AMOUNT` caps it) in the single
  `HEJMLY_CURRENCY`. `parseMoneyInput` never rounds; a third decimal is an
  error.
- **Ledger rounding.** For a by-salary expense the non-payer's share is
  `floor(amount × theirSalary / total)` in BigInt, so the payer absorbs the
  sub-cent. A by-salary expense in a month missing either salary is
  **waiting**: it is not in the balance until both salaries exist. The balance
  is `Σ owed shares` over **open** months only. `summarizeMonth` and
  `deriveLedger` (which `computeLedger` ends in) are the only implementation;
  the web's optimistic updates call them (settling and undoing go through
  `withMonthStatus`), never a copy.
- **Settling is per month.** `expenses_settlements` has one row per settled
  month holding its balance (`from`/`to`/`amount`) and `total` at settling
  time. A month is settleable only if it has ended (`month <` the current
  month in `HEJMLY_TIMEZONE`, via `dayInZone` and the injected `now`), has
  expenses and nothing waiting; `monthSettleability` decides it for both the
  server's errors and the UI's disabled states. Settle requests carry the
  balance the person saw; settle-all also carries the months they saw
  (`SettleAllInput`). Unless the balance (and, for settle-all, the set of
  months, `sameSettleable`) still matches, it is `settlement_stale` (409). The
  MCP settle tools require the same `expected` (and `months`); there is no
  "settle whatever is there" call.
- **The server's month decides.** The overview and month responses carry the
  server's `currentMonth` (in `HEJMLY_TIMEZONE`). The web uses it for every
  settleability check, optimistic ledger update and year-aware month name.
  The device clock still drives three things: the default date of a new
  expense, whether the month screen shows the undo button
  (`monthUnsettleability` with the device's now) and the deletion date the
  settle drawers show before settling (device now + 7 days). For the last two
  the server is the authority: it decides with its own `now` and stores
  `purge_at`, so a skewed device clock only yields a refusal toast or a
  preview date off by the skew.
- **Settled months are locked.** Every write that touches a settled or
  archived month (create, update from or to it, remove, import, salary) is
  `month_locked` (409); `lockedAmong` in the service is the one check.
  `unsettleMonth` reopens a month only while `now < purge_at`. The web also
  refuses these writes up front from the cached statuses: the expense form
  rejects a date in a locked month, and import rows dated in one are shown
  but can't be picked (`buildCandidates` marks them `locked`, and they win
  over `duplicate`: after a purge the fingerprints are gone).
- **Settled details are purged.** `SETTLEMENT_RETENTION_MS` (7 days) after
  settling, `purgeDue` deletes the month's `expenses_items` and
  `expenses_salaries` and sets `purged_at`. It also deletes abandoned
  salaries: a salary row whose month has no expenses, is on or before the
  latest archived month, and whose `updated_at` is at least
  `SETTLEMENT_RETENTION_MS` old. Such a month is still open (expenses can be
  added and it can then be settled); a salary nobody touched for a week, in an
  expense-less month the household has already settled past, is treated as
  abandoned. A recently set one stays until it is a week old. What stays is a
  tombstone: month, `settled_at`, `purged_at`, `total` and the settlement.
  The tombstone's direction columns keep both partners' `user` rows alive
  (`ON DELETE RESTRICT`); that is by design, not a leak to fix. `purgeDue` is idempotent and not viewer-scoped.
  After a purge the purger runs a cleanup: `pruneExpired` (`apps/server`
  prunes idempotency rows older than 24 h; they hold JSON response bodies)
  and then `checkpoint` (`checkpointWal`, a WAL truncate with a zero busy
  timeout that reports `busy` when a reader holds the WAL). The prune runs on
  every cleanup whatever the checkpoint does. The cleanup runs once at
  startup and on every later tick until the checkpoint reports done; a busy
  checkpoint is logged once per pending cleanup, and its completion once. Under
  Litestream the checkpoint is usually busy: Litestream holds a read lock
  almost all the time and runs its own checkpoints, so the WAL is usually
  folded by Litestream, and the app's truncate is best effort. Core turns on
  `secure_delete`, so freed pages are overwritten. Logs name months only.
- **Backups outlive the purge.** Litestream (`litestream.yml`,
  `retention: 720h`) keeps snapshots and WAL for 30 days, so purged details
  stay in backups up to 30 more days. Every place that tells people about
  the deletion (the settle drawers, the settled and archived views,
  `SETTLE_WARNING` in the MCP tools, the README) says both: "deleted from the
  app 7 days after settling; backups keep them up to 30 more days".
- **CSV never reaches the server.** The browser decodes, parses, maps and
  fingerprints the file (`decodeCsv` → `parseCsv` → `applyMapping` →
  `fingerprintDebits`). For the duplicate check it downloads the payer's
  known fingerprints (`GET /imports/fingerprints`) and compares them on the
  device. Only the rows the user ticks are sent (`POST /imports`, max
  `MAX_IMPORT_ROWS`). A fingerprint is a SHA-256 over
  `v1`, date, amount, the cleaned and lowercased description and the
  per-file occurrence of that triple, joined with U+001F. `(paid_by_user_id, fingerprint)` is
  unique, and re-imports skip duplicates with `onConflictDoNothing`. If you
  change the fingerprint input, bump the `v1` prefix.
- **Imported text is hostile.** `cleanText` strips control, format and bidi
  characters and caps the length. The UI renders text as text and never
  injects HTML. There is no CSV export, so there is no formula-injection
  surface. If you add one, neutralise `= + - @ \t \r` first (OWASP CSV
  Injection).
- **Imported payer is fixed.** An imported expense keeps the payer of the
  statement it came from; `updateExpense` refuses to change it.
- **Body limits.** 16 KiB for writes; 1 MiB for `POST /imports`. Over the
  limit is a 413 `{ kind: "too_large" }`.
- **Audit.** Every web mutation is audited as `expenses.<action>` via `"web"`.
  Every MCP call is audited as well.
- **No offline copy.** Expense queries carry `meta: { persist: false }`, so
  they never enter the persisted query cache. Mutations refuse offline and
  show a toast instead of queuing. The service worker's background-sync route
  excludes `/api/expenses/`, and every response carries
  `Cache-Control: no-store`. Don't "fix" this to match the other apps: the
  stored copy would be salaries and bank lines on a shared device.
- **MCP surface.** There is no import tool. Salaries go out only as
  percentages (`redactWeights`). `expenses__set_my_salary` writes only the
  caller's own salary. `expenses__settle_month` / `expenses__settle_all` are
  destructive: their descriptions say settling locks the month, deletes its
  details from the app 7 days later (backups keep them up to 30 more days)
  and needs the user's confirmation. Descriptions in
  tool output are JSON-quoted, and the model is told they are untrusted bank
  text. Amounts come in as decimal strings through `parseMoneyInput` and are
  re-validated with the HTTP schemas.
- **Notifications.** `createExpensesAnnouncer` (`src/server/announcer.ts`)
  tells the other partner (`{ except: actor }`) about activity; both topics
  are on by default. New expenses (`expenses_added`) are batched like
  grocery's announcer: one push per person per minute window, sent a few
  seconds after it closes, counting that person's expenses from the window
  that still exist (`addedBetween`), one tag per window, never sent twice.
  Settle month, settle all and undo (`expenses_settled`) are sent at once.
  Settling or undoing one month uses the tag `expenses-settle-<month>`, so a
  later message about that month replaces the earlier one; settle-all sends
  one push with one combined tag for all its months
  (`expenses-settle-<first>-<last>`), which does not replace the per-month
  ones. The settle push names the day the details are deleted, in
  `HEJMLY_TIMEZONE`. `POST /items`, `POST /imports` (only when it created
  rows) and the settle/unsettle routes AND the matching MCP tools call the
  announcer after the write. Settle and undo announcements run in the
  background (`inBackground`): the response never waits for the push, and a
  failed announcement is logged and never fails the write. **Privacy:** a notification names only the actor
  and month names (`src/server/announce.ts`), never an amount, description
  or salary: it shows on lock screens. The announcer and the purger share
  `apps/server`'s `jobsDataPath` (one Bunqueue `dataPath` per process).
- **Transactions.** Writes use `{ behavior: "immediate" }` and reads use
  `"deferred"`. bun:sqlite transactions are synchronous in Drizzle, so the
  callback must not `await`.
- **Migrations.** Generate them with `bun run db:generate`; never hand-write
  them. Migration 0017 drops `expenses_transfers`; `scripts/migrate.ts`
  refuses to run it while that table still has rows, so old settle-up
  history is never dropped silently.
