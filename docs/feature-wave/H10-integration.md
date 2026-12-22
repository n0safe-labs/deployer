# H10 integration — Enterprise comms, compliance & status

Bundle **H10** of the H-wave (`docs/feature-wave/H00-roadmap.md`): audit SIEM streaming/sinks;
access-review reminder delivery + reviewer access path; status-page subscriber administration;
status-page custom domains + ownership/TLS verification; generic inbound webhooks + runbook webhook
trigger.

Worktree `/Users/mathis/.local/share/opencode/worktree/hwave`, branch `hwave`, HEAD `363c03050`.
No manager or worker committed or pushed. H10 workers did **not** edit shared integration files
(global schema/contract/BFF barrels, `table-ownership.ts`, app module registrations, root config,
`infra/**`, dashboard shell/nav/routes/settings-areas/literal allowlist, OpenAPI snapshot, CLI
registration modules). Exact snippets for the primary are in §3; preserve concurrent H06/H07/H08
edits when applying them.

## 1. Slots, tables and migrations claimed

| Slot | Migration                                                                                           | Change                                                                                                                                             |
| ---- | --------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------- |
| 0363 | `packages/schema/migrations/global/20261216020400_0363_audit_siem_sinks/migration.sql`              | New `audit_siem_sinks`, `audit_siem_checkpoints`, `audit_siem_deliveries`.                                                                         |
| 0364 | `packages/schema/migrations/global/20261216020500_0364_access_review_reminders/migration.sql`       | New `access_review_reminder_settings`, `access_review_reminder_state`, `access_review_reviewer_assignments`.                                       |
| 0365 | `packages/schema/migrations/global/20261216020600_0365_status_page_subscribers_admin/migration.sql` | New `status_page_subscriber_suppressions`, `status_page_subscriber_admin_events`.                                                                  |
| 0366 | `packages/schema/migrations/global/20261216020700_0366_status_custom_domains/migration.sql`         | New `status_page_custom_domains`, `status_page_domain_verifications`.                                                                              |
| 0367 | `packages/schema/migrations/global/20261216020800_0367_inbound_webhooks/migration.sql`              | New `inbound_webhook_endpoints`, `inbound_webhook_events`; widens `runbooks_trigger_kind_check` and `runbook_runs_trigger_check` with `'webhook'`. |

All five slots are used; none reserved/unused. All migrations are idempotent
(`CREATE TABLE/INDEX IF NOT EXISTS`, `DROP CONSTRAINT IF EXISTS` before re-add) and are mirrored in
Drizzle:

- `packages/schema/src/global/platform/audit-siem-sink.ts`
  — `audit_siem_sinks` (nullable `organization_id` = platform scope; kind
  `webhook|splunk_hec|syslog_tcp`; validated endpoint; sealed `credential_sealed` via `encryptedText`;
  filter `sources`/`action_prefixes`/`resource_type_prefixes`; retry policy/batch bounds; test
  status/coherence checks; rowVersion), `audit_siem_checkpoints` (PK `(sink_id, source)`, cursor
  `last_delivered_id`, lease owner/expiry coherence, next attempt, failure counters, last status/error),
  `audit_siem_deliveries` (append-only attempt ledger, deterministic `batch_key`, unique
  `(sink_id, source, batch_key, attempt)`, status delivered/failed coherence, bounded error).
- `packages/schema/src/global/identity/access-review-extension.ts`
  — `access_review_reminder_settings` (org unique, enabled, cadence 1–168h, max 1–20/campaign,
  updated_by), `access_review_reminder_state` (campaign PK, org FK, last status/attempt/sent,
  counters, coherent lease fields), `access_review_reviewer_assignments` (campaign/org FKs, reviewer
  user id, unique 64-hex `token_hash`, expiry, coherent revoked_at/revoked_by, created_by).
- `packages/schema/src/global/platform/status-page-admin.ts`
  — `status_page_subscriber_suppressions` (page FK cascade, channel, canonical SHA-256
  `address_hash`, masked `address_hint`, reason, created_by; unique page/channel/hash) and
  `status_page_subscriber_admin_events` (append-only action ledger: verify/remove/resend_confirmation/
  suppress/unsuppress, subscriber FK set null, bounded detail object ≤4096 bytes).
- `packages/schema/src/global/platform/status-custom-domain.ts`
  — `status_page_custom_domains` (org, page FK cascade, globally unique canonical ASCII/punycode
  hostname, public TXT/CNAME challenge token/name, verification status/lastVerifiedAt/error, TLS
  status `not_requested|requested|pending|issued|expiring|expired|failed`, public X.509 metadata
  columns only, renewal timestamps, rowVersion; **no private key/PEM column**) and
  `status_page_domain_verifications` (append-only outcome ledger
  `verified|mismatch|record_missing|dns_unavailable`, dependency/error/detail/checkedBy; FK cascade).
- `packages/schema/src/global/platform/inbound-webhook.ts`
  — `inbound_webhook_endpoints` (tenant org, optional project, enabled, auth_mode
  `hmac_sha256|bearer`, sealed `secret`/`previous_secret`, grace expiry/rotation timestamp, accepted
  event patterns, payload/rate bounds, optional `runbook_id` + trigger config, rowVersion) and
  `inbound_webhook_events` (endpoint FK cascade, org, event type, nullable partial-unique
  `(endpoint_id, idempotency_key)`, redacted bounded payload, bytes, status lifecycle
  `received|verified|duplicate|rejected|unmatched|triggered|trigger_failed|rate_limited`, matched
  runbook/run id, error, source IP, attempts/next_attempt_at/locked_until lease fields).
- `packages/schema/src/global/runtime/runbook.ts` — `RUNBOOK_TRIGGER_KINDS` and both CHECKs widened
  with `'webhook'`.

New migration specs:
`packages/schema/src/global/platform/audit-siem-sink-migration.spec.ts`,
`packages/schema/src/global/identity/access-review-extension-migration.spec.ts`,
`packages/schema/src/global/platform/status-page-admin-migration.spec.ts`,
`packages/schema/src/global/platform/status-custom-domain-migration.spec.ts`,
`packages/schema/src/global/platform/inbound-webhook-migration.spec.ts`.

