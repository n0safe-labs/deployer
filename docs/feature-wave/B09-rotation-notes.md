# B09 — scheduled secret rotation + leases: integration notes

Branch `rewrite-v3`. Workstream B09, feature 2. Everything below is either an
**integration snippet** for a file this workstream does not own, or a record of
a deliberate degraded path. The rotation code itself lives under
`apps/api/tier/runtime/src/modules/automation/rotation/**`.

## 1. What shipped

- **Policies** — target kind (`environment_variable`, `managed_database_user`,
  `api_key`, `provider_credential`), interval, lease TTL, enabled/status, next
  due, last outcome, unsupported reason, optimistic `row_version`.
- **Leases** — issued on every successful rotation with
  `expires_at = now + lease_ttl_seconds` (or `now + interval_seconds` when the
  TTL is `0`). The previous live lease is superseded, expired leases are swept,
  and a policy whose newest lease expired without a replacement is counted as
  stale.
- **Leader-safe scheduler** — one conditional `UPDATE` on
  `secret_rotation_state` grants a 3-tick lease to exactly one replica. A peer
  that loses does nothing. `last_success_at` (never `last_tick_at`) is the only
  freshness proof; an expired lease or a success older than the grace is
  `stale`.
- **Run ledger** — `running → succeeded | failed | unsupported | skipped`.
  Failures retry on a bounded exponential backoff (1 min → 6 h) recorded in
  `detail.retryAt`; unsupported is terminal and clears `next_rotation_at`.
- **Alerts** — a rotation-specific env-configured webhook using the same HMAC
  scheme as `OperatorWebhookNotifier`, plus `health`/`state` through the
  contract. Notification results are recorded in the run detail (`notified`).
- **Adapters** — project env-var rotation, identity API-key rotation, managed
  database password rotation through `docker exec`, and provider credentials
  reported unsupported.
- **One-time reveal** — an API-key lease seals the replacement in
  `credential_ciphertext` (the `encryptedText` codec). Reveal is
  `superAdmin`/`admin`, writes an audit run row, and refuses a second reveal.

## 2. Tables and columns

Migration slot: **`20261210171000_0144_secret_rotation_leases` only**.
The SQL is hand-written and idempotent; `db:global:generate` was not run.

| Table                      | Columns                                                                                                                                                                                                                                                                                                                                                                                            |
| -------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `secret_rotation_policies` | `id` uuid pk, `organization_id` text, `name` text, `target_kind` text check, `target_ref` jsonb, `interval_seconds` int, `lease_ttl_seconds` int default 0, `status` text check (`active`/`paused`/`unsupported`), `enabled` bool default true, `last_rotated_at`, `next_rotation_at`, `last_outcome`, `unsupported_reason`, `created_by`, `created_at`, `updated_at`, `row_version` int default 1 |
| `secret_leases`            | `id` uuid pk, `policy_id` uuid FK cascade, `organization_id` text, `target_kind` text, `target_ref` jsonb, `status` text check (`active`/`expired`/`revoked`/`rotation_failed`), `issued_at`, `expires_at`, `rotated_at`, `revoked_at`, `last_error`, `credential_ciphertext` text (encrypted codec), `revealed_at` timestamptz, `created_at`                                                      |
| `secret_rotation_runs`     | `id` uuid pk, `policy_id` uuid FK cascade, `lease_id` uuid FK set null, `status` text check (`running`/`succeeded`/`failed`/`unsupported`/`skipped`), `attempt` int default 1, `started_at`, `finished_at`, `error`, `detail` jsonb default `{}`, `created_at`                                                                                                                                     |
| `secret_rotation_state`    | `id` text pk (single row `default`), `lease_owner` text, `lease_expires_at` timestamptz, `last_tick_at`, `last_success_at`, `last_error`, `updated_at`                                                                                                                                                                                                                                             |

Indexes: `secret_rotation_policies_due_idx (status, next_rotation_at)`,
`secret_rotation_policies_target_idx (target_kind)`,
`secret_leases_policy_expires_idx (policy_id, expires_at)`,
`secret_leases_status_idx (status)`,
`secret_rotation_runs_policy_created_idx (policy_id, created_at)`.
The migration seeds `secret_rotation_state ('default')` with
`ON CONFLICT DO NOTHING`.

