# D07 — Billing self-serve: integration

## Status

**Integration complete, pending primary snippets + targeted schema-type rebuild.**
Workers 1 (backend) and 2 (frontend) are done; Worker 3 (this document) verified
the combined change in worktree `dwave` (branch `dwave`; HEAD at inspection
start `2cf063c8f`, advancing during the session to `4ab72ae4b fix(dashboard):
repoint every import at the flattened lib and domain layout` via a concurrent
primary commit that does not touch D07 files).
No commit or push was made by any D07 worker. No root `build:types` was run.
No guard baseline/ledger was edited.

One D07-owned defect was found by the dashboard gate and fixed by Worker 3
(see "Worker 3 fix" below). Everything else D07-owned is green; the remaining
red in workspace checks is in non-D07 modules owned by concurrent bundles
sharing this worktree, plus the pending primary snippets (billing schema
barrel + ownership), which by design cannot be applied by a bundle worker.

Features:

1. Plan/seat self-serve: priced preview, apply (with below-current-usage
   refusal), and applied-change history.
2. Invoice PDF download: rendered-and-stored PDF bytes with seller/buyer tax
   identity, refusing (never blank-identity) when either is missing.
3. Usage-to-invoice reconciliation: per-line replay of metering facts against
   invoice lines, never over-claiming.

## Routes (frontend + backend)

All six procedures live under the `/billing` oRPC prefix
(`packages/contracts/bff/modules/billing.ts`, router lines: `plans.previewChange`,
`plans.applyChange`, `plans.changeHistory`, `invoices.pdf`,
`invoices.pdfArtifact`, `invoices.reconciliation`). The backend implements all
six in
`apps/api/tier/bff/src/modules/billing/controllers/billing-self-serve.controller.ts`.
The frontend consumes five of them directly via the standalone billing client
in `apps/dashboard/src/domains/usage/billing/hooks.ts` (`pdfArtifact` has no
frontend hook: the `pdf` reply already carries filename/mediaType/byteLength/
sha256, and `pdfArtifact` is the metadata-only read for other consumers).

| #   | Procedure (contract name)         | HTTP                                           | Backend handler                                                                                                                                         | Frontend caller                                                                                                                                                       |
| --- | --------------------------------- | ---------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 1   | `billing.plans.previewChange`     | GET `/billing/plans/preview-change` (query)    | `BillingSelfServeController.previewChange` → `BillingSelfServeService.previewPlanChange`                                                                | `usePreviewPlanChange` (`billing.plans.previewChange.call({ query })`) → `PlanChangeControls` in `settings/usage/billing/_components/plan-change.tsx`                 |
| 2   | `billing.plans.applyChange`       | POST `/billing/plans/apply-change` (body)      | `.applyChange` → `applyPlanChange(actor, input)` (delegates provider rules to `BillingAccountService.changePlan` + `StripeProvider.changeSubscription`) | `useApplyPlanChange` (`billing.plans.applyChange.call`, invalidates `billing.key()`)                                                                                  |
| 3   | `billing.plans.changeHistory`     | GET `/billing/plans/change-history` (query)    | `.changeHistory` → `listPlanChanges`                                                                                                                    | `usePlanChangeHistory` → `PlanChangeHistory` on `settings/usage/billing/page.tsx`                                                                                     |
| 4   | `billing.invoices.pdf`            | POST `/billing/invoices/pdf` (body `{id}`)     | `.invoicePdf` → `invoicePdf(id)` (renders via `domain/invoice-pdf.ts`, stores artifact, returns base64 bytes)                                           | `useDownloadInvoicePdf` → download button on `settings/usage/billing/invoices/page.tsx`; refusal parsed by `PdfRefusalAlert` (`invoices/_components/pdf-refusal.tsx`) |
| 5   | `billing.invoices.pdfArtifact`    | GET `/billing/invoices/pdf-artifact` (query)   | `.invoicePdfArtifact` → `invoiceArtifact(id)` (metadata only, no bytes)                                                                                 | — (backend/metadata only; see above)                                                                                                                                  |
| 6   | `billing.invoices.reconciliation` | GET `/billing/invoices/reconciliation` (query) | `.invoiceReconciliation` → `reconcile(id)` (`domain/reconciliation.ts`)                                                                                 | `useInvoiceReconciliation` → `InvoiceReconciliation` (`invoices/_components/reconciliation.tsx`), rendered inside `invoice-sheet.tsx`                                 |