## 2. What is real

### 2.1 Audit SIEM streaming/sinks (F1)

- New dedicated contract router `packages/contracts/bff/modules/audit-stream/audit-stream.ts`
  (`auditStreamContract`, OpenAPI prefix `/audit-stream`): `list`, `get`, `create`, `update`,
  `enable`, `disable`, `delete`, `test`, `rotateCredential`, `status` (checkpoints/lag/errors),
  `deliveries` (append-only attempt ledger). Read shapes never include a credential; create/rotate
  return the sealed credential once on the wire only.
- New BFF module `apps/api/tier/bff/src/modules/audit-stream/**`:
    - Sink kinds: HTTP(S) JSON `webhook` (HMAC headers + deterministic batch key), `splunk_hec`
      (`/services/collector/event` JSON events, `Authorization: Splunk <token>`), `syslog_tcp`
      (RFC5424 newline-delimited lines over TCP, optional TLS). Endpoint validation uses the platform
      SSRF guard (public addresses only, no userinfo/query/fragment; syslog `host:port`).
    - Credentials stored sealed via schema `encryptedText`; redacted from reads, audit rows, errors,
      delivery rows and logs; sanitized error text. Test connection performs a real transport request
      and maps unreachable/timeout → persisted failure + typed `sink_unreachable`, HTTP 401/403 →
      `sink_auth_failed` naming status, bad response → `sink_test_failed`; success is recorded only
      after a real acknowledgement.
    - Persisted per-sink/source checkpoint with worker lease (`FOR UPDATE SKIP LOCKED`), deterministic
      `batchKey` + `X-Audit-Siem-Batch-Key`/event ids (`source:id`), bounded batches, exponential
      backoff retry; checkpoint advances only after full batch acknowledgement and is preserved across
      disable/enable; delete cascades checkpoints/ledger and writes a bounded audit row. Delivery is
      documented at-least-once with deterministic dedupe keys; partial failure retries the same batch
      without advancing the cursor.
    - Internal explicit event reader (read-only) over `platform_audit_events` and `auth_audit_events`:
      org-scoped sinks only receive events provably attributed to the org (platform audit via project/
      service ownership or organization resource; auth audit via explicit `detail.organizationId`);
      unattributed events are excluded. Platform-scoped sinks (`organizationId=null`) are superAdmin
      managed.
    - Authz: every procedure `requireAuth` + platform role ceiling (`superAdmin|admin|operator|viewer`
      read; `superAdmin|admin` write/test/rotate) + one `accessRequired(PlatformAudit.can('read'|
'export'))`; identity organization memberships resolved server-side (fail closed) with typed
      `AuditSiemSinkForbiddenError`/hidden 404 cross-tenant; optimistic `rowVersion`.
    - Lifecycle worker `AuditSiemWorker` (`serviceLifecycle`, env `AUDIT_SIEM_WORKER_INTERVAL_MS`,
      default 15s, min 1s) claims due checkpoints, delivers batches and records attempt ledger rows;
      audit rows for create/update/enable/disable/delete/test/rotate use `recordQuietly`.
- Dashboard: `apps/dashboard/src/domains/audit-stream/**` (pure model/model.spec/copy/hooks/endpoints)
  and new route page `apps/dashboard/src/app/(app)/settings/audit-streams/{page.tsx,route.info.ts}`
  with `audit-streams-panel.tsx` showing sinks, one-time credential, enable/disable/test/delete,
  edit with rowVersion, status lag/errors/checkpoints and delivery ledger; all visible copy in `.ts`.
- CLI: `apps/cli/src/commands/client/audit-stream/{audit-stream.command,audit-stream.service}.ts`
  with `audit-stream sink list|test|enable|disable` (`--kind`, `--enabled`, `--row-version`,
  `--message`), structural `client.auditStream` calls, no credential printing, service spec.

### 2.2 Access-review reminder delivery + reviewer access (F2)

- New extension tables (0364) and contract router
  `packages/contracts/bff/modules/access-review/access-review.ts`
  (`accessReviewExtensionContract`): reminder settings get/update, assignments list/create/revoke,
  public reviewer token session/decide.
- BFF extension (`apps/api/tier/bff/src/modules/access-review/**` new
  `access-review.ports.ts`, `controllers/access-review-ext.controller.ts`,
  `repositories/access-review-extension.repository.ts`,
  `repositories/access-review-mail.repository.ts`,
  `services/access-review-extension.rules.ts`, `services/access-review-extension.service.ts`,
  `services/access-review-reminder.scheduler.ts`; additive modifications to existing
  `access-review.errors.ts`, `access-review.module.ts`, `services/access-review.service.ts`).
    - Reminder settings are org-scoped persisted defaults (`enabled:false`, 24h, max 5 until updated)
      with admin update + audit. `AccessReviewReminderScheduler` (`serviceLifecycle`, injectable clock,
      60s tick, batch 50, 5min lease) scans active campaigns for enabled settings, cadence windows and
      max cap; transactional lease claim (`FOR UPDATE`) + persisted state prevents duplicate sends
      across replicas; every attempt persists `access_review_reminder` (`sent|refused`) with
      dependency/reason and system actor audit rows.
    - Real mail delivery via feature-local `AccessReviewMailPort` live implementation over shared
      `resolveSmtpConfig`/`sendSmtpMail`; sends to live capable named reviewers' valid emails; payload
      is redacted (campaign id/name, due date, item counts, link; no grant snapshots, subject emails,
      secrets, tokens, notes). Refusals preserved: legacy `mail_transport_missing` when port absent
      (existing G08 tests preserved), `smtp_not_configured`, `smtp_delivery_failed`,
      `no_reviewer_recipients`, `identity_unavailable`; never records `sent` on failure.
      Manual `remind` now attempts real delivery when transport configured and keeps typed refusal
      behavior when unavailable.
    - Reviewer access tokens: admin creates assignment for a named campaign reviewer who is a live
      org member with owner/admin capability; token (`arv_` + 32 random bytes) returned once, SHA-256
      stored, 24–168h TTL default 48h, list/revoke redacted. Public credential routes
      (`publicAccess`+`accessPublic`) verify token hash (constant-time), expiry/revocation/campaign
      binding, live org membership/capability, campaign reviewer list; active overdue campaign locks
      decisions (`AccessReviewDueLockedError`), non-active campaigns read-only; own-item any decision
      refused (`AccessReviewSelfReviewError`) while existing session self-revoke behavior/error stays;
      shared decision state machine enforces applied/last-owner/role-note guards and records event.
    - Admin extension procedures: `requireAuth` + platform `superAdmin|admin` + single
      `accessRequired(AccessReview.can('export'))`; reviewer-token routes single `accessPublic` and
      explicit typed refusals (`invalid`, `expired`, `revoked`, scope/tenant mismatch, locked,
      self-review).
