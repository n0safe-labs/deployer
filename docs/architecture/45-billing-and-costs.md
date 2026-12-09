# Billing and costs

This page describes the tenant's FinOps surface: how a stored metering quantity becomes a cost,
how budgets watch it, and how an account, a subscription and an invoice are recorded. It is the
consumer of [41 — Metering & quotas](./41-metering-and-quotas.md); the collector never writes a
price.

## The money model

Every amount on the wire and in the database is an **integer in minor units** (`bigint` in
Postgres, `z.int()` in the contract). `usd` 1234 is `$12.34`; `jpy` 1200 is `¥1,200`. The exponent
comes from `BILLING_CURRENCY_EXPONENTS` (2 by default, 0 for JPY, 3 for KWD/BHD), and the console
formats with integer division, never `amount / 100`.

A `null` amount means **"no rate valued this figure"**, not zero. The showback report carries
`notChecked` and `denied` beside its lines; a missing source leaves its cost null and the row is
"Not checked". A real zero is `0`.

## Price sheets

A price sheet is a **versioned rate card**. Its status is `draft | active | archived` and is the
operator's decision, not a function of the dates (`effectiveFrom`/`effectiveTo` only describe when
the numbers apply). At most one sheet is active per currency, enforced by a partial unique index;
activating a new sheet archives the previous one in the same transaction.

Each rate names one of the four metrics — `cpu_core_seconds`, `memory_byte_seconds`,
`egress_bytes`, `storage_byte_seconds` — plus a display `unit` ("core-hour", "GiB"), an integer
`unitSize` (the denominator applied before the price; 3600 for an hour, 3600 × 1024³ for a
GiB-hour) and a `priceMinor`.

Rates are **immutable in practice**: the update procedure changes only the name and the effective
window. A new price is a new version. A report or an invoice cites the version it used, so a past
number does not silently re-price when an operator changes the card.

## Cost centres

A cost centre is a `name`, a stable `code` (unique per organization) and optional description.
`cost_centre_assignment` attributes one project — or one project + environment — to one centre.
The environment `'*'` is the explicit "every environment" marker; a real environment narrows the
attribution. Showback can group by cost-centre code, and a budget can be scoped to one.

A project with no assignment still appears in showback (labelled unassigned); nothing is silently
attributed to a default centre.

## Budgets

A budget is an intention: `name`, `scope` (`organization | project | cost_centre`), the scope's id,
an optional environment, `amountMinor`, `currency`, `period` (`monthly | quarterly | annual`),
`thresholds` (percentages) and `notifyEmails`.

Evaluation compares the **rated cost in the period** with the amount. It is idempotent per
`(budget, period, threshold)`: the first crossing writes one `budget_alert` row, a repeat writes
nothing. An alert is a recorded row (`recorded` / `acknowledged`); **the console does not send
email**. A budget with no answering showback leg is `not_checked`, never `under`.

## Showback and chargeback

Showback is a **derived read**, not a stored ledger:

    collection (metering rollups) → quantity × active rate ÷ unitSize → cost

The report selects the sheet whose window covers the period, prefers the active one, and values
each line per metric. A dimension with no rate stays `null`; a source that failed is named in
`notChecked`, a source the caller may not read in `denied`, and `complete` is false when either
list is non-empty. The totals row sums only the non-null costs, and states "Not priced" rather than
zero.

Chargeback is the same numbers grouped by cost centre; the platform does not post journal entries
to an external ledger and does not claim a billable invoice from showback alone.

**Storage is not rated.** The metering collector stores the latest maximum volume size, not
byte-seconds. A `storage_byte_seconds` rate can exist in a sheet, but the showback quantity is
null, so the storage cost is null. That is a limitation of the measurement, not a price of zero.

## Accounts, plans and subscriptions

`billing_account` is the tenant's commercial identity: one row per organization, a display name,
billing email, the invoice currency, a tax id, a flat tax rate in basis points, `taxExempt`, and
the provider (`manual | stripe`). It is separate from the organization on purpose: an installation
can run with no billing at all, and a provider customer id belongs to the account.

`billing_plan_price` is the sellable catalogue (plan id, currency, interval, amount). The account's
plan is `billing_subscription`, whose status mirrors the provider: `incomplete`, `trialing`,
`active`, `past_due`, `unpaid`, `paused`, `canceled`. Cancel-at-period-end is a flag, not a status;
resume clears it.