Frontend pages touched: `apps/dashboard/src/app/(app)/settings/usage/billing/page.tsx`
(plan-change controls + history + seats-from-history default),
`.../billing/_components/plan-change.tsx` (new),
`.../billing/invoices/page.tsx` (PDF download + refusal),
`.../billing/invoices/_components/invoice-sheet.tsx` (refusal + reconciliation),
`.../billing/invoices/_components/reconciliation.tsx` (new),
`.../billing/invoices/_components/pdf-refusal.tsx` (new).
Domain layer: `apps/dashboard/src/domains/usage/billing/{hooks,model,labels,model.spec}.ts`
(the brief's `domains/billing/` does not exist; the real domain is
`domains/usage/billing/`).

Contract-name agreement was verified by Worker 3: contract exports
`previewChange/applyChange/changeHistory/pdf/pdfArtifact/reconciliation`
(grep of `packages/contracts/bff/modules/billing.ts`), controller
`@Implement(billingContract.plans.* / billingContract.invoices.*)` for all six,
and dashboard calls `billing.plans.previewChange.call`,
`billing.plans.applyChange.call`, `billing.plans.changeHistory.queryOptions`,
`billing.invoices.reconciliation.queryOptions`, `billing.invoices.pdf.call`
at `hooks.ts:773,790,800,810,840`.

## Tables: reused vs new

Reused (no schema change): `billing_account`, `billing_subscription`
(current state; apply updates it through the existing account/Stripe path),
`billing_plan_price`, `billing_invoice`, `billing_invoice_line`,
`platform_plans` (limits), `app_config` (seller identity settings
`billing.seller.*`), platform audit (`billing.plan_change.applied` events),
and runtime metering buckets (read for preview refusal + reconciliation).

New:

| Table                      | Drizzle source                                                                                                                                                                           | Migration dir (exact)                                                                                | Slot |
| -------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------- | ---- |
| `billing_plan_change`      | `packages/schema/src/global/billing/plan-change.ts` (`billingPlanChange`, signed `prorated_charge_minor` bigint, plan ids as text snapshots not FKs, nullable `audit_ref`)               | `packages/schema/migrations/global/20261215100000_0197_billing_plan_changes/` (`migration.sql`)      | 0197 |
| `billing_invoice_artifact` | `packages/schema/src/global/billing/invoice-artifact.ts` (`billingInvoiceArtifact`, `bytea` content + `byte_length` + hex `sha256`, unique `invoice_id`, non-blank seller/buyer tax ids) | `packages/schema/migrations/global/20261215101000_0198_billing_invoice_artifacts/` (`migration.sql`) | 0198 |

Slot **0199 is intentionally unused**: the roadmap allocated 0197–0199 to D07
(`docs/feature-wave/D00-roadmap.md:60`), but the feature needs exactly two
tables. No `*0199*` migration directory exists (verified by listing
`packages/schema/migrations/global/`), and 0200 is already taken by D08
diagnostic bundles, so 0199 remains a permanent gap rather than being
backfilled with unrelated work.

## D07 file inventory (31 files)

Created (untracked, 17 files):