- Dashboard: new `apps/dashboard/src/domains/access-review/**` client/endpoints/hooks/copy/model +
  model.spec and components `reminder-settings-panel.tsx`, `reviewer-assignments-panel.tsx`,
  `reviewer-token-panel.tsx`; additive mount of reminder settings + assignments panels in existing
  `apps/dashboard/src/app/(app)/access/review/page.tsx` (no JSX literals; literal set unchanged).
  Public reviewer token page is a primary snippet (outside `(app)` AuthGate, see §3.8).

### 2.3 Status-page subscriber administration (F3)

- New tables (0365) and contract router `packages/contracts/bff/modules/status-page-admin/status-page-admin.ts`
  (`statusPageAdminContract`, `/status-page/admin/subscribers/*`): list (filtered/paginated, masked),
  get (last delivery), verify, remove/unsubscribe, resend confirmation, suppress, unsuppress.
- BFF extension in existing `apps/api/tier/bff/src/modules/status-page/**`
  (`controllers/status-page-admin.controller.ts`, `status-page-admin.errors.ts`,
  `status-page-admin.port.ts`, `status-page-admin.rules.ts`,
  `repositories/status-page-admin.repository.ts`, `services/status-page-admin.service.ts`;
  additive module registration + suppression enforcement in public subscribe/confirm/incident
  delivery loop). Every procedure `requireAuth` + one `accessDelegated`; service proves root via
  `ProjectReadsPort.effect.group.tree({})`, page belongs active `currentOrganizationId()` and
  subscriber belongs page; cross-root/cross-page/cross-tenant hidden typed not-found.
    - Redaction: repository selects explicit columns excluding token hashes; outputs masked email
      (`o***@domain`) / webhook origin only + SHA-256 `addressHash`, suppression fact/reason/actor;
      never raw tokens/hashes. Admin events append-only; explicit `recordQuietly` audit rows.
    - Lifecycle: verify marks confirmed (refused if suppressed), remove marks unsubscribed preserving
      delivery evidence, suppress/unsuppress upsert/delete suppression and audit, resend only for
      email: sends fresh confirmation over existing `StatusPageEmailPort` SMTP, and **only after
      successful delivery** rotates confirm token hash + 48h expiry, sets pending/clears timestamps,
      records delivery/admin event/audit. On SMTP missing/failure: records failed attempt + refused
      event, leaves token/status unchanged, returns typed `StatusPageAdminDeliveryUnavailableError`
      (`dependency: smtp`, manual path). Suppressed addresses refused for verify/resend and public
      subscribe/confirm/notification skipped when port wired; existing status-page tests pass.
- Dashboard: extended `apps/dashboard/src/domains/status-page/{endpoints,hooks,invalidations,model,model.spec}.ts`,
  new `admin-copy.ts`, and replaced `settings/status-page/_components/subscribers-panel.tsx` with
  real masked subscriber list/filter/lifecycle/suppression/refusal UI (all copy in `.ts`).

### 2.4 Status-page custom domains + ownership/TLS (F4)

- New tables (0366) and contract router `packages/contracts/bff/modules/status-domains/status-domains.ts`
  (`statusDomainsContract` at `/status-domains/*`): list/get/status/add/remove/verify/requestCertificate/
  installCertificate/history. Reads expose public challenge token + public X.509 metadata only; manual
  install accepts a public PEM chain as input and discards it (metadata only).
- New BFF module `apps/api/tier/bff/src/modules/status-domains/**`
  (`status-domains.errors.ts`, `status-domains.port.ts`, `status-domains.rules.ts`,
  `status-domains.module.ts`, `repositories/status-domains.repository.ts`,
  `services/status-domains.service.ts`, `services/status-domains.resolver.ts` live node:dns/promises
  with timeout, `services/status-domains.acme.ts` default unavailable solver,
  `controllers/status-domains.controller.ts`). Every procedure `requireAuth` + one `accessDelegated`;
  service proves root in caller's tree, page belongs active org, domain belongs page; cross-tenant
  negatives all procedures. Quiet audit rows for add/verify/remove/request/install.
    - Hostname canonicalization/validation: trim/lowercase, single trailing dot strip, `domainToASCII`
      punycode IDN, reject scheme/path/port/userinfo/query/fragment/IP/localhost/single-label/wildcard/
      underscore/invalid labels/over-length; globally unique hostname conflict typed without owner
      disclosure.
    - DNS ownership: public TXT (`_deployer-verify.<host>`) or CNAME challenge; verify performs real
      DNS lookup via injectable `DomainResolverPort`; matching value persists verified + lastVerifiedAt
        - attempt ledger; mismatch/missing/resolver failure persists failed attempt and returns typed
          refusal (`record_missing`, `record_mismatch`, `dns_unavailable` naming DNS dependency + manual
          path). No fake verified state.
    - TLS state machine: `requestCertificate` requires verified ownership, persists `requested`, calls
      injected `AcmeCertificateSolverPort`; no solver in build → persists `failed` + typed
      `acme_solver_unavailable` (dependency `acme-http-01-solver`, manual PEM path; H09 owns ACL
      HTTP-01 solver — inject an adapter when available). Solver result supports pending/issued/failed;
      issued certificates/metadata validated for public fields, SAN hostname match, validity window;
      manual `installCertificate` parses public X.509 PEM via shared `parseCertificateChain`, rejects
      private-key markers/blocks, malformed/expired/not-yet-valid/SAN-mismatched certs, stores metadata
      only. Derived view reports `issued|expiring|expired` (30-day renewal window) and renewal status;
      no private key/PEM persisted or returned.
