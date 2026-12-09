# B08 — monetization & FinOps: integration notes

**Status: applied in-tree.** §2–§9 were applied on 2026-12-09 (§2/§3 barrel and ownership, §4
contracts barrel, §5 module registration, §6 webhook edge, §7 dashboard shell/nav, §8 architecture
pages, §9 env schema + `turbo.json`). The snippets below remain the record of what was applied.

Branch `rewrite-v3`. This is the handoff for the workstream that could not touch the shared
files: the schema barrel, the ownership registry, the contracts barrel, the BFF module list, the
Stripe webhook edge, the dashboard shell/nav and the architecture pages. Every snippet below is
exact; apply it in the order of §13.

- Migration slots owned by B08: **0140, 0141, 0142 ONLY**:
  `20261210160000_0140_billing_cost_allocation`,
  `20261210161000_0141_billing_accounts_subscriptions`,
  `20261210162000_0142_billing_invoices_dunning`.
- Contract: `packages/contracts/bff/modules/billing.ts` (new, `billingContract`, router prefix
  `/billing`). It is exported by the contracts barrel (§4 applied) and remains reachable by
  subpath.
- No new dependency. Stripe uses `fetch` + `node:crypto`.
- Nothing was committed or pushed.

## 1. Status and what shipped

### 1.1 Features

1. **Price sheets** — a versioned, immutable rate card. Draft → active → archived; at most one
   active sheet per currency. Four metrics, each with a display unit, an integer unit size and an
   integer minor-unit price.
2. **Cost centres** — a named code plus project/environment assignments (`'*'` = every
   environment), used as a showback grouping.
3. **Budgets** — organization/project/cost-centre scope, monthly/quarterly/annual period, amount
   in minor units, thresholds and notify addresses. Evaluation records alert rows; it never sends
   email.
4. **Showback** — rated cost over `7d`/`30d`/`90d`, grouped by project, cost centre or environment,
   with per-dimension quantities, per-dimension costs, a totals row, `notChecked`, `denied` and
   `complete`. CSV export.
5. **Billing account, subscription, checkout** — one account per organization, payment-method
   display metadata only (brand/last4/expiry; never a PAN), plan catalogue, change/cancel/resume,
   and a checkout hand-off that is either a hosted URL or explicit manual instructions.
6. **Invoices and dunning** — period preview, draft → issue → paid / void / uncollectible, retry,
   immutable lines, a status ledger, tax at a flat basis-point rate, CSV export.

### 1.2 Owned paths

| Path                                                                                                          | What                                                                                                            |
| ------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------- |
| `apps/dashboard/src/domains/usage/billing/client.ts`                                                          | Standalone typed client (`billingClient`, `billing` query utils) over `@deployer/bff-contracts/modules/billing` |
| `apps/dashboard/src/domains/usage/billing/hooks.ts`                                                           | Reads and mutations; every write invalidates the `billing` query scope                                          |
| `apps/dashboard/src/domains/usage/billing/labels.ts`                                                          | Range/group/state/status/provider/plan vocabulary                                                               |
| `apps/dashboard/src/domains/usage/billing/model.ts`                                                           | Pure money, utilization, state, label and file-name logic                                                       |
| `apps/dashboard/src/domains/usage/billing/model.spec.ts`                                                      | 32 tests (integer minor units, zero-decimal currency, null ≠ zero, `not_checked` ≠ `under`)                     |
| `apps/dashboard/src/app/(app)/settings/usage/billing/page.tsx` (+ `loading.tsx`, `error.tsx`, `_components/`) | Billing overview: account, provider, subscription, payment methods                                              |
| `apps/dashboard/src/app/(app)/settings/usage/billing/cost/page.tsx` (+ loading/error + `_components/`)        | Showback, budgets, price sheet, cost centres                                                                    |
| `apps/dashboard/src/app/(app)/settings/usage/billing/invoices/page.tsx` (+ loading/error + `_components/`)    | Invoice list, preview, detail, transitions, dunning                                                             |
| `apps/dashboard/src/app/(app)/settings/usage/page.tsx`                                                        | One added `Panel` linking to billing (nothing else)                                                             |
| `apps/dashboard/src/app/(app)/settings/metering/page.tsx`                                                     | One added `Panel` linking to billing (nothing else)                                                             |

### 1.3 Migrations and their tables