## 3. Schema barrel + ownership (apply TOGETHER)

`packages/nest/schema/src/global/runtime/index.ts` — add:

```ts
export * from './secret-rotation'
```

`packages/nest/schema/src/ownership/table-ownership.ts` — add to the **runtime**
section, after `service_schedule_runs`:

```ts
    // B09: scheduled secret rotation — policies, the credential leases they
    // issue, the run ledger, and the single scheduler-state row. The runtime is
    // the only writer; the system calls to project/identity are contract calls.
    secret_rotation_policies: 'runtime',
    secret_leases: 'runtime',
    secret_rotation_runs: 'runtime',
    secret_rotation_state: 'runtime',
```

**Do these two edits in the same change.** The ownership spec reads the schema
through the barrel: adding the barrel line without the claims fails, and adding
the claims without the barrel fails the "claims no table the schema does not
declare" test. Until both land, the tables are imported by subpath only
(`@deployer/nest-schema/global/runtime/secret-rotation`) and are intentionally
not claimed.

## 4. Runtime contract barrel

`packages/contracts/runtime/index.ts`:

```ts
export * from './modules/secret-rotation'
```

```ts
import { secretRotationContract } from './modules/secret-rotation'
```

Add to the `runtimeContract` annotation and router object:

```ts
secretRotation: typeof secretRotationContract
```

```ts
    secretRotation: secretRotationContract,
```

The BFF composes screens, not services; when a rotation screen is built it
should bind `secretRotationContract` through its own delegation module (the same
way the webhooks/storage screens bind one runtime contract), not re-export the
whole runtime surface.

## 5. App module registration

`apps/api/tier/runtime/src/app.module.ts`:

```ts
import { AutomationModule } from './modules/automation/automation.module'
```

```ts
        AutomationModule,
```

Place it beside `SchedulesModule` in the `imports` array. `AutomationModule`
imports `RunbooksModule` (workstream A) and `RotationModule` (this feature); the
runtime root needs no other registration.

`RotationModule` already imports `DatabaseModule`, `CoreDockerModule`,
`EnvModule` and `ServiceClientModule.forRoot()`, provides `RuntimeDb`, and
registers the scheduler loop with `SECRET_ROTATION_LOOP` + `EffectHost`. No
change to `apps/api/tier/runtime/src/core/database/**`, `deployment/**`,
`database/**` or `schedules/**` is required.

## 6. Project contract + controller (applied)

Already registered in the owning files:

- `packages/contracts/project/modules/project/environment-variables/rotate-scheduled.ts`
  (new): `projectRotateEnvironmentVariableScheduledContract`, path
  `/projects/{id}/environments/{environmentId}/variables/{variableId}/rotate-scheduled`,
  body `{ retirePrevious?: boolean }`, output `{ variableId, rotatedAt, key }`.
- `packages/contracts/project/modules/project/environment-variables/index.ts`:
  `export * from './rotate-scheduled'`.
- `packages/contracts/project/modules/project/index.ts`: imported and mounted as
  `rotateEnvironmentVariableScheduled` in `projectContract`.
- `apps/api/tier/project/src/modules/project/controllers/project.controller.ts`:
  `@Implement(projectContract.rotateEnvironmentVariableScheduled)` with
  `requireSystemActor('project')`.
- `apps/api/tier/project/src/modules/project/services/environment-variable.service.ts`:
  `rotateScheduled(...)` skips `assertProjectAccess`, keeps
  `requireEnvironment` + secret/immutability checks, generates a 32-byte
  base64url value server-side, calls `store.rotate` with `retirePrevious`, and
  records scan findings. It returns only `{ variableId, rotatedAt, key }`.

## 7. Identity contract + controller (applied)

- `packages/contracts/identity/modules/api-key/crud.ts`:
  `apiKeyRotateScheduledContract`, path
  `/api-keys/{id}/rotate-scheduled`, output
  `{ apiKey, key, rotated }` (the key material is returned exactly once).
