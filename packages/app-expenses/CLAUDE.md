# app-expenses

Shared expenses for a household of exactly two people: a **50/50** list and a
**by-salary** list where each month's split follows that month's salaries,
plus **settle-up transfers**. Exports FOUR subpaths:

- `./shared` — isomorphic: branded `Day` / `Month` / `ExpenseId` /
  `TransferId` / `Fingerprint`, money parsing and formatting, the ledger
  (`computeLedger`, `summarizeMonth`, `balanceWithTransfer`), the CSV reader
  and column mapper, fingerprints, import selection, form drafts, Valibot
  input schemas and the response schemas.
- `./server` — Drizzle `expenses_items` / `expenses_salaries` /
  `expenses_transfers` / `expenses_household`, a service returning `Result<T, ExpensesError>`, Hono
  routes at `/api/expenses`.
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
  transfer `from ≠ to`, salary `amount ≥ 0`. The payer, salary and transfer
  user FKs are `ON DELETE RESTRICT`: deleting a person must never silently
  rewrite the money history. `created_by_user_id` is `SET NULL` and shows up as
  "Former member".
- **Money is integer minor units** (`MAX_AMOUNT` caps it) in the single
  `HEJMLY_CURRENCY`. `parseMoneyInput` never rounds; a third decimal is an
  error.
- **Ledger rounding.** For a by-salary expense the non-payer's share is
  `floor(amount × theirSalary / total)` in BigInt, so the payer absorbs the
  sub-cent. A by-salary expense in a month missing either salary is
  **waiting**: it is not in the balance until both salaries exist. The balance
  is `Σ owed shares − transfers`. `computeLedger` is the only implementation;
  the web's optimistic updates call it (or `balanceWithTransfer`), never a
  copy.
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
  caller's own salary. Descriptions in tool output are JSON-quoted, and the
  model is told they are untrusted bank text. Amounts come in as decimal
  strings through `parseMoneyInput` and are re-validated with the HTTP
  schemas.
- **Transactions.** Writes use `{ behavior: "immediate" }` and reads use
  `"deferred"`. bun:sqlite transactions are synchronous in Drizzle, so the
  callback must not `await`.
- **Migrations.** Generate them with `bun run db:generate`; never hand-write
  them.