| Migration                             | Tables                                                                                                                                         |
| ------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------- |
| `0140_billing_cost_allocation`        | `price_sheet`, `price_sheet_rate`, `cost_centre`, `cost_centre_assignment`, `budget`, `budget_alert`                                           |
| `0141_billing_accounts_subscriptions` | `billing_account`, `billing_payment_method`, `billing_plan_price`, `billing_subscription`, `billing_checkout_session`, `billing_webhook_event` |
| `0142_billing_invoices_dunning`       | `billing_invoice`, `billing_invoice_line`, `billing_invoice_event`, `billing_dunning_attempt`                                                  |

All three are idempotent (`CREATE TABLE/INDEX IF NOT EXISTS`), add no column to an existing table,
and FK `organization_id` to `organization(id)`. `billing_invoice_line.quantity` is
`numeric(30, 6)`; every money column is `bigint` minor units.

## 2. Schema barrel

`packages/nest/schema/src/global/index.ts` — add the billing barrel **before** `./fleet/index`
(the directory already exists at `src/global/billing/`):

```ts
export * from './billing/index'
export * from './fleet/index'
```

`src/global/billing/index.ts` already exports `./account`, `./cost-allocation` and `./invoice`.

## 3. Table ownership

`packages/nest/schema/src/ownership/table-ownership.ts` — add all 16 tables to the **bff**
section, directly after the access-review block:

```ts
    // B08: the tenant's FinOps rows. The BFF writes price sheets, cost centres,
    // budgets, the billing account/subscription/checkout, invoices and dunning
    // attempts; no domain service owns them. `billing_webhook_event` is the
    // provider-delivery ledger (the idempotency key for a retried webhook).
    price_sheet: 'bff',
    price_sheet_rate: 'bff',
    cost_centre: 'bff',
    cost_centre_assignment: 'bff',
    budget: 'bff',
    budget_alert: 'bff',
    billing_account: 'bff',
    billing_payment_method: 'bff',
    billing_plan_price: 'bff',
    billing_subscription: 'bff',
    billing_checkout_session: 'bff',
    billing_webhook_event: 'bff',
    billing_invoice: 'bff',
    billing_invoice_line: 'bff',
    billing_invoice_event: 'bff',
    billing_dunning_attempt: 'bff',
```

The ownership spec (`packages/nest/schema/src/ownership/table-ownership.spec.ts`) is **red until
this lands**: §2 makes the 16 tables visible to the spec, and none is claimed yet. Apply §2 and §3
in the same change.

## 4. Contracts barrel

`packages/contracts/bff/index.ts` — four edits.

1. Import, in the existing import block (alphabetically after `backups`):

```ts
import { billingContract } from './modules/billing'
```

2. Add to `BffContractShape`, after `backups: typeof backupsContract`:

```ts
billing: typeof billingContract
```

3. Mount it in `bffContract`, after `backups: backupsContract,`:

```ts
    billing: billingContract,
```

4. Re-export the module, after `export * from './modules/backups'`:

```ts
export * from './modules/billing'
```

**Why this matters to the dashboard.** `packages/contracts/bff`'s `pkg-build.config.ts` lists only
six entries; `index.ts` is one of them, so a module becomes a declaration entry only when the barrel
imports it. Until this snippet lands, `dist/types/modules/billing.d.ts` is not produced by
`bun run build:types`, and the dashboard's subpath import has no types. After it lands, the next
`bun run build:types` emits it. The dashboard deliberately keeps the **standalone** `billing`
client (`domains/usage/billing/client.ts`) and does not call `orpc.billing.*`, so this barrel change
is not required at runtime — only for declaration emit and for other consumers.

## 5. BFF module registration

