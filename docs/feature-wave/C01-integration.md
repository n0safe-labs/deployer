# C01 — Access enforcement (integration)

Bundle C01 of the C-wave roadmap: default-deny access gate, scoped grants/role
templates, effective-access explain/simulate. Three managers' workers landed in
disjoint paths; this file is the **only** set of shared-file edits the primary
must apply. Nothing here was committed.

- Migration slots: **0149, 0150, 0151** only.
- New schema tables: `authz_grant_conditions`, `authz_role_templates`,
  `authz_decisions` (all writer: **identity**).
- No changes to dashboard nav, app modules, root package, `bun.lock`, or
  `packages/contracts/**/index.ts` are required by this bundle. The snippets
  below are the complete shared-file delta.

## 1. Schema barrel

**No `packages/nest/schema/src/global/identity/index.ts` edit is needed.**
`authz.ts` re-exports the three new modules at its bottom, and the existing
`export * from './authz'` reaches them:

```ts
// packages/nest/schema/src/global/identity/authz.ts (already applied)
export * from './authz-grant-conditions'
export * from './authz-role-templates'
export * from './authz-decisions'
```

Build the schema package before any consumer type-check (its `exports` point at
`dist/`, so a stale build hides the new tables):

```bash
cd packages/nest/schema && bun run build
```

## 2. Table ownership (`packages/nest/schema/src/ownership/table-ownership.ts`)

