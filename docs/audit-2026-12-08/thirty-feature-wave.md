# Thirty-feature product wave — 2026-12-09

Ten parallel workstreams landed on `rewrite-v3` after the ten-feature base (`4ce738119`).
Each bundle owned a disjoint file set; the primary wired the shared barrels, modules,
migrations and dashboards, then ran the full gates.

## What shipped

### 1. Enterprise identity

- SSO/OIDC providers with PKCE, discovery validation (SSRF-safe), sealed client
  secrets, exact email-domain routing, JIT accounts and group-claim → role mapping.
- SCIM 2.0 `/scim/v2` Users/Groups with hashed bearer tokens, idempotent create,
  deactivate-not-delete, and group → grant synchronisation.
- Transactional auth email: invitation outbox with retry and a delivery ledger;
  reset/verify/change-email templates through the same SMTP client; copy-link
  fallback retained.

### 2. Keys and secrets

- API keys carry a platform/project/environment scope, rotate with a dual-key
  overlap window, rename and soft-revoke. The role ceiling is re-checked on rotate.
- App secrets have generations: rotation keeps the previous value valid until the
  newest successful deployment, and reads resolve only the active generation.
- Secret scanning on environment writes (block or redact) and a `BuildLogSecretGuard`
  port for persisted build logs; legacy unmarked values are withheld on read.

### 3. Service model

- Service catalog with owner (from the ownership chain), health and declared
  dependency counts, plus dependency CRUD and cycle/deploy-order reporting.
- Environment placement (`group_service_environments`) is enforced by the runtime
  deploy path and the environment picker.
- `project_collaborators` backfilled into top-level group grants with a dual-write
  trigger and a documented reversible migration.

### 4. Release execution

- Multi-step canary/blue-green ramps (10 → 25 → 50 → 100) with health/metric gates,
  manual promote/abort, automatic rollback, implemented in both Docker and Swarm.
- Resolved server-side deploy dry-run: source ref, exact image digest, masked env,
  ports/routes, approval/freeze/scan verdicts and a diff against the live release;
  it writes nothing.
- Per-environment approver allow-lists, delegation, and eager
  `approval.requested`/`approval.expiring` notifications.

### 5. Data operations

- Managed-database backup drills: checksum verification, scratch restore, row
  probes, recorded result and a six-hourly scheduler.
- Pre-deploy snapshots and a mandatory-migration policy that abort before routing;
  the release records a restore pointer/rollback plan.
- Durable dump imports with a 30-minute budget, terminal ledger on interrupt,
  idempotency key and boot-time cleanup.

### 6. Monitoring and SLO

- Private-service probes through the node agent (Docker healthcheck, container-local
  HTTP, declared command), with per-environment health history.
- Availability, latency, deployment-success and deployment-p95 SLOs with 30-day
  error budgets and 1h/6h/24h burn rates; alerts on exhaustion/burn.
- `/platform-health` verdict screen over the existing BFF roll-up; SLO panel on
  `/metrics`.

### 7. Alerting control

- `alert_email` and project `emailRecipients` materialised as managed email
  channels with the existing ledger, cooldowns and SSRF/deadline rules.
- Per-user notification preferences: event subscriptions, minimum severity, quiet
  hours in an IANA zone (DST-correct) and hourly/daily digests.
- Maintenance windows (absolute or recurring) that suppress alerts and expose the
  release-side allow/queue/block decision.

### 8. Observability and reporting

- Requests SSE tail with filters, redaction-first bounded header/body capture and a
  detail drawer.
- Persisted per-replica container logs with service/deployment/environment labels,
  query filters, retention and “load older”, merged with the live tail.
- Scheduled report execution: period claim, CSV/PDF rendering, SMTP delivery and an
  idempotent delivery ledger.

### 9. Fleet and edge

- Reachability console: configured public address, live access point, probe-now and
  per-peer link path/state.
- Per-domain certificate state, issuer/subject, expiry, classified ACME/TLS/DNS
  failures and retry.
- Swarm secrets/configs create/rotate/mount/unmount with redacted reads and audit.

### 10. Developer platform

- CLI: cancel/retry/promote, approve/reject/approvals, release sets, previews,
  domains, databases, backups, access, audit, project/service create; installable
  bin and build.
- MCP: full read/write tool surface with two-phase writes, resources and prompts,
  backed by the SDK.
- SDK: publishable package, generated API reference (516 operations, 46
  namespaces), docs guides, publish workflow and `docs:api:check`.

## Validation

- Fresh-Postgres migration replay: all 125 global migrations applied in directory
  order, including 0103–0110.
- Quality ratchet: green (0 known-red tasks) at `58d4c16fd`.
- Test ratchet: green (0 known-red tasks) at `7ebef78b0`.
- Workspace suites: runtime 2,235; BFF 659; identity 436; project 840; fleet 1,013;
  node-agent 642; shared 1,569; dashboard 1,540; auth 580; CLI 40; MCP 45; SDK 36.
- Abort-signal gate: green; new promise lifts use `fromAbortable`.
- Contract errors / implementations / surface parity / DI / module claims: green.
- Push protection and the `secrets` job: green after de-literalising fake tokens.

## Residual gaps

- API-key scope is recorded, displayed and rotated, but request-time enforcement
  for project/environment scope still needs the auth-context seam in `packages/auth`.
- Maintenance windows suppress alerts and expose a release decision; the runtime
  deploy path does not consume it yet (freeze windows still gate releases).
- SSO provider edits require an API restart because Better Auth resolves providers at
  init; the UI states this.
- The SDK/CLI images depend on the workspace contract packages. Publishing outside
  the monorepo needs those packages published to the same registry (or a bundled
  build).
- The local `vendor/` checkout is gitignored; the lockfile is generated without it so
  a clean CI checkout can run a frozen install. Local root gates should be run with
  `vendor/` temporarily moved aside when Turbo resolves workspaces.