`apps/api/tier/bff/src/bff.module.ts` — the billing module is `apps/api/tier/bff/src/modules/billing/`
(another worker's path). Register it beside the two usage screens:

```ts
import { BillingModule } from './modules/billing/billing.module'
```

```ts
        UsageModule,
        MeteringModule,
        BillingModule,
```

`apps/api/tier/bff/src/orpc/app-contract.ts` needs **no** edit — it aliases `bffContract`, so the
contracts-barrel §4 is what mounts the `billing` namespace; do not add a second router there.

## 6. Stripe webhook edge (out of scope, required for a real provider)

### 6.1 Raw body retention

`apps/api/shared/src/core/modules/auth/middlewares/middlewares.ts` — a Stripe signature is computed
over the exact request bytes, so the parser must retain them like the GitHub deliveries. Exact diff:

```diff
         verify: (req, _res, buf) => {
             if (
                 req.headers['x-hub-signature-256'] !== undefined ||
-                req.headers['x-hub-signature'] !== undefined
+                req.headers['x-hub-signature'] !== undefined ||
+                // B08: a Stripe webhook is signed over the exact bytes as well;
+                // retaining them is what lets the billing route verify
+                // `stripe-signature` before it trusts the parsed JSON.
+                req.headers['stripe-signature'] !== undefined
             ) {
                 ;(req as express.Request & { rawBody?: Buffer }).rawBody = buf
             }
         },
```

The billing route then reads `req.rawBody` and verifies the HMAC with `STRIPE_WEBHOOK_SECRET`
(`node:crypto`), using `(provider, provider_event_id)` in `billing_webhook_event` as the
idempotency key. It must not apply a delivery it could not verify.

### 6.2 Non-contract route allowance

`apps/api/tier/bff/src/orpc/http-surface.spec.ts` — add to `NON_CONTRACT_ROUTES`, after
`'GET /metrics'`:

```ts
    // B08: Stripe delivers webhooks to a fixed provider URL, not an oRPC
    // procedure. The route verifies `stripe-signature` over the retained raw
    // body and is idempotent on the provider event id, so it deliberately has
    // no contract shape a browser could call.
    'POST /billing/webhooks/stripe',
```

Without this entry the surface spec fails with "a served route the contract does not declare".

## 7. Dashboard nav and shell (out of scope)

### 7.1 Settings tab strip

`apps/dashboard/src/app/(app)/settings/layout.tsx` — add after the existing usage row:

```ts
    { href: '/settings/usage', label: 'Usage' },
    { href: '/settings/usage/billing', label: 'Billing' },
    { href: '/settings/metering', label: 'Metering & quotas' },
```

### 7.2 Settings index

`apps/dashboard/src/app/(app)/settings/page.tsx` — add `CreditCard` to the `lucide-react` import
(after `Building2`):

```ts
    Building2,
    CreditCard,
```

and add this area to `PLATFORM`, after the existing `/settings/usage` entry:

```ts
    {
        href: '/settings/usage/billing',
        title: 'Billing and cost',
        description:
            'The billing account and plan, the price sheet and budgets that rate cost from stored metering, and invoices with their dunning.',
        icon: CreditCard,
    },
```

### 7.3 Command-menu deep links

`apps/dashboard/src/lib/nav.ts` — add `CreditCard` to the `lucide-react` import (after `Container`):

```ts
    Container,
    CreditCard,
```

Replace the existing entry (the label currently promises billing this route does not show):

```ts
    {
        group: 'Settings',
        href: '/settings/usage',
        label: 'Usage and billing',
        icon: FileClock,
        keywords: ['cost', 'spend', 'limits'],
    },
```

with:

```ts
    {
        group: 'Settings',
        href: '/settings/usage',
        label: 'Usage, cost and billing',
        icon: FileClock,
        keywords: [
            'cost',
            'spend',
            'limits',
            'budget',
            'invoice',
            'price sheet',
            'showback',
        ],
    },
    {
        group: 'Settings',
        href: '/settings/usage/billing',
        label: 'Billing and cost',
        icon: CreditCard,
        keywords: [
            'billing',
            'invoice',
            'budget',
            'cost centre',
            'price sheet',
            'showback',
            'chargeback',
            'subscription',
            'plan',
            'tax',
            'dunning',
        ],
    },
```

## 8. Architecture docs (out of scope)

### 8.1 The metering page's old non-goal

`docs/architecture/41-metering-and-quotas.md`, replace:

```md
- **Not a billing ledger.** There is no price, invoice, currency or tax logic.
```

with:

```md
- **Not the price book.** Metering measures quantities; prices, budgets and invoices are the
  billing surface in [45 — Billing & costs](./45-billing-and-costs.md). Cost is derived from these
  rollups by the active price sheet, never written back into them. Storage is not rated: this
  collector stores a maximum byte count, not byte-seconds, so a storage rate has no measured
  quantity to multiply.
```

### 8.2 New page: `docs/architecture/45-billing-and-costs.md`

Full text:

```md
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
```

### 8.3 Optional index row

`docs/architecture/README.md` — add the page with the unnumbered `—` marker used by the other
unnumbered pages (the numbered rows stop at 44):

```md
| — | [Billing & costs](./45-billing-and-costs.md) | Price sheets and rates, cost centres, budgets and alerts, showback honesty, accounts/subscriptions/checkout, invoices/tax/dunning and the degraded paths |
```

### 8.4 Stale product page

`apps/doc/content/docs/operate/cost-and-usage.mdx` is outside B08's ownership; apply this with the
rest of the handoff. The "Planned: budgets with actions" callout is removed because budgets now
exist (alerts are recorded rows, not pause/webhook actions), while node cost stays planned.

Replace the info callout, the `## Planned` heading and both warning callouts with:

```mdx
<DocCallout tone="info" title="Usage is shown, not enforced">
    Budgets exist at organization, project and cost-centre scope. They are rated
    from the stored metering rollups and record an alert when a threshold is
    crossed; the console does not send email, pause a service or call a webhook,
    so you still act on the alert. Use the view to find the largest consumers,
    then change copies, limits or sleep settings. See
    [Scaling](/docs/operate/scaling).
</DocCallout>

## Still planned

<DocCallout tone="warning" title="Planned: cost per node">
    Cost per node is still planned: cost will become a property of every node in
    the graph, rolled up by group and owner. Showback by project, environment
    and cost centre, and CSV export of that report, exist now under Settings →
    Billing. Right-sizing advice and the levers that reduce cost, such as
    sleeping when idle and spot capacity, are planned alongside it.
</DocCallout>
```

## 9. Environment variables

Declare these in the env schema (`packages/config/env/src/index.ts`, out of scope here):

| Variable                       | Default                  | Meaning                                                                                          |
| ------------------------------ | ------------------------ | ------------------------------------------------------------------------------------------------ |
| `STRIPE_SECRET_KEY`            | unset                    | Stripe API key. Absent ⇒ `stripe` reports `configured: false`; manual remains the provider.      |
| `STRIPE_WEBHOOK_SECRET`        | unset                    | Verifies `stripe-signature` over the retained raw body. Absent ⇒ the route refuses the delivery. |
| `STRIPE_API_BASE`              | `https://api.stripe.com` | Provider base URL (test proxy / mock).                                                           |
| `BILLING_INVOICE_DUE_DAYS`     | `30`                     | Issue → due date.                                                                                |
| `BILLING_DUNNING_MAX_ATTEMPTS` | `3`                      | Retry ceiling.                                                                                   |

Root `turbo.json` — add the five variables to the **`globalEnv`** allow-list, at the end of the
existing array:

```json
    "globalEnv": [
        "DEPLOYER_POSTGRES_ARCHIVE_COMMAND",
        "DEPLOYER_POSTGRES_RESTORE_COMMAND",
        "STRIPE_SECRET_KEY",
        "STRIPE_WEBHOOK_SECRET",
        "STRIPE_API_BASE",
        "BILLING_INVOICE_DUE_DAYS",
        "BILLING_DUNNING_MAX_ATTEMPTS"
    ],
```

Without this, the BFF lint rule `turbo/no-undeclared-env-vars` fails on the Stripe provider. It is
currently satisfied by a **scoped disable** at the top of
`apps/api/tier/bff/src/modules/billing/providers/stripe.provider.ts` and
`apps/api/tier/bff/src/modules/billing/providers/stripe.provider.spec.ts`; that disable is
temporary and should be removed once the root allow-list lands. (The spec needs the allow-list too
because it sets the variables to exercise the provider.)

No new package: `fetch` + `node:crypto`.

## 10. Degraded paths (explicit)

- **No provider key** ⇒ manual/offline checkout (`manual: true`, no URL, instructions), no paid
  state anywhere.
- **No tax service** ⇒ flat bps from the account (or the draft's explicit rate); no jurisdiction
  lookup, no VAT validation.
- **No FX** ⇒ the invoice currency must match the price-sheet/account currency; no conversion.
- **Storage cost is not rated** because metering stores a maximum, not byte-seconds.
- **Missing metering/projects** ⇒ `notChecked` names the source and cost stays null, never zero.
- **Manual invoices** say "no payment was taken by the platform"; mark paid is a record, not a
  capture.
- **No card data** — only brand/last4/expiry is stored or rendered.
- **Budget alerts are recorded rows, not email** — no delivery is attempted by this workstream.
- **Billing access gate** — every billing procedure requires `requireAuth()` + a platform role
  (`superAdmin`, `admin`, `operator`) because the authz catalogue has no `billing` resource;
  organization-owner self-service is therefore not enabled in this bundle, and a caller without a
  platform role gets 403. The rows are still organization-scoped by the active tenant
  (`x-organization-id` / `deployer.organization` cookie), so a platform admin manages one tenant at
  a time. Adding a real `billing` capability is a separate authz-catalogue change.

## 11. Out of scope: identity's analytics `resourceUsage`

`apps/api/tier/identity/src/modules/analytics/services/analytics.service.ts` (around lines
1055–1107) answers `resourceUsage` by repeating **one live host snapshot** into each bucket. That is
not a history and not a stored rollup, and B08 did not change it. The showback/chargeback path in
this workstream reads the BFF's stored metering rollups instead. **Do not edit identity** as part of
applying this handoff; unifying the two reads is a separate change with its own consumers.

## 12. Validation performed by B08

| Command                                                                                 | Result                                                                                                                                                                                                                                                                                                                                                    |
| --------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `cd apps/dashboard && bun --bun vitest run src/domains/usage/billing`                   | **1 file / 32 tests passed** (pure model: minor units, JPY 0-decimal, null ≠ zero, `not_checked` ≠ `under`)                                                                                                                                                                                                                                               |
| `cd apps/api/tier/bff && bun --bun vitest run src/modules/billing`                      | **8 files / 58 tests passed**                                                                                                                                                                                                                                                                                                                             |
| `cd apps/api/tier/bff && bun run type-check`                                            | **13 errors in 3 external files** on the final post-integration run: `src/modules/network/network-write.spec.ts`, `src/modules/network/network.errors.ts` and `src/modules/services/services/service-list.service.spec.ts`. **Zero B08 errors.** The earlier 0-error run predates those external changes.                                                 |
| `cd apps/api/shared && bun check --no-script`                                           | **No type errors in 579 files**                                                                                                                                                                                                                                                                                                                           |
| `cd packages/config/env && bun check --no-script`                                       | **No type errors in 18 files**                                                                                                                                                                                                                                                                                                                            |
| `cd packages/nest/schema && bun --bun vitest run src/ownership/table-ownership.spec.ts` | **1 file / 13 tests passed**                                                                                                                                                                                                                                                                                                                              |
| `cd packages/contracts/bff && bun check --no-script`                                    | **No type errors in 67 files** (the contract module itself)                                                                                                                                                                                                                                                                                               |
| `cd packages/contracts/bff && bun run build:types`                                      | **Succeeds:** six entries, and `dist/types/modules/billing.d.ts` is emitted. The earlier fleet/kubernetes blocker is gone, so the temporary one-file `tsc` workaround is no longer needed.                                                                                                                                                                |
| `cd apps/dashboard && bun check --no-script`                                            | **Exit 1: 3 errors in 2 files, checked 1,261 files**, all external: `src/app/(app)/settings/alerts/_components/incident-view.ts:58` (`ENTRY_KIND_WORDS` missing `close`) and `src/domains/services-index/hooks.ts:97,112` (`ServiceSource` not found). **Zero errors in any B08 path.** The earlier `<NewReleaseSheet` syntax error no longer reproduces. |
| `cd apps/dashboard && bun run lint`                                                     | **No findings in any B08 path.** Exit 1 comes from other workstreams' files (`domains/infra/**`, `domains/tree/**`, `app/(app)/inbox/_components/postmortem-actions.tsx`, `app/(app)/settings/kubernetes/page.tsx`, `app/device/page.tsx`, …).                                                                                                            |
| `cd apps/dashboard && bun fmt --check <B08 paths>`                                      | Clean after `bun fmt`.                                                                                                                                                                                                                                                                                                                                    |

The plan-price editor (`plans.setPrice`, the `PlanPriceSheet` form on the billing overview) is covered
by the dashboard type-check run that reached the B08 files; the targeted model suite is 32 tests.

**The declaration-emit workaround (superseded).** `packages/contracts/bff/pkg-build.config.ts`
lists six entries; `index.ts` is one, so `billing.d.ts` is emitted only after §4. Before §4 landed,
`dist/types/modules/billing.d.ts` was generated once with the package's own `tsc`, a one-file temp
tsconfig extending the package's `tsconfig.json`, and `emitDeclarationOnly` — the same compiler and
config the build uses, just for the one entry. The workaround is superseded by the applied §4
barrel: `bun run build:types` now succeeds and emits the declaration as part of the normal build,
so the temporary one-file `tsc` step is no longer needed.

## 13. Application checklist

Applied on 2026-12-09; the wording is kept as the record of what each item required.

1. **Applied** — §2 schema barrel **and** §3 ownership — same change, or the ownership spec is red.
2. **Applied** — §4 contracts barrel, then `cd packages/contracts/bff && bun run build:types` (green once the
   fleet/kubernetes contract modules above are fixed by their owners).
3. **Applied** — §5 BFF module registration (the module already exists at
   `apps/api/tier/bff/src/modules/billing/billing.module.ts`).
4. **Applied** — §6 raw body + surface-spec allowance with the billing module's webhook controller.
5. **Applied** — §7 dashboard shell/nav (no runtime dependency: the screens are reachable by URL today).
6. **Applied** — §8 docs (41 replacement + 45 page at `docs/architecture/45-billing-and-costs.md` + optional
   index row).
7. **Applied** — §9 env schema entries + the five `turbo.json` `globalEnv` entries from §9.

All seven items are applied in-tree. No commit or push was made by B08.