`billing_checkout_session` records a hand-off. With `stripe`, `url` is the hosted page and the
provider confirms the change by webhook. With `manual`, `url` is null, `manual` is true and
`instructions` says what an operator must do outside the console. **No payment is taken by the
console in manual mode, and the console never shows a paid state it did not record.**

Payment methods store provider id, brand, last four digits and expiry. No PAN, no CVC, no raw card
data is received, logged or stored.

## Invoices, tax and dunning

An invoice is a document with a period, a currency, an account, a price sheet citation, immutable
lines and a status ledger:

- `draft` — previewed and created, not collectible.
- `open` — issued; `dueAt` is `issuedAt + BILLING_INVOICE_DUE_DAYS` (default 30).
- `past_due` — the due date passed without full payment.
- `paid` — settled. On a `stripe` invoice this is written by the provider webhook; on a `manual`
  invoice an operator marks it paid.
- `void` — cancelled, keeps its number; excluded from the one-live-invoice-per-period rule.
- `uncollectible` — written off; lines and history stay.

Lines copy their description, unit and price at issue time, so a later rate-sheet archive or project
rename does not rewrite an issued invoice. `subtotal + tax = total` and `total − amountPaid =
amountDue` are database CHECKs; a credit note is a separate invoice, not a negative payment.

Tax is a flat rate in basis points from the account (or an explicit value on the draft). There is
no tax service, no per-jurisdiction table, no VAT-number validation and no exchange rate: the
invoice currency must match the price sheet and the account currency, because there is no FX
conversion. `taxBehavior` (`exclusive | inclusive`) and `taxReverseCharge` are recorded on the
document.

Dunning is `billing_dunning_attempt` (`scheduled | attempted | succeeded | failed | skipped`), with
a per-invoice attempt number and a bounded retry ceiling
(`BILLING_DUNNING_MAX_ATTEMPTS`, default 3). Retry records an attempt; it never invents a payment.
A manual invoice's retry is recorded as an attempt too, because there is no provider to charge.

## Environment

| Variable                       | Default                  | Meaning                                                                                                                           |
| ------------------------------ | ------------------------ | --------------------------------------------------------------------------------------------------------------------------------- |
| `STRIPE_SECRET_KEY`            | unset                    | Stripe API key. Unset ⇒ the `stripe` provider reports `configured: false`; manual mode still works.                               |
| `STRIPE_WEBHOOK_SECRET`        | unset                    | Signing secret checked against `stripe-signature`. Unset ⇒ the webhook route refuses the delivery; nothing unverified is applied. |
| `STRIPE_API_BASE`              | `https://api.stripe.com` | Provider API base, overridable for a test proxy.                                                                                  |
| `BILLING_INVOICE_DUE_DAYS`     | `30`                     | Days from issue to `dueAt`.                                                                                                       |
| `BILLING_DUNNING_MAX_ATTEMPTS` | `3`                      | Retry ceiling before an operator may mark the invoice uncollectible.                                                              |

No payment SDK is a dependency: the provider calls use `fetch`, and signature verification uses
`node:crypto`.

## Degraded paths

- **No provider key** — checkout is `manual`: a session with no URL and explicit instructions.
  Nothing is charged, and no screen draws a paid state.
- **No tax service** — tax is a flat basis-point rate on the account/invoice; there is no
  jurisdiction lookup or VAT validation.
- **No FX** — invoice currency must equal the price-sheet/account currency; a period in another
  currency is refused rather than converted.
- **Storage** — not rated, because metering stores a maximum, not byte-seconds.
- **Missing metering or project list** — `notChecked` names the source; costs stay null. Never
  zero.
- **Manual invoice** — explicitly "no payment was taken by the platform"; mark paid is a manual
  record, not a capture.
- **Card data** — the console and the BFF never see a PAN; only brand/last4/expiry are stored.
- **Budget alerts** — recorded rows, not email. Notification delivery is out of scope for this
  surface.

## Non-goals

- Not a general ledger, accounts-receivable system or revenue-recognition engine.
- No per-seat proration, coupons, credits, dunning email templates or multi-currency conversion.
- No automatic charging in manual mode, and no state transition the provider did not confirm on a
  Stripe-managed invoice.
- No historical re-pricing: a report cites its sheet; an invoice copies its lines.

## See also

- [41 — Metering & quotas](./41-metering-and-quotas.md): the quantities this page prices.
- `apps/dashboard/DESIGN.md`: the review bar.
- `packages/contracts/bff/modules/billing.ts`: the only API this surface knows.