- `packages/schema/src/global/billing/plan-change.ts`
- `packages/schema/src/global/billing/invoice-artifact.ts`
- `packages/schema/migrations/global/20261215100000_0197_billing_plan_changes/migration.sql`
- `packages/schema/migrations/global/20261215101000_0198_billing_invoice_artifacts/migration.sql`
- `apps/api/tier/bff/src/modules/billing/controllers/billing-self-serve.controller.ts`
- `apps/api/tier/bff/src/modules/billing/domain/plan-change.ts` (+ `.spec.ts`)
- `apps/api/tier/bff/src/modules/billing/domain/invoice-pdf.ts` (+ `.spec.ts`)
- `apps/api/tier/bff/src/modules/billing/domain/reconciliation.ts` (+ `.spec.ts`)
- `apps/api/tier/bff/src/modules/billing/repositories/self-serve.repository.ts`
- `apps/api/tier/bff/src/modules/billing/services/billing-self-serve.service.ts` (+ `.spec.ts`)
- `apps/dashboard/src/app/(app)/settings/usage/billing/_components/plan-change.tsx`
- `apps/dashboard/src/app/(app)/settings/usage/billing/invoices/_components/reconciliation.tsx`
- `apps/dashboard/src/app/(app)/settings/usage/billing/invoices/_components/pdf-refusal.tsx`

Modified (tracked, 14 files; one of them — `model.ts` — also carries the Worker 3 fix below):

- `packages/contracts/bff/modules/billing.ts` (6 procedures, schemas, errors)
- `apps/api/tier/bff/src/modules/billing/billing.errors.ts`, `billing.mapper.ts`,
  `billing.module.ts`, `billing.module.spec.ts`,
  `providers/stripe.provider.ts` (`changeSubscription`),
  `testing/billing.fakes.ts`
- `apps/dashboard/src/domains/usage/billing/hooks.ts`, `model.ts`, `labels.ts`,
  `model.spec.ts`
- `apps/dashboard/src/app/(app)/settings/usage/billing/page.tsx`,
  `.../billing/invoices/page.tsx`,
  `.../billing/invoices/_components/invoice-sheet.tsx`

Out-of-bounds check: `git status --porcelain` in this worktree is dirty with
many other bundles' uncommitted work (D00/D04/D06/D08/D09/D10 etc.). The
D07-attributable subset above contains **no** shared barrel/index, ownership
registry, app module/nav, root `package.json`, or guard-baseline edits.
Shared files that are modified in the worktree by other bundles (verified by
diff: `apps/api/tier/bff/src/bff.module.ts` and
`packages/contracts/bff/index.ts` add the D08 diagnostics module;
`packages/schema/src/ownership/table-ownership.ts` adds
`diagnostic_bundles`/`diagnostic_bundle_uploads`) were **not** touched by
D07. Two adjacent billing-path files, `.../billing/cost/page.tsx` and
`apps/dashboard/src/domains/usage/billing/client.ts`, carried unrelated
import-path refactors (`@/lib/query/*` → `@/lib/url-state/*`,
`@/lib/api-url` → `@/lib/api/api-url`) from concurrent work (landed in
`4ab72ae4b` during this session); they are not D07 files and were not
touched by Worker 3.

## Snippets for the primary (verbatim, NOT applied)

### Snippet 1 (base, mandatory) — schema billing barrel

