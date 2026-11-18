# Environment truth: approval gate and variables

Two facts about `environments` that the audit found half-wired
(`docs/audit-2026-10-25/wave-4/AUDIT.md` P1-14). This page records the decisions so the
next change does not re-derive them.

## 1. `requireApproval` is a column on `environments`

**Decision: the environment carries its own approval gate. No template join.**

Why:

- A deploy names an *environment*, not a template. The runtime already read
  `environment.requireApproval` (`deployment.service.triggerDeployment`), and the
  repository mapped it from `environments.securitySettings` — a column that only
  exists on `environment_templates`. The value was always `undefined`, so approval
  held only for the legacy `production` *name*.
- `template_id` is nullable and `ON DELETE SET NULL`, so a template join cannot be
  the source of a protection flag — deleting a template would silently drop it.
- `environments.rules` already holds the other per-environment rules; the gate
  belongs beside them.

Column: `environments.require_approval boolean NOT NULL DEFAULT false`
(migration `0051_environment_require_approval`). Environments that were created from a
template with `security_settings.requireApproval = true` are backfilled to `true`;
`environment_templates.security_settings` stays as template metadata and is no longer
read by the deploy path.

Read path: `deployment.repository.findEnvironmentById` → `DeployEnvironmentTarget.requiresApproval`
→ `approvalGuard.require(userId, 'deployment:create', 'deployment.create', [serviceId])`,
consumed before anything is queued. The legacy `production` name still requires approval
regardless of the column.

Write path: `createEnvironment` / `updateEnvironment` (and `cloneEnvironment`, which
copies it — the clone manifest promises "deployment rules").

## 2. Environment variables resolve project → environment → service

Table: `environment_variables` (encrypted at rest via `encryptedText`), unique per
`(environment_id, key)`. Until now it had no contract, so nothing wrote it and nothing
read it.

| Layer | Stored in | Source label |
|---|---|---|
| project defaults | `projects.settings.defaultEnvironmentVariables` | `project` |
| environment | `environment_variables` rows | `environment` |
| service | `services.environmentVariables` | `service` |

Precedence is the table order, **last wins**. The resolver is the pure function
`resolveEnvironmentVariables` in
`apps/api/tier/project/src/modules/project/domain/environment-variable-resolution.ts`;
every returned row names the layer that won, so the editor can answer "why does `qa`
differ from `production`?" without re-deriving the order.

### Secret handling

- `isSecret` rows are encrypted at rest unconditionally (the codec does not depend on
  the flag) and are **never** serialized: a read returns `value: null` with
  `hasValue: true`. The resolver masks them too, in every layer.
- An update that omits `value` keeps the stored one — the UI never holds a secret's
  plaintext, so it cannot echo it back.
- Revealing a secret is a separate step-up action (wave-3 secret UX), never a side
  effect of a list.

## 3. Rules with no runtime reader (known, deliberate)

The deploy path reads `requireApproval` only. These `environments.rules` fields are
stored and displayed but **nothing in the runtime consumes them** — a UI control for
them is not a working feature until a consumer exists:

`deploymentStrategy`, `healthGate`, `trafficPolicy.*`, `replicas.*`, `startupMode`,
`profiles`, `autoDeployEnabled`.

`replicas` has no consumer because service deploys execute through the Docker runner
(one container) and the swarm path reads replica counts from the compose file, not from
runtime configuration. Wiring it means changing a runner, not this module.