- `packages/contracts/identity/modules/api-key/index.ts`: mounted as
  `rotateScheduled` in `apiKeyContract`.
- `apps/api/tier/identity/src/modules/api-key/api-key.controller.ts`:
  `@Implement(apiKeyRotateScheduledContract)` with
  `requireSystemActor('identity')`.
- `apps/api/tier/identity/src/modules/api-key/api-key.service.ts`:
  `rotateScheduled(id)` bypasses step-up, keeps the revoked/expired/legacy-role
  checks, re-validates the key's role (it must still exist and grant only known
  permissions), mints the replacement with the same scope/role, and audits as
  `actorId: 'system:secret-rotation'`.
- `apps/api/tier/identity/src/modules/api-key/api-key.repository.ts`:
  `findForRotation(id)` and `updateCredentialsForRotation(id, patch)` are the
  tenant-scoped, owner-less reads/writes the system call needs.

## 8. Environment

| Variable                         | Default              | Meaning                                                         |
| -------------------------------- | -------------------- | --------------------------------------------------------------- |
| `SECRET_ROTATION_TICK_MS`        | `30000` (min `5000`) | Scheduler tick. The lease TTL is 3 ticks.                       |
| `DEPLOYER_NOTIFY_WEBHOOK_URL`    | unset                | Reused operator relay; unset disables alerts.                   |
| `DEPLOYER_NOTIFY_WEBHOOK_SECRET` | unset                | HMAC key for `x-deployer-signature: sha256=<timestamp>.<body>`. |

## 9. Adapter matrix

| Target kind             | Path                                                                                                           | Outcome                                                                                                                                                                                  |
| ----------------------- | -------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `environment_variable`  | `ServiceClient.clientForWithHeaders('project', …)` → project `rotate-scheduled`                                | Real. Project generates and stores the value; the wire carries no secret.                                                                                                                |
| `api_key`               | `clientForWithHeaders('identity', …)` → identity `rotate-scheduled`                                            | Real. The returned key is sealed into `secret_leases.credential_ciphertext`; reveal once.                                                                                                |
| `managed_database_user` | `docker.exec.run(container, …)` on the managed DB's swarm task; `ALTER ROLE`/`ALTER USER`/`changeUserPassword` | Real for `postgres`, `mysql`, `mariadb`, `mongodb`. Redis is `unsupported`. The new password is 24 random bytes as hex; an existing base64url password is still accepted for a rollback. |
| `provider_credential`   | none                                                                                                           | Typed `unsupported`: policy status `unsupported`, `next_rotation_at` cleared, no retry.                                                                                                  |

### Why the peer client is `clientForWithHeaders`, not `systemActorClientFor`

The peer repositories are tenant-scoped (`currentOrganizationId()`), and a
scheduled call has no browser session. `systemActorClientFor` carries only the
signed claim, so a non-default tenant's variable/key would be missed or the
default tenant's row touched. The adapter mints the same
`signSystemActorClaim` token and passes **both** headers through the supported
generic client:

```ts
headers = {
    [SYSTEM_ACTOR_HEADER]: token, // x-deployer-system-actor
    [ACTIVE_ORGANIZATION_HEADER]: policy.organizationId, // x-organization-id
}
```

`targets/rotation-peer.contracts.ts` declares the two peer procedures locally
because the runtime package does not depend on `project-contracts` /
`identity-contracts`. If those workspace dependencies are added to
`apps/api/tier/runtime/package.json` (and the lockfile), delete that file and
import `projectContract` / `apiKeyContract` instead. The paths and bodies are
byte-for-byte equal to the owning contracts.

## 10. Health semantics

`GET /secret-rotation/health`:

- `never_ran` — no tick has succeeded and no lease has ever been taken; also the
  first cycle while a live, unexpired lease exists.
- `healthy` — `last_success_at` is within `graceSeconds` (120 s) and the lease
  is not expired.
- `stale` — the lease expired, or the last success is older than the grace. A
  transition into stale rings the operator webhook once; the transition back to
  healthy rings `secret-rotation.recovered` once.

