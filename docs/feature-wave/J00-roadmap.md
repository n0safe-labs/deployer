# J-wave — 100 next big features, hardening and enhancements toward the finished product

J-wave follows the merged I-wave (PR #46) and Proof critical fixes (PR #47) on
`rewrite-v3` at `32c3d3b1b`. It is run with the **multi-worktree PR wave**
workflow (see `/Users/mathis/.config/opencode/skills/multi-worktree-pr-wave` and
the `worktree-manager`, `pr-watcher-manager`, `pr-conflict-fixer` agents).

## Execution model

- Integration branch: **`jwave`** (base `origin/rewrite-v3`).
- Ten bundles **J01–J10**, ten real features/refactors/enhancements each = **100**.
- One manager per bundle, each in its own worktree/branch cut from `jwave`
  (`/Users/mathis/.local/share/opencode/worktree/j01` … `j10`), with its own PR
  against `jwave`.
- Managers may launch `explore`/`general` workers; they own their branch and PR.
  Overlapping files across worktrees are allowed.
- A **`pr-watcher-manager`** watches all ten PRs, merges green PRs, and launches
  **`pr-conflict-fixer`** workers with the full conflicting PR context; fixers
  inspect both sides before editing/refactoring/deleting, validate, commit, push.
- Primary verifies the integrated `jwave` branch with full gates and opens/merges
  the final PR to `rewrite-v3`.

## Rules

- Real persisted/effectful behavior or typed refusals naming dependency/manual
  path; never fake success, never fabricate healthy/empty/clean.
- Tenant/project scope from authenticated context; negative cross-tenant tests
  for new reads/mutations. Every new controller has exactly one access middleware.
- No raw `tsc`/`eslint`/`bunx tsc`; targeted workspace commands only
  (`bun run lint`, `bun run type-check`, targeted `vitest`; `bun fmt <files>`).
  No root build/turbo/install inside managers.
- No new dependencies unless existing catalog covers it; no generated artifact
  hand edits — report regeneration needs in PR/ledger.
- Do not overwrite unrelated work; if overlapping a shared generated/shared
  integration file, keep the change minimal and document it for the watcher.
- No new schema tables/migrations unless essential; if essential reserve a slot
  in `J00-integration-ledger.md` and coordinate via PR watcher.

## Bundles (10 × 10 = 100)

### J01 — Runtime data, DB lifecycle, PITR & secrets

1. Harden `managed-database-non-docker.repository` tenant/project predicates on every query + negative cross-tenant tests.
2. Add pagination/limit validation and deterministic ordering to `platform-pitr.repository` + tests.
3. Make `platform-pitr-config.port` config reads idempotent/race-safe with typed failure tests.
4. Expired platform secret bindings filter + reaper cursor/lease coverage in `runtime-app.platform-secret-bindings.repository` tests.
5. Enforce one-time step-up proof resourceRef binding in `runtime-app.secret-write` + replay tests.
6. Harden `database-operation.repository.acquireDrillLease` conflict/idempotency path against the 0311 partial index.
7. Fix backup schedule DST/timezone boundary handling in `database-backup` + tests.
8. Add retry classification/idempotency guard to database connection delivery writer.
9. Bound `managed-database-non-docker` reconcile worker batch size and lease expiry edge cases.
10. Harden database operation reaper heartbeat/lease renewal boundaries + tests.

### J02 — Runtime deployment, runners & observability

1. Smoke HTTP transport timeout boundary + typed failure tests.
2. Smoke script adapter output truncation/size guard + tests.
3. Traffic shadow sample percent strict 0..100 validation + typed refusal tests.
4. Traffic shadow repository upsert conflict/idempotency and tenant isolation tests.
5. SLO rollback evaluator rejects zero/negative/overflow windows + tests.
6. SLO rollback worker lease fencing and retry edge tests.
7. Deployment queue dead-letter replay idempotency guard + tests.
8. Canary step plan max stages/weight-sum validation fix + tests.
9. OTLP trace retention prune worker batch limit/cursor/lease hardening.
10. Runtime log-tail bounded line/byte truncation safety + tests.

### J03 — Fleet, cluster, DR & island mode

1. Drift reconciliation policy interval/window bounds + typed errors/tests.
2. Island mode empty/corrupt roster -> unknown and last-good refusal mapping tests.
3. Last-good ingress atomic write durability (fsync/rename) hardening + tests.
4. DR manifest expiry/clock-skew validation edge cases + tests.
5. DR recovery kit threshold/share validation hardening tests.
6. DR shard placement replication factor/peer bounds validation.
7. Cluster setup signed join-code expiry/revocation race tests.
8. Schema compatibility migration-id parser strictness (14 digits/timestamp) tests.
9. Failover execution preflight unavailable-dependency typed refusal coverage.
10. Mesh gateway DNS publish cleanup/rollback on partial failure + tests.

### J04 — BFF, contracts, SDK & MCP

1. Map DR/island/SLO typed refusal codes cleanly in BFF delegation.
2. BFF managed backup destinations tenant-scope negative tests.
3. BFF non-Docker database lifecycle tenant/project access tests.
4. BFF runtime deployment status pagination/cursor validation tests.
5. BFF SSE fanout heartbeat cadence/cleanup tests.
6. BFF OpenAPI snapshot operation-count/hash guard test.
7. SDK generator large-buffer formatter regression check/test.
8. SDK client Retry-After parsing bounds/date validation.
9. MCP runtime tools approval-binding/redaction tests.
10. Contract request validation tests for build-members/island/drift schemas.

### J05 — Dashboard, UI, a11y & i18n

1. Settings → Cluster form validation/error-state tests and fixes.
2. Offline outbox model idempotency-key masking/redaction tests.
3. Command palette focus trap + focus restore fix/tests.
4. Live log-tail pause buffer bound fix/tests.
5. Backups table stable keys/pagination/empty-state tests.
6. ACME order sheet validation/error mapping fix/tests.
7. Cluster setup join-code preview input validation tests.
8. Game-day drills status badge/refusal rendering tests.
9. Design-token/a11y regression checks for changed screens.
10. German/English i18n parity + J-wave labels.

### J06 — Node-agent, engine broker & isolation

1. Engine broker grant expiry pruning + tests.
2. Engine broker request payload-size bounds validation tests.
3. Last-good ingress corrupt-file quarantine/atomic handling + tests.
4. Exec-session store redaction pattern expansion + tests.
5. Runtime admin job lease fencing boundary tests.
6. Runtime secret-write step-up scope/proof replay guard tests.
7. Platform-secret-binding resolver expiry filtering tests.
8. Node egress default-deny readback enforcement tests.
9. Roster replicated-setting signature/key-id validation edge tests.
10. Build worker attestation signer key-id/public-key validation tests.

### J07 — Orchestrator, provisioning & upgrade

1. Tier replica rolling-update health/parallelism boundary tests/fixes.
2. Provisioner engine-broker topology policy validation (safe defaults) + tests.
3. Canary upgrade soak timer/rollback bound fixes/tests.
4. Upgrade schema-compatibility CLI manifest/flag precedence tests.
5. Setup wizard `previewJoinCode` Promise contract regression test.
6. Provisioner env parsing defaults/bounds for new wave flags tests.
7. Setup session stale-session cleanup bound tests.
8. Bootstrap orchestrator migration advisory-lock retry/backoff tests.
9. Canary abort/rollback ordering idempotency tests.
10. Release manifest resolver error codes/whitespace validation tests.

### J08 — Schema, migrations, tooling & CI

1. Migration 0311 immutable helper idempotency/spec test.
2. Expand/contract gate detects dropped index/loss patterns + tests.
3. Table-ownership registry completeness tests for shared readers.
4. Schema barrel/subpath export drift spec/fix.
5. OpenAPI snapshot format/check compatibility test.
6. Protocol coverage report generation/threshold check test.
7. Docs catalogue `escapeCell` backslash/pipe escaping tests.
8. Quality-ratchet baseline/lint mismatch documentation check.
9. Test-ratchet serial retry determinism/exit reporting fix/test.
10. Worktree dependency bootstrap script + tests/docs.

### J09 — Security, authz, audit & tenant scope

1. Cross-tenant tests for non-Docker DB lifecycle + platform bindings.
2. Approval denial audit organization attribution fallback tests.
3. JIT elevation grant expiry clock-skew boundary tests.
4. Guardrail shadow/enforce decision-log redaction tests.
5. MCP action-bound approval expiry validation tests.
6. SIEM sink filter organization equality/escape tests.
7. Audit stream cursor tamper/negative validation tests.
8. Platform secret binding step-up `resourceRef` mismatch tests.
9. Node exec-session kill switch enforcement tests.
10. API key rotation scheduled idempotency/conflict tests.

### J10 — Docs, DX, performance & testing

1. J-wave roadmap + integration ledger (this document and `J00-integration-ledger.md`).
2. DR manual recovery runbook link/alias verification test.
3. Upgrade schema-gate runbook truth/documentation update.
4. README quickstart env-table consistency check.
5. PR conflict triage helper script (`scripts/pr-conflict-triage.ts`) + tests.
6. Query-cost guard test for new paginated runtime/database lists.
7. Contract-surface spec coverage for J-wave additions.
8. Deterministic clock test helper for new specs.
9. Batch-size/cursor limit audit + tests for new endpoints.
10. CI/workflow doc check for multi-worktree PR wave + helper tests.

## Definition of done

Every bundle lands real code/tests (or docs/scripts where assigned), validates
with targeted checks, commits on its worktree branch, pushes and opens a PR to
`jwave`. Watcher merges green PRs and conflict fixers resolve overlapping
changes with rationale. Primary runs full gates on integrated `jwave` and merges
the final wave PR to `rewrite-v3`.