- Dashboard: new `apps/dashboard/src/domains/status-domains/**` (client over contract, endpoints,
  hooks, model/model.spec, copy, `components/domains-panel.tsx`) mounted additively in
  `settings/status-page/page.tsx` (`<DomainsPanel rootId={rootId} />`), showing ownership challenge,
  verify, TLS state/expiry/errors, add/remove/manual install; no literals in TSX.
- Public host→status-page resolution/ingress/Traefik TLS assignment is out of this bundle (see blockers).

### 2.5 Generic inbound webhooks + runbook webhook trigger (F5)

- New tables (0367) + runtime trigger kind `webhook` in schema/contracts; new contract router
  `packages/contracts/bff/modules/webhooks/inbound-webhooks.ts` (`inboundWebhooksContract`:
  list/get/create/update/enable/disable/rotateSecret/delete/test/listEvents/getEvent; secrets
  returned once on create/rotate only, never in reads).
- Runtime changes (minimal): `packages/contracts/runtime/modules/automation.ts` adds `webhook` trigger
  kind/system dispatch/system trigger + optional organization assertion/dryRun; runtime
  `runbook.service.ts`/`runbook.rules.ts`/`runbook.controller.ts` validate webhook trigger config
  (`dedupeKey` etc), accept signed system trigger for `webhook` (actor `system:webhook-runner`),
  enforce org assertion, dryRun, active dedupe, disabled/wrong-kind refusals, and execute through
  existing runbook execution service/executor. Existing runbook tests extended.
- New BFF module `apps/api/tier/bff/src/modules/inbound-webhooks/**`:
    - Admin controller procedures all `requireAuth` + platform `superAdmin|admin` + one
      `accessDelegated`; tenant from `currentOrganizationId()`; cross-tenant hidden 404; optimistic
      rowVersion; runbook binding validated via runtime `runbook.get` (org match, enabled,
      triggerKind `webhook`; typed `InboundWebhookRunbookInvalidError` codes + manual path);
      audit rows via `recordQuietly` for create/update/enable/disable/rotate/delete/test and event
      outcomes. Endpoint test checks binding/probe state without fabricating runs.
    - Plain public receiver `POST /inbound-webhooks/:endpointId` (outside `/webhooks/*` because BFF
      edge `webhookProxyHandler` forwards every `/webhooks/*` POST to fleet before parsing). Endpoint
      id + shared secret is credential; 404 unknown/disabled (no org oracle), rawBody required (400
      if parser did not retain exact bytes), payload limit checked before parse (413), JSON object
      required (400), HMAC `x-deployer-timestamp` (±300s window) + `x-deployer-signature: sha256=<hex>`
      over `${timestamp}.${rawBody}` constant-time hidden/previous secret grace acceptance, or bearer
      (`Authorization: Bearer` / `x-webhook-secret`) with rotation grace; idempotency via
      `Idempotency-Key`/`x-idempotency-key`/body key with partial unique index (duplicate returns
      original event without re-trigger); persisted event inserted before processing with redacted
      bounded payload; sliding-minute rate limit using persisted events (429 + `rate_limited` row);
      event type match (`exact`/prefix `*`/`*`) => unmatched persisted 202 typed response; no runbook
      binding => `verified` 200; binding triggers runtime via signed system-actor claim
      (`PlatformSecret`, source `bff-inbound-webhooks`, aud runtime, trigger `webhook`, org assertion,
      deterministic dedupe key), persists `triggered` + run id or `trigger_failed` + bounded redacted
      error and returns 502 (no fake delivery). Runtime refusal propagates. Bounded persisted worker
      lifecycle (`InboundWebhookWorker`, env `INBOUND_WEBHOOK_WORKER_INTERVAL_MS`, default 30s, min 1s)
      claims due `received` rows with leases/attempts and settles stale/exhausted rows.
- Dashboard: new `apps/dashboard/src/domains/inbound-webhooks/**` model/model.spec/copy/endpoints/
  hooks/invalidations + new route page
  `apps/dashboard/src/app/(app)/settings/inbound-webhooks/{page.tsx,route.info.ts}` and
  `_components/endpoint-sheet.tsx` (endpoints list/create/edit/enable/disable/rotate secret once/
  test/delete, event ledger/status/error/runbook id, redacted payload); runbooks model/copy/editor
  updated for `webhook` trigger config/dedupeKey/approval; zero new TSX literals.

## 3. Shared-file integration snippets (NOT applied — primary-owned)

### 3.1 Schema barrels and ownership registry

`packages/schema/src/global/platform/index.ts` add:

```ts
export * from './audit-siem-sink'
export * from './status-page-admin'
export * from './status-custom-domain'
export * from './inbound-webhook'
```

`packages/schema/src/global/identity/index.ts` add:

```ts
export * from './access-review-extension'
```

`packages/schema/src/ownership/table-ownership.ts` inside `TABLE_OWNERSHIP` add:

```ts
    // H10 F1 – audit SIEM streaming
    audit_siem_sinks: 'bff',
    audit_siem_checkpoints: 'bff',
    audit_siem_deliveries: 'bff',
    // H10 F2 – access-review reminders / reviewer assignments
    access_review_reminder_settings: 'bff',
    access_review_reminder_state: 'bff',
    access_review_reviewer_assignments: 'bff',
    // H10 F3 – status-page subscriber administration
    status_page_subscriber_suppressions: 'bff',
    status_page_subscriber_admin_events: 'bff',
    // H10 F4 – status-page custom domains / verification ledger
    status_page_custom_domains: 'bff',
    status_page_domain_verifications: 'bff',
    // H10 F5 – generic inbound webhooks
    inbound_webhook_endpoints: 'bff',
    inbound_webhook_events: 'bff',
```