`overduePolicies` counts active+enabled policies whose `next_rotation_at` has
passed; `stalePolicies` counts policies whose newest lease is `expired` and past
its expiry with no replacement.

## 11. Degraded paths (explicit)

- **Provider credentials**: no rotation API is called. The policy is terminal
  `unsupported` with a reason; it never retries. An operator rotates at the
  provider and creates a new policy.
- **Redis managed databases**: no in-place user-password rotation; the adapter
  reports `unsupported` with the engine name, never a fake success.
- **Managed database redeploy**: `ALTER USER` changes the engine's password
  immediately, but running services keep the old value in their environment.
  They pick up the new one on their next redeploy. `detail.redeployRequired` is
  `true`. If the sealed column write fails after a successful `ALTER`, the
  adapter attempts to restore the old password; a failed restore is stated in
  the run error, and the operator must reconcile manually.
- **Managed database exec availability**: a database with no running swarm task
  is a `failed` run ("start it and retry"), not a success.
- **API-key seal**: the only sealing helper is the `encryptedText` column codec.
  If the lease insert fails after identity minted the key, the run is `failed`
  and the error says the replacement must be revoked — the platform cannot
  recover material it failed to store. There is no plaintext fallback.
- **Webhook**: an unreachable/disabled webhook is recorded as `notified: false`
  in the run detail and never fails the rotation. Delivery is one attempt plus
  one 5xx retry, matching the existing operator relay.
- **Policy delete**: the service revokes every lease first, then deletes the
  policy. The FK cascade removes its runs/leases with it; an operator who needs
  the history should pause (`enabled: false`) instead of deleting.
- **Leader loss**: the lease is Postgres state, not an advisory lock. A hung
  leader blocks new work until its 3-tick lease expires; health reports `stale`
  as soon as the lease is past its expiry. If **every** replica is down, nothing
  evaluates health and no webhook can fire; the BFF's `secretRotation.health`
  read is the external check an operator alerting rule should poll.
- **Scheduler isolation**: a failed/unsupported policy never aborts the tick or
  the other due policies. Each policy is one run per tick.
- **First cycle**: a fresh install reports `never_ran` until the first tick
  completes; this is not an incident and does not alert.

## 12. Validation performed

| Command                                                                                                                       | Result                    |
| ----------------------------------------------------------------------------------------------------------------------------- | ------------------------- |
| `cd apps/api/tier/runtime && bun --bun vitest run src/modules/automation/rotation`                                            | 3 files / 31 tests passed |
| `cd apps/api/tier/project && bun --bun vitest run src/modules/project/services/environment-variable-rotate-scheduled.spec.ts` | 1 file / 4 tests passed   |
| `cd apps/api/tier/identity && bun --bun vitest run src/modules/api-key/api-key.rotate-scheduled.spec.ts`                      | 1 file / 5 tests passed   |
| `cd apps/api/tier/identity && bun --bun vitest run src/modules/api-key src/route-guards.spec.ts`                              | 5 files / 29 tests passed |
| `cd apps/api/tier/project && bun --bun vitest run src/modules/project/controllers/project.controller.spec.ts`                 | 1 file / 46 tests passed  |

No `bun check`, `tsc`, `eslint`, turbo or full-suite run was performed by this
worker; the manager runs the full gates after all workstreams land.

## 13. Out-of-scope edits and follow-ups

- No edit to `apps/api/tier/*/src/app.module.ts`, `bff.module.ts`, the schema or
  contract barrels, `table-ownership.ts`, root `package.json` / `bun.lock` /
  `turbo.json`, `infra/**` or any dashboard file.
- `apps/api/tier/runtime/package.json` still lacks `@deployer/project-contracts`
  and `@deployer/identity-contracts`; that is why the peer contracts are local
  (§9). Adding those dependencies is an integration decision.
- The runtime contract barrel must gain the `secretRotation` namespace (§4)
  before the BFF can bind a rotation screen.
- The schema barrel + ownership claims must land together (§3), or the
  ownership spec fails in one direction or the other.