Append to `packages/schema/src/global/billing/index.ts` (currently:

```ts
export * from './account'
export * from './cost-allocation'
export * from './invoice'
```

append exactly:

```ts
export * from './plan-change'
export * from './invoice-artifact'
```

### Snippet 2 (mandatory, same change as Snippet 1) — table ownership

In `packages/schema/src/ownership/table-ownership.ts`, bff section, after
`billing_dunning_attempt: 'bff',` (currently line 463), add exactly:

```ts
    billing_plan_change: 'bff',
    billing_invoice_artifact: 'bff',
```

Apply Snippets 1 + 2 **together**: the ownership spec
(`table-ownership.spec.ts`) reads declared tables from the `../global`
barrel exports, so barrel-only leaves the two tables unclaimed and
ownership-only leaves them stale-claimed. Together they satisfy both tests.

Then rebuild schema types in the normal gate sequence with the **targeted**
command (never root `build:types`):

```sh
cd packages/schema && bun --bun pkg-build --types
```

(Current state: per-file `dist/types/global/billing/plan-change.d.ts` and
`invoice-artifact.d.ts` already exist from Worker 1's targeted build, but
`dist/types/global/billing/index.d.ts` does not yet re-export them.)

### Snippet 3 (OPTIONAL, Worker 2) — flattened endpoint aliases

For naming consistency only; the dashboard hooks call the nested billing
client directly and work without this. In
`apps/dashboard/src/domains/usage/endpoints.ts`, add after
`billingPlansSetPrice: billing.plans.setPrice,`:

```ts
    billingPlansPreviewChange: billing.plans.previewChange,
    billingPlansApplyChange: billing.plans.applyChange,
    billingPlansChangeHistory: billing.plans.changeHistory,
```

and after `billingInvoicesExportCsv: billing.invoices.exportCsv,`:

```ts
    billingInvoicesPdf: billing.invoices.pdf,
    billingInvoicesPdfArtifact: billing.invoices.pdfArtifact,
    billingInvoicesReconciliation: billing.invoices.reconciliation,
```

### Snippet 4 (OPTIONAL, pairs with Snippet 3) — invalidation alias

In `apps/dashboard/src/domains/usage/invalidations.ts`, add:

```ts
    billingPlansApplyChange: BILLING_KEYS,
```

(`previewChange`/`pdf` are operator-triggered renders/downloads with no
list invalidation, matching the existing no-entry precedent for
`billingInvoicesExportCsv`.)

## Degraded paths (as implemented)

- **Per-seat pricing from stored flat price.** A stored
  `billing_plan_price.amountMinor` is read as a per-seat interval price
  (`currentPerSeatMinor`/`targetPerSeatMinor` in
  `billing-self-serve.service.ts`); preview/proration math lives in
  `domain/plan-change.ts`. Legacy flat checkout and the quantity-1 invoice
  subscription line predate seat billing and are unchanged. No price row ⇒
  typed refusal naming the missing price, never a hardcoded fallback.
- **Base64 PDF transport.** oRPC/JSON cannot stream bytes, so
  `billingInvoicePdf.contentBase64` carries the exact stored bytes beside
  `mediaType: 'application/pdf'`, `byteLength`, and `sha256`. The frontend
  decodes via `decodePdfFileText` (raw `%PDF` latin-1 or base64/`atob`) and
  saves a Blob; regeneration upserts the single `billing_invoice_artifact`
  row per invoice.
- **Message-carried error fields (payload-then-message).** The typed
  refusals (`CONFLICT` below-usage: `refusalCode` + `exceeding`;
  `FAILED_DEPENDENCY` missing tax identity: `missingSetting`) may arrive in
  the error payload (`error.data.*`, nested under `data`/`cause`) or only
  named in the error message. Frontend readers in
  `domains/usage/billing/model.ts` (`planChangeExceedsFromUnknown`,
  `planChangeRefusalCodeFromUnknown`, `missingTaxIdentityFromUnknown`) walk
  nested records first, then fall back to scanning the message — never
  inventing a missing field.
- **`auditRef: null` on audit-append failure.** If the platform-audit append
  fails after the provider already applied the change, the history row is
  still written with `audit_ref`/`auditRef` null (schema column nullable;
  `billing-self-serve.service.ts` sets `auditRef: null` and the recorder's
  quiet path logs the attempt) instead of failing an applied change.
- **Always-unexplained reconciliation line kinds.** `subscription` and
  `adjustment` invoice lines have no metered quantity to replay and always
  return `status: 'unexplained'` with reason
  `not_a_usage_line: subscription and adjustment lines have no metered quantity to replay`.
  Usage lines also stay unexplained (with named reasons) for missing metric,
  `storage_byte_seconds`, unavailable metering, missing rate, no matching
  buckets, or amount mismatch; inclusive-tax lines are not rechecked.
  `fullyReconciled` is true only when every line is explained.
- **Subscription seats default from history.** The
  `BillingSubscription` reply carries no seat count, so the billing page
  defaults current seats from the newest applied plan change
  (`planHistory.data?.changes[0]?.toSeats ?? null`, history is newest-first)
  and the plan-change form falls back to `1` (`currentSeats ?? 1`) when no
  history exists yet.

## Validation (exact commands and results, Worker 3 run)

Run one workspace at a time in worktree `dwave`. Root guards
(`check:access-requirements`, `check:abort-signal`, `check:dashboard-polling`,
`check:design-tokens`) were **not** run and are pre-existing red at base tip;
D07 claims only the per-bundle deltas below. Root `build:types` was never run.

| #   | Command (cwd)                                                                                                                                                                                                                                           | Result                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                     |
| --- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 1   | `bun --bun pkg-build --types` (`packages/schema`)                                                                                                                                                                                                       | exit 0 — `ok @deployer/schema types 162 entries -> dist/types`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                             |
| 2   | `bun check --no-script` (`packages/schema`)                                                                                                                                                                                                             | exit 0 — `✓ No type errors in 174 files`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                   |
| 3   | `bun --bun vitest run src/ownership/table-ownership.spec.ts` (`packages/schema`, supplementary)                                                                                                                                                         | **1 failed / 12 passed** — sole failure `claims EVERY table the schema declares` on `openapi_snapshots` (another bundle's table, exported via the platform barrel but unclaimed; not D07). D07 tables are invisible to this spec until Snippet 1 lands, which is why Snippets 1+2 must land together.                                                                                                                                                                                                                                                                      |
| 4   | `bun check --no-script` (`packages/contracts/bff`)                                                                                                                                                                                                      | exit 0 — `✓ No type errors in 432 files`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                   |
| 5   | `bun --bun vitest run src/modules/billing` (`apps/api/tier/bff`)                                                                                                                                                                                        | exit 0 — `Test Files 12 passed (12)`, `Tests 90 passed (90)`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                               |
| 6   | `bun check --no-script` (`apps/api/tier/bff`)                                                                                                                                                                                                           | exit 1 — `Found 13 errors in 10 files, checked 1,486 files`. **Billing-path errors: 0.** All 13 are other modules: `src/main.ts:34` (1), builds controller (1), containers controller (2), databases controller (1), fleet controller (1), fleet service (2), mesh-view controller (1), releases controller (1), requests controller (1), service-observability controller (2).                                                                                                                                                                                            |
| 7   | `bun --bun vitest run src/domains/usage/billing/model.spec.ts` (`apps/dashboard`)                                                                                                                                                                       | exit 0 — `Test Files 1 passed (1)`, `Tests 42 passed (42)` (before and after the Worker 3 fix)                                                                                                                                                                                                                                                                                                                                                                                                                                                                             |
| 8   | `bun check --no-script` (`apps/dashboard`), first run                                                                                                                                                                                                   | exit 1 — `Found 30 errors in 19 files, checked 2,225 files`; **1 D07-head block**: `src/domains/usage/billing/hooks.ts:842` TS2322 (`Uint8Array<ArrayBufferLike>` not assignable to `BlobPart`). All other 29 were missing-module cascades in shared barrels (`lib/format`, `lib/url-state`) from concurrent work.                                                                                                                                                                                                                                                         |
| 9   | Worker 3 fix, then re-run #7 + #8                                                                                                                                                                                                                       | Fix: `apps/dashboard/src/domains/usage/billing/model.ts` — `decodePdfFileText` (and its inner `bytesFromLatin1`) return type `Uint8Array` → `Uint8Array<ArrayBuffer>` (the constructor already allocates a fresh `ArrayBuffer`). Re-run: model.spec still 42 passed; check now `Found 2 errors in 2 files, checked 2,227 files`, both in `src/domains/onboarding/*` (other bundle), **zero D07-head blocks**. (The 30→2 drop between runs is concurrent shared-barrel work landing in this worktree during the session, not Worker 3 edits beyond the one-line model fix.) |
| 10  | `git diff --check -- apps/api/tier/bff/src/modules/billing packages/contracts/bff/modules/billing.ts "apps/dashboard/src/app/(app)/settings/usage/billing" apps/dashboard/src/domains/usage/billing packages/schema/src/global/billing` (worktree root) | exit 0, no output. Untracked D07 files also scanned for trailing whitespace: none.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                         |
| 11  | `bun fmt --check <29 D07 code files>` (worktree root; the 2 `.sql` migrations are not Prettier-handled)                                                                                                                                                 | exit 0 — `All matched files use Prettier code style!`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                      |
| 12  | Forbidden-pattern grep per D07 file (whole-file counts, stronger than added-lines)                                                                                                                                                                      | **0 in every one of the 31 D07 files**: `refetchInterval` 0, `setInterval` 0, `Effect.tryPromise` 0 (also bare `tryPromise`/`setTimeout`: 0 in new-code files), literal `style=`/`style={{…}}` 0 (the word `style` does not occur at all in the six D07 `.tsx` files).                                                                                                                                                                                                                                                                                                     |
| 13  | Access-middleware grep on `billing-self-serve.controller.ts`                                                                                                                                                                                            | 6 `@Implement` procedures; exactly **1 `accessDelegated(DELEGATED)` per procedure (6 total)**, each also with 1 `requireAuth()` middleware and 1 `requirePlatformRole([...BILLING_ROLES])` (a 7th textual `requireAuth()` hit is the `context.auth.requireAuth().user` call inside `applyChange`, not middleware). Delta only: +6 procedures × exactly one access middleware; the pre-existing red root `check:access-requirements` is not claimed green.                                                                                                                  |

## Worker 3 fix (only file edited by Worker 3 besides this doc)

- `apps/dashboard/src/domains/usage/billing/model.ts` (1 line): return types
  of `decodePdfFileText` and inner `bytesFromLatin1` narrowed to
  `Uint8Array<ArrayBuffer>` so the decoded PDF bytes are assignable to
  `BlobPart` at `hooks.ts:842`. Re-validated by rows 7+9 above
  (model.spec 42 passed; dashboard check no longer heads any D07 file).

## Blockers / next steps for the primary

1. **Apply Snippets 1 (barrel) + 2 (ownership) together**, then run the
   targeted schema build (`cd packages/schema && bun --bun pkg-build --types`,
   never root `build:types`) and re-run the schema ownership spec plus
   downstream checks in the normal gate sequence. Until then the two new
   tables are reachable only via deep imports
   (`@deployer/schema/global/billing/plan-change` etc., as the BFF repository
   already uses); the barrel export is what makes them schema-visible.
2. **`openapi_snapshots` unclaimed** (ownership spec row 3): belongs to the
   bundle that added `packages/schema/src/global/platform/openapi-snapshot.ts`;
   that bundle must claim it before the ownership spec goes fully green.
   Not a D07 edit.
3. **Non-D07 check reds**: BFF check 13 errors (row 6) and dashboard check
   2 onboarding errors (row 9) are in other bundles' modules sharing this
   worktree; D07 files head none of them.
4. **Optional Snippets 3+4** (flattened endpoint/invalidation aliases) only
   if the primary wants naming consistency; not required for function.
5. Root guards remain pre-existing red at base (access-requirements 47
   missing + 1 stale, abort-signal 50, dashboard-polling 1 stale,
   design-tokens 4) — D07 adds no new violations per rows 12–13 and edited
   no baselines; re-measure in the normal root sequence after the snippets.

No commit or push was made by Worker 3; no root `build:types`; no baseline
edits; no shared barrel/registry files touched.