`packages/schema/package.json` (optional explicit entries; `./*` wildcard resolves source twins):
add entries for `./global/platform/audit-siem-sink`, `./global/platform/status-page-admin`,
`./global/platform/status-custom-domain`, `./global/platform/inbound-webhook`,
`./global/identity/access-review-extension` pointing at `./dist/types/...d.ts`,
`./dist/esm/...mjs`, `./dist/cjs/...js` following the existing platform entries.

### 3.2 BFF contract barrel

`packages/contracts/bff/index.ts`:

```ts
import { accessReviewExtensionContract } from './modules/access-review/access-review'
import { auditStreamContract } from './modules/audit-stream/audit-stream'
import { statusDomainsContract } from './modules/status-domains/status-domains'
import { statusPageAdminContract } from './modules/status-page-admin/status-page-admin'
import { inboundWebhooksContract } from './modules/webhooks/inbound-webhooks'
```

`BffContractShape` add:

```ts
auditStream: typeof auditStreamContract
accessReviewExtension: typeof accessReviewExtensionContract
statusPageAdmin: typeof statusPageAdminContract
statusDomains: typeof statusDomainsContract
inboundWebhooks: typeof inboundWebhooksContract
```

`export const bffContract: BffContractShape = oc.router({ ... })` add:

```ts
    auditStream: auditStreamContract,
    accessReviewExtension: accessReviewExtensionContract,
    statusPageAdmin: statusPageAdminContract,
    statusDomains: statusDomainsContract,
    inboundWebhooks: inboundWebhooksContract,
```

Star exports add:

```ts
export * from './modules/audit-stream/audit-stream'
export * from './modules/access-review/access-review'
export * from './modules/status-page-admin/status-page-admin'
export * from './modules/status-domains/status-domains'
export * from './modules/webhooks/inbound-webhooks'
```

Optional explicit `packages/contracts/bff/package.json` subpaths (wildcard `./*` already covers
source; add for declaration/build parity):

```json
        "./modules/audit-stream": {
            "types": "./dist/types/modules/audit-stream/audit-stream.d.ts",
            "import": "./modules/audit-stream/audit-stream.ts",
            "default": "./modules/audit-stream/audit-stream.ts"
        },
        "./modules/access-review/access-review": {
            "types": "./dist/types/modules/access-review/access-review.d.ts",
            "import": "./modules/access-review/access-review.ts",
            "default": "./modules/access-review/access-review.ts"
        },
        "./modules/status-page-admin/status-page-admin": {
            "types": "./dist/types/modules/status-page-admin/status-page-admin.d.ts",
            "import": "./modules/status-page-admin/status-page-admin.ts",
            "default": "./modules/status-page-admin/status-page-admin.ts"
        },
        "./modules/status-domains/status-domains": {
            "types": "./dist/types/modules/status-domains/status-domains.d.ts",
            "import": "./modules/status-domains/status-domains.ts",
            "default": "./modules/status-domains/status-domains.ts"
        },
        "./modules/webhooks/inbound-webhooks": {
            "types": "./dist/types/modules/webhooks/inbound-webhooks.d.ts",
            "import": "./modules/webhooks/inbound-webhooks.ts",
            "default": "./modules/webhooks/inbound-webhooks.ts"
        }
```

Runtime automation contract changes are already in `packages/contracts/runtime/modules/automation.ts`
(no runtime contract barrel edit needed; existing `export * from './modules/automation'` covers it).

### 3.3 BFF module registrations

`apps/api/tier/bff/src/bff.module.ts`:

```ts
import { AuditStreamModule } from './modules/audit-stream/audit-stream.module'
import { InboundWebhooksModule } from './modules/inbound-webhooks/inbound-webhooks.module'
import { StatusDomainsModule } from './modules/status-domains/status-domains.module'
```

Add to the `imports` array (beside `WebhooksModule`/`StatusPageModule`/`AccessReviewModule`):

```ts
        AuditStreamModule,
        StatusDomainsModule,
        InboundWebhooksModule,
```

No root registration edit for F2/F3: `AccessReviewModule` and `StatusPageModule` register their new
controllers/providers/lifecycles locally (already changed in those files). No root registration edit
for runbooks runtime changes (existing module/controller/service).

### 3.4 Raw-body capture for the inbound receiver

`apps/api/shared/src/core/modules/auth/middlewares/middlewares.ts` inside the `express.json({ verify:
... })` callback condition add:

```ts
                req.url?.startsWith('/inbound-webhooks/') ||
                req.headers['x-deployer-signature'] !== undefined ||
                req.headers['x-deployer-timestamp'] !== undefined ||
```

(Required for HMAC exact-bytes verification and bearer mode raw body; `/webhooks/*` remains owned by
the legacy fleet proxy.)

`apps/api/tier/bff/src/orpc/http-surface.spec.ts` `NON_CONTRACT_ROUTES` add:

```ts
    // Generic inbound webhook receiver (H10 F5): endpoint id + shared secret authenticate
    // the exact raw request bytes; no browser session or oRPC contract procedure.
    'POST /inbound-webhooks/{}',
```

### 3.5 Platform-audit mapper explicit/ignored paths

`apps/api/tier/bff/src/modules/platform-audit/platform-audit.mapper.ts`:

Add to `IGNORED` (public reviewer-token session is a POST credential read):

```ts
    /^\/access\/reviewer-access\/session$/,
```

Add inside `isExplicitlyRecorded` before `return false`:

```ts
// H10 F1 – audit SIEM sink mutations/tests/rotations self-record named rows.
if (
    (upper === 'POST' || upper === 'PATCH' || upper === 'DELETE') &&
    /^\/audit-stream\/sinks(?:\/[^/]+(?:\/(?:enable|disable|test|rotate-credential))?)?$/.test(
        normalized
    )
)
    return true
// H10 F2 – access-review reminder settings / assignments / reviewer decisions self-record.
if (upper === 'PUT' && normalized === '/access/review-reminder-settings')
    return true
if (
    upper === 'POST' &&
    /^\/access\/review\/[^/]+\/assignments$/.test(normalized)
)
    return true
if (
    upper === 'POST' &&
    /^\/access\/review\/[^/]+\/assignments\/[^/]+\/revoke$/.test(normalized)
)
    return true
if (
    upper === 'POST' &&
    /^\/access\/reviewer-access\/campaigns\/[^/]+\/items\/[^/]+\/decision$/.test(
        normalized
    )
)
    return true
// H10 F3 – status-page subscriber admin mutations self-record.
if (
    upper === 'POST' &&
    /^\/status-page\/admin\/subscribers\/[^/]+\/(?:verify|remove|resend|suppress|unsuppress)$/.test(
        normalized
    )
)
    return true
// H10 F4 – status-domain mutations self-record.
if (
    upper === 'POST' &&
    (normalized === '/status-domains/add' ||
        /^\/status-domains\/[^/]+\/(?:verify|certificate\/request|certificate\/install)$/.test(
            normalized
        ))
)
    return true
if (upper === 'DELETE' && /^\/status-domains\/[^/]+$/.test(normalized))
    return true
// H10 F5 – inbound webhook admin mutations/tests/rotations self-record.
if (
    (upper === 'POST' || upper === 'PATCH' || upper === 'DELETE') &&
    normalized.startsWith('/inbound-webhooks')
)
    return true
```

### 3.6 Dashboard route registry / settings-areas / public reviewer route

New route pages already exist for `/settings/audit-streams` and `/settings/inbound-webhooks`.
`apps/dashboard/src/routes/index.ts` (or regenerate declarative routes) add imports:

```ts
import * as SettingsAuditStreamsRoute from '@/app/(app)/settings/audit-streams/route.info'
import * as SettingsInboundWebhooksRoute from '@/app/(app)/settings/inbound-webhooks/route.info'
```

and route definitions:

```ts
export const SettingsAuditStreams = makeRoute(
    '/settings/audit-streams',
    { ...defaultInfo, ...SettingsAuditStreamsRoute.Route },
    {
        page: SettingsAuditStreamsRoute.page,
        layout: SettingsAuditStreamsRoute.layout,
    }
)
export const SettingsInboundWebhooks = makeRoute(
    '/settings/inbound-webhooks',
    { ...defaultInfo, ...SettingsInboundWebhooksRoute.Route },
    {
        page: SettingsInboundWebhooksRoute.page,
        layout: SettingsInboundWebhooksRoute.layout,
    }
)
```

`apps/dashboard/src/app/(app)/settings/settings-areas.ts` import `SettingsAuditStreams`,
`SettingsInboundWebhooks` from `@/routes` and add entries (icons already imported: `ShieldCheck`,
`Webhook`):

```ts
    {
        href: SettingsAuditStreams(),
        title: 'Audit streams',
        description:
            'Stream platform and authentication audit events to webhook, Splunk HEC or syslog sinks with persisted checkpoints, retries and delivery ledger.',
        icon: ShieldCheck,
        group: 'platform',
    },
    {
        href: SettingsInboundWebhooks(),
        title: 'Inbound webhooks',
        description:
            'Signed inbound endpoints, redacted event ledger and runbook webhook triggers.',
        icon: Webhook,
        group: 'platform',
    },
```

Optional nav deep links in `apps/dashboard/src/lib/nav/nav.ts` plus en/de catalog keys
(`deep.auditStreams` / `nav.inboundWebhooks` / `nav.inboundWebhooks.description`) if navigation
entries are desired.

Public reviewer token page (H10 F2; outside the `(app)` AuthGate so the assignment token is the
credential) — create `apps/dashboard/src/app/access/reviewer/page.tsx`:

```tsx
import { ReviewerTokenPanel } from '@/domains/access-review/components/reviewer-token-panel'

export default function AccessReviewerPage() {
    return <ReviewerTokenPanel />
}
```

and `apps/dashboard/src/app/access/reviewer/route.info.ts`:

```ts
import { z } from 'zod'

// Auto-generated flags — DO NOT EDIT
export const page = true
export const layout = false

export const Route = {
    name: 'AccessReviewer',
    params: z.object({}),
    search: z.looseObject({ review: z.string().optional() }),
}
```

(reviewer reminder links point to `/access/reviewer?review=<campaignId>`; the assignment token is
entered/shared separately and never stored in browser storage).

Dashboard literal allowlist: remove the 4 stale entries for
`apps/dashboard/src/app/(app)/settings/status-page/_components/subscribers-panel.tsx` (old
placeholder copy replaced by `admin-copy.ts`), then regenerate with
`bun --bun apps/dashboard/scripts/regen-literal-allowlist.ts` if needed. New TSX has zero unlisted
literals.

### 3.7 CLI registrations

`apps/cli/src/commands/client/client-commands.module.ts` import and add to providers:

```ts
import {
    AuditStreamCommand,
    AuditStreamSinkCommand,
    AuditStreamSinkListCommand,
    AuditStreamSinkTestCommand,
    AuditStreamSinkEnableCommand,
    AuditStreamSinkDisableCommand,
} from './audit-stream/audit-stream.command'
```

`apps/cli/src/client/client-services.module.ts`:

```ts
import { AuditStreamCommandService } from '../commands/client/audit-stream/audit-stream.service'

// providers
            {
                provide: AuditStreamCommandService,
                useClass: AuditStreamCommandService.live,
            },
// exports
            AuditStreamCommandService,
```

### 3.8 OpenAPI / SDK / docs / literal allowlist regeneration

Primary regenerates after applying snippets: BFF OpenAPI snapshot/SDK generated types+client/docs API
reference, runtime contract parity artifacts if affected, dashboard route registry + literal
allowlist, lockfile unchanged (no new deps). New/changed surface: BFF `auditStream.*`,
`accessReviewExtension.*`, `statusPageAdmin.*`, `statusDomains.*`, `inboundWebhooks.*`; runtime
`runbookTriggerKind`/system trigger `webhook` + optional org/dryRun; dashboard routes
`/settings/audit-streams`, `/settings/inbound-webhooks`, `/access/reviewer`.

## 4. Typed refusals, external dependencies, degraded paths