Not applied (outside the bundle's ownership). Add next to the existing authz
block in `TABLE_OWNERSHIP`:

```ts
    authz_epoch: 'identity',
    authz_roles: 'identity',
    authz_grants: 'identity',
    authz_policies: 'identity',
    authz_grant_conditions: 'identity',
    authz_role_templates: 'identity',
    authz_decisions: 'identity',
```

And in `AUTHZ_TABLES`, after `authz_policies`:

```ts
    { table: 'authz_grant_conditions', writer: 'identity' },
    { table: 'authz_role_templates', writer: 'identity' },
    { table: 'authz_decisions', writer: 'identity' },
```

Until this lands, `table-ownership.spec.ts` reports the three new tables as
unclaimed (expected integration failure, not a runtime failure).

## 3. `AUTHZ_MODE` in the access policy

The mode resolver lives in `@deployer/nest-effect` (`access-mode.ts`): only
`shadow | enforce`, production defaults to `enforce`, `AUTHZ_MODE=off` can no
longer disable the gate. Wire it in
`apps/api/shared/src/core/authz/access-policy.ts`:

```ts
// (a) replace the existing `@deployer/nest-effect` import with:
import {
    accessModeFromEnv,
    recordDecisionEvent,
    scopeCapabilityStore,
    type ScopeCapabilitySource,
} from '@deployer/nest-effect'

// (b) replace the doc comment + mode block at the top of accessPolicy():
export function accessPolicy(): AuthzOptions {
    // `AUTHZ_MODE=shadow|enforce` (case-insensitive); production defaults to `enforce`, everything else to `shadow`, and
    // `off` no longer disables the gate: it falls back to the environment default and the reason says so.
    const resolved = accessModeFromEnv()
    const raw = process.env.AUTHZ_MODE?.trim().toLowerCase()
    if (raw !== undefined && raw !== '' && raw !== 'shadow' && raw !== 'enforce') {
        console.warn(`[authz] ${resolved.reason}`)
    } else {
        console.debug(`[authz] mode ${resolved.mode} (${resolved.reason})`)
    }
    const mode: AuthzMode = resolved.mode

    return {
        // …unchanged…
    }

// (c) inside `onDecision`, immediately after `recordShadowDecision(event)`:
            // The oRPC gate's own path (a procedure with no access middleware) joins the same bounded decision log.
            recordDecisionEvent(event)
```

Behaviour note: `authzFromEnv()` can no longer return `null` (the mode is never
`off`), so the gate is always installed — shadow (log-only) outside production,
enforce in production. If an operator still needs a hard `off` for one release,
keep it explicitly (not recommended):

```ts
const mode: AuthzMode =
    process.env.AUTHZ_MODE?.trim().toLowerCase() === 'off'
        ? 'off'
        : resolved.mode
```

## 4. Decision log

Two layers landed:

- `packages/nest/effect/src/access/decision-log.ts`: bounded (500-entry ring),
  redacted (actor id hashed, reasons scrubbed, scope ids truncated) entry for
  every gate decision, including the **403 a shadow request would have returned**
  (`wouldStatus: 403`, `enforced: false`).
- `authz_decisions` + identity's `RoleRepository.appendDecisions`: the persisted
  log written by `role.explain` (newest 5 000 rows, pruned in the insert
  transaction). It is read back by `role.decisions` / `access.decisionLog`.
  **It records explain/preview decisions, not live gate requests** (`mode` is
  `shadow`, `enforced` is `false`). The live gate decisions are the bounded
  in-process ring in the access package; the dashboard copy says so explicitly.

No persisted sink is installed for the **gate** by default: the package owns no
database. If the primary wants gate decisions in `authz_decisions`, install a
sink at the composition root (the identity writer is the only `authz_decisions`
writer; a shared-process sink must call a service endpoint, not write directly):

```ts
import {
    setDecisionLogSink,
    type AccessDecisionEntry,
} from '@deployer/nest-effect'

/** Optional: route gate decisions to a persisted writer. Nothing is installed by default. */
setDecisionLogSink((entry: AccessDecisionEntry) => {
    // e.g. a bounded, fire-and-forget call to identity; never block the request and never throw.
})
```

Degraded path: without this sink the gate's log is the bounded in-process ring
(exposed by `accessDecisionLog()`); the persisted table covers the explain
drawer. Both are redacted; neither stores raw credentials.

## 5. Checks job (`scripts/check-access-requirements.ts`)

The script audits every `apps/api/**/src/**/*controller.ts` source without
constructing it: each `@Implement(...)` method must call **exactly one** of
`accessRequired`, `accessPublic`, `accessDelegated`, `accessSelf`,
`accessDeferred` (or `anyOf` as one declaration). Missing and ambiguous
declarations fail; a visible 9-controller `LEGACY_UNDECLARED` ledger names the
current debt and fails when it goes stale. `--strict` fails on every finding.

Root `package.json` (insert after `check:dashboard-polling:test`):

```json
        "check:access-requirements": "bun --bun scripts/check-access-requirements.ts",
```

`.github/workflows/ci.yml`, `checks:` job, `scripts:` block (insert one line):

```yaml
check:dashboard-polling
check:dashboard-polling:test
check:access-requirements
```

Run it locally with `bun run check:access-requirements` (exit 0 today: 1 592
served procedures, 0 ambiguous, 71 legacy in the ledger). `--strict` is the
target once the other bundles declare their edges.

## 6. Migrations

Apply in slot order after `0148`. The timestamps are `08:00/08:10/08:20` so the three sort before other bundles' `09:xx` slots (the migrator sorts directory names, not slot numbers):

| Slot | File                                         | What                                                                  |
| ---- | -------------------------------------------- | --------------------------------------------------------------------- |
| 0149 | `20261213080000_0149_authz_grant_conditions` | typed condition sibling, expiry partial index, live-role unique index |
| 0150 | `20261213081000_0150_authz_role_templates`   | role templates seeded from `SYSTEM_ROLES_TABLE`                       |
| 0151 | `20261213082000_0151_authz_decisions`        | bounded decision log                                                  |

0149 references `authz_grants` (FK) and must run before the condition writer is
used. The runtime migrator reads the directory; no journal entry is written,
matching 0148. A pre-existing database with duplicate live role grants will fail
the 0149 unique index — the writer revokes before insert, so this is a refusal
of hand-inserted duplicates, not a normal upgrade path.

## 7. Contracts and screens

- Identity routes (already in `roleContract`): `role.templates`,
  `role.templateDiff`, `role.explain`, `role.simulate`, `role.decisions`; the
  existing `role.assign` body now carries `effect`, `expiresAt`, typed
  `condition`, `reason`.
- BFF routes (already in `accessContract`): `access.roles.templates`,
  `access.roles.templateDiff`, `access.effective`, `access.simulate`,
  `access.decisionLog`; `access.roles.assign` carries the same grant fields.
- `packages/contracts/bff/index.ts` and both app-contract copies need **no
  edit**: they already route `accessContract`/`roleContract`; new procedures
  flow through.
- Dashboard: the existing `/access/roles` route gained the template picker,
  diff panel, effective-access/simulate preview panel and the decision log.
  No nav or layout edit is required or allowed.

`simulate` is read-only by construction: `applied: false` is a literal in the
contract, the service writes no grant/audit/epoch/decision row, and the BFF
does not invalidate the access query cache.

## 8. Documentation follow-up (not part of the code gate)

- Add the five BFF routes to `docs/ORPC-TYPE-CONTRACTS.md` (contracts
  `AGENTS.md` step 4).
- Update `docs/architecture/access-requirements.md` and the roadmap §10 table
  with the `check:access-requirements` gate and the `AUTHZ_MODE` default.

## 9. Honest degradation

- `ip` / `environment` conditions cannot be evaluated by the explain/simulate
  preview (no request facts). The answer is a typed refusal
  (`condition requires request facts (ip)`), never an optimistic allow.
- The decision log is a bounded sample: 500 in-process entries and 5 000
  persisted rows. It is not a long-term audit trail; `auth_audit_events` is.
- The status audit's ledger covers nine controllers outside this bundle
  (`identity-sso`, `fleet.enrollment`, `orchestrator.*`, `runtime.build-servers`,
  `runtime.preview-gateway`, `runtime.kubernetes-clusters`). Until those
  declare, `--strict` fails and the default check reports them as explicit
  debt. A missing declaration never silently allows.
- Simulate refuses a hypothetical allow the actor could not grant (subset/rank),
  so the preview cannot promise an escalation the write path would deny.

## 10. Validation

Commands were run sequentially, one workspace at a time. Pre-requisite builds
(the packages' `exports` point at `dist/`):

```bash
cd packages/nest/schema && bun run build            # ok, 129 files
cd packages/nest/effect && bun run build            # ok, 34 files
cd packages/contracts/identity && bun run build     # ok, 54 files
cd packages/contracts/bff && bun run build          # ok, 82 files
```

| Check                                                                      | Result                                                                       |
| -------------------------------------------------------------------------- | ---------------------------------------------------------------------------- |
| `cd packages/nest/effect && bun check --no-script`                         | pass — no type errors (52 files)                                             |
| `cd packages/nest/effect && bun --bun x vitest run src/access`             | pass — 5 files, **110 tests**                                                |
| `cd apps/api/tier/identity && bun check --no-script`                       | pass — no type errors (377 files)                                            |
| `cd apps/api/tier/identity && bun --bun x vitest run src/modules/role`     | pass — 7 files, **80 tests**                                                 |
| `cd apps/api/tier/bff && bun check src/modules/access`                     | pass — no type errors (46 files)                                             |
| `cd apps/api/tier/bff && bun --bun x vitest run src/modules/access`        | pass — 7 files, **70 tests**                                                 |
| `cd apps/dashboard && bun check 'src/app/(app)/access' src/domains/access` | pass — no type errors (144 files)                                            |
| `cd apps/dashboard && bun --bun x vitest run src/domains/access`           | pass — 6 files, **68 tests**                                                 |
| `bun scripts/check-access-requirements.ts`                                 | pass — 1 597 procedures, 1 526 declared, **0 ambiguous**, 71 explicit legacy |
| `bun fmt --check` on every touched path                                    | pass in all four workspaces                                                  |

Whole-workspace gates for `bff` and `dashboard` are **red for other bundles**
in the shared working tree, not C01:

- `apps/api/tier/bff` full `bun check --no-script`: errors only in
  `upgrade/**`, `backups/**`, `inbox/**`, `notifications/**` (C03/C04
  in-flight); zero in `src/modules/access/**`. The C01 path is clean via the
  scoped check above.
- `apps/dashboard` full `bun check --no-script`: errors only in
  `settings/integrations/notifications/**`, `domains/backups/**`,
  `domains/upgrade/**`; zero in `(app)/access/**` or `domains/access/**`. The
  C01 path is clean via the scoped check above.
- `packages/nest/schema` full `bun --bun x vitest run src/ownership`: **one
  expected failure** — `authz_decisions`, `authz_grant_conditions`,
  `authz_role_templates` are unclaimed until §2 is applied. Type-check passes.

### Known non-blocking exceptions

- `packages/nest/effect/src/authz.ts` gained only an optional
  `wouldStatus?: 200 | 403` on `DecisionEvent`; every existing producer still
  compiles. This is the only file outside `access/**` the bundle touched.
- The `AUTHZ_MODE` default is **not active in this tree until §3 is applied**:
  the shared `accessPolicy()` still parses the old `off|shadow|enforce` and
  defaults to `off`. The middlewares and the parser are ready; the snippet is
  the switch.
- The CI script line (§5) is not wired until the primary applies it. The script
  itself passes, and `--strict` fails on today's 71 legacy procedures as
  designed.