- **F1 audit SIEM**: `sink_unreachable` (bad gateway, dependency outbound network + manual path),
  `sink_auth_failed` (HTTP 401/403 + rotate credential path), `sink_test_failed` (other non-ack
  response/HEC error), `AuditSiemSinkNotFound`/`Forbidden`/`Invalid`/`NameTaken`/`Stale`. External
  dependencies: outbound network/DNS/collector endpoints; HEC token/signing secret; syslog TLS trust.
  Delivery is explicit at-least-once with persistent dedupe keys; failure never advances checkpoint
  or fakes delivery. Auth audit delivery reads identity-owned rows read-only with explicit
  `detail.organizationId` attribution (unattributed excluded).
- **F2 access review**: reminder refusals name `mail_transport_missing` (no mail port wired, legacy
  compatibility), `smtp_not_configured`, `smtp_delivery_failed`, `no_reviewer_recipients`,
  `identity_unavailable`; persisted refused row then typed `AccessReviewReminderUnavailableError`
  (`dependency_missing`) / scheduler outcome; never `sent` unless SMTP accepted. Reviewer token
  errors: `AccessReviewReviewerTokenInvalidError` (generic unauthorized for unknown/tenant mismatch),
  `Expired`, `Revoked`, `AssignmentScope`, `DueLocked` (active campaign overdue), `SelfReview`
  (own-item decision on token path), existing `SelfRevoke` preserved for session path, `StateError`
  for closed/non-active campaign decisions, last-owner/role-note/applied guards preserved. External:
  SMTP, identity member directory, mail link without origin (relative paths same as existing status
  page mail).
- **F3 status subscribers**: `StatusPageAdminDeliveryUnavailableError` (`status_page_confirmation_unavailable`,
  dependency `smtp`, manual path; failed delivery recorded without rotating token/status),
  `StatusPageAdminSubscriberSuppressedError` (`status_page_subscriber_suppressed`, conflict),
  `StatusPageAdminInvalidStateError`, `StatusPageAdminInvalidInputError`,
  `StatusPageAdminSubscriberNotFoundError` (cross-page/root/tenant hidden), public subscribe
  suppression refusal when port wired. External: SMTP transport; suppression blocks public
  subscribe/confirm/notification delivery.
- **F4 status domains**: DNS `record_missing`/`record_mismatch`/`dns_unavailable` persisted with
  append-only attempt ledger and typed `StatusDomainRecordRefusedError`/
  `StatusDomainDnsUnavailableError` naming DNS dependency + manual record path (real resolver pinned
  public DNS; no fake verified). TLS: no ACME HTTP-01 solver adapter in this worktree (H09 owns
  solver) → persisted failed state + `StatusDomainAcmeSolverUnavailableError`
  (`acme_solver_unavailable`, dependency `acme-http-01-solver`, manual public PEM install path);
  solver pending/failed/invalid/expired/SAN mismatch/private key all typed
  (`StatusDomainCertificateInvalidError` codes `certificate_invalid|private_key_rejected|
certificate_expired|not_yet_valid|certificate_hostname_mismatch`); no private key/PEM stored.
  **Degraded/out-of-scope**: public Host→status-page routing and Traefik TLS lane assignment are not
  implemented — requires ingress/platform-routes + dashboard host resolution shared paths; custom
  domain records/verification/cert metadata are persisted and available to wire later.
- **F5 inbound webhooks**: admin typed `InboundWebhookNotFoundError` (cross-tenant hidden),
  `EventNotFound`, `Invalid` (patterns/bounds/secret), `Stale` (rowVersion),
  `InboundWebhookRunbookInvalidError` codes `runbook_missing|runbook_disabled|
runbook_invalid_trigger|runbook_wrong_organization` + manual path,
  `InboundWebhookRunbookUnavailableError` (`inbound_webhook_runbook_unavailable`, dependency runtime
  runbooks/PlatformSecret, manual path). Receiver plain HTTP typed bodies: 404 unknown/disabled,
  400 raw-body unavailable/invalid JSON/idempotency/event type, 401 missing/bad HMAC or bearer or
  stale timestamp, 413 oversized payload, 202 unmatched/pending, 429 rate limited, 502 persisted
  `trigger_failed` (runtime refusal/disabled/missing/wrong-org/secret missing/unreachable), duplicate
  200 with original event idempotency. Worker settles stale received rows with lease/attempt cap; no
  fake run/delivery. External: runtime runbooks service + node `PlatformSecret`; raw-body edge
  middleware; legacy `/webhooks/*` proxy avoided via `/inbound-webhooks/{endpointId}`.

## 5. Validation actually run

All commands were targeted only; no `tsc`/`bun x tsc`, no builds, no install, no whole-workspace
vitest, no root-wide lint/format. SQL migrations are excluded from Bun formatting. Workers/manager
removed any temporary workspace-source vitest configs; workspace packages lack built `dist` in this
worktree (plain package-local schema/contract/CLI vitest resolution fails on unbuilt
`@deployer/auth`/`@deployer/orpc-utils`/`@deployer/provider-schema`; manager used a temporary
workspace-source alias config and deleted it).

Manager consolidated runs:

- `cd packages/schema && bun --bun vitest run --config ../../h10-vitest.tmp.mts src/global-migrations.spec.ts src/global/platform/audit-siem-sink-migration.spec.ts src/global/identity/access-review-extension-migration.spec.ts src/global/platform/status-page-admin-migration.spec.ts src/global/platform/status-custom-domain-migration.spec.ts src/global/platform/inbound-webhook-migration.spec.ts`
  → **6 files / 22 tests passed**.
- `cd packages/contracts/bff && bun --bun vitest run --config ../../../h10-vitest.tmp.mts modules/audit-stream/audit-stream.spec.ts modules/access-review/access-review.spec.ts modules/status-page-admin/status-page-admin.spec.ts modules/status-domains/status-domains.spec.ts modules/webhooks/inbound-webhooks.spec.ts`
  (manager temporary workspace-source alias config, deleted after validation) → **5 files / 24 tests passed**.
- `cd apps/api/tier/bff && bun --bun vitest run src/modules/audit-stream src/modules/access-review/services/access-review.service.spec.ts src/modules/access-review/services/access-review.rules.spec.ts src/modules/access-review/services/access-review-extension.service.spec.ts src/modules/access-review/services/access-review-reminder.scheduler.service.spec.ts src/modules/access-review/repositories/access-review-mail.repository.spec.ts src/modules/access-review/controllers/access-review-ext.controller.authz.spec.ts src/modules/status-page/services/status-page-admin.service.spec.ts src/modules/status-page/services/status-page.service.spec.ts src/modules/status-page/status-page.subscriptions.spec.ts src/modules/status-page/status-page.model.spec.ts src/modules/status-page/status-page.forwarding.spec.ts src/modules/status-page/repositories/status-page.repository.spec.ts src/modules/status-domains src/modules/inbound-webhooks`
  → **25 files / 260 tests passed**.
- `cd apps/api/tier/bff && bun --bun vitest run src/modules/inbound-webhooks/inbound-webhooks.module.spec.ts`
  → **1 file / 2 tests passed**.
- `cd apps/api/tier/runtime && bun --bun vitest run src/modules/automation/runbooks/runbook.rules.spec.ts src/modules/automation/runbooks/runbooks.module.spec.ts src/modules/automation/runbooks/services/runbook/runbook.service.spec.ts src/modules/automation/runbooks/runbook.handlers.spec.ts src/modules/automation/runbooks/services/runbook-executor/runbook-executor.service.spec.ts`
  → **5 files / 86 tests passed**.
- `cd apps/dashboard && bun --bun vitest run src/domains/audit-stream/model.spec.ts src/domains/status-domains/model.spec.ts src/domains/inbound-webhooks/model.spec.ts src/domains/access-review/model.spec.ts src/domains/access-extras/model.spec.ts src/domains/status-page/model.spec.ts src/domains/runbooks/model.spec.ts`
  → **7 files / 90 tests passed**.
- `cd apps/cli && bun --bun vitest run --config ../../h10-vitest.tmp.mts src/commands/client/audit-stream/audit-stream.service.spec.ts`
  → **1 file / 4 tests passed**.
- `cd packages/schema && bun check --no-script --no-follow-imports src/global/platform/audit-siem-sink.ts src/global/platform/status-page-admin.ts src/global/platform/status-custom-domain.ts src/global/platform/inbound-webhook.ts src/global/identity/access-review-extension.ts`
  → **✓ No type errors in 5 files**.

Additional worker-targeted runs:

- F1 worker: BFF audit-stream 5 files/27 tests; contract 4 tests; migration 3 tests; dashboard model 5 tests; CLI spec 4 tests.
- F2 worker: schema migration + global 2 files/7 tests; contract 6 tests; BFF 6 files/98 tests
  (existing G08 69 tests preserved including `mail_transport_missing` refusal); dashboard 2 files/36 tests.
- F3 worker: BFF status-page 6 files/53 tests; dashboard model 15 tests; contract 5 tests; schema
  migration pass; literal scan of new TSX `[]`.
- F4 worker: BFF 3 files/46 tests; dashboard model 5 tests; schema migration 4 tests; contract 5
  tests; literal scan `[]`.
- F5 worker: runtime 5 files/86 tests; BFF inbound 5 files/36 tests; schema 2 files/9 tests;
  dashboard 2 files/29 tests; contract 4 tests; literal scan `[]`.
- Formatting: `bun fmt <touched files>` on all TS/TSX files; SQL excluded (Bun formatter has no SQL
  parser). No whole-workspace checks/lint/build/tsc/install run.

## 6. Blockers / primary follow-ups

1. Apply §3 shared snippets in order: schema barrels/ownership → contracts barrel/subpaths →
   BFF module registrations → raw-body middleware + `http-surface.spec.ts` route allowlist →
   platform-audit mapper explicit/ignored paths → dashboard route registry/settings-areas/public
   reviewer page/literal allowlist → CLI registrations. Preserve concurrent H06/H07/H08 edits.
2. Regenerate BFF OpenAPI snapshot, SDK generated types/client/docs API reference, dashboard route
   registry, literal allowlist; add any desired en/de nav keys; verify BFF OpenAPI routes include
   `/audit-stream/*`, `/access/review-extension/*` (prefix metadata), `/status-page/admin/*`,
   `/status-domains/*`, `/inbound-webhooks/*`, and plain receiver allowlist.
3. Public reviewer page (`/access/reviewer`) and optional nav links are primary additions per §3.6.
4. Status-page custom-domain public Host→page routing/Traefik TLS lane assignment is out-of-scope
   (needs shared ingress/platform-routes work); records/verification/TLS metadata are persisted and
   ready to wire. H09 ACME HTTP-01 solver adapter can be injected into `AcmeCertificateSolverPort`
   when available; current default deliberately returns typed `acme_solver_unavailable` with manual
   PEM path.
5. Workspace packages have no built `dist` in this concurrent uncommitted worktree; schema/contract/CLI
   package-local vitest needs workspace-source alias config (deleted after manager validation) or
   rebuilt packages (primary should rebuild dependencies/regenerate before final typecheck).
   BFF/dashboard/runtime specs ran directly.
6. Audit/auth event org attribution limitation: audit event tables lack `organization_id`;
   org-scoped SIEM sinks only receive events attributable via project/service ownership (platform
   audit) or explicit `detail.organizationId` (auth audit); unattributed events are excluded. If
   product wants org streaming of all identity events, identity producer must stamp
   `organizationId`/read port added.
7. Reviewer reminder emails use relative links (consistent with existing status-page email path);
   configured public origin wiring is a separate shared mail/link concern.
8. Scoped `bun check --no-script --no-follow-imports` passed on the 5 new schema files; broader
   dashboard/BFF/contracts type check was not run before barrel snippets because generated contract
   namespace types are absent until §3.2 lands; primary should run scoped `bun check --no-script`
   after applying snippets and building workspace deps.

## 7. Commit plan

None — manager and workers never commit or push; primary integrates, validates, commits and pushes.
