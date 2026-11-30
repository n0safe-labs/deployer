# 26 — Capability paths: every feature, more than one way, fully configurable

The deployer must run *any* business's release model, not just the one it was built against. The
rule for every capability is therefore:

1. **A declared lane** — typed, validated, diffed, explainable. This is what the console shows and
   what `manifest.plan` reports.
2. **A raw lane** — an escape hatch for the exact config the typed lane does not model yet (a raw
   Traefik middleware, a compose file, a command, a plugin). It is still validated for the things
   that break a deploy (conflicts, unknown keys, missing secrets), and never silently overrides a
   declared field.
3. **A delegated lane** — the business keeps owning that concern outside the platform (external
   secret manager, external cron, external ingress/tunnel, external build). The deployer stores the
   reference and the intent, and verifies presence; it does not pretend to own the value.

All three lanes converge on **one resolved artifact** per deploy. That is what makes "more than one
way" safe: the impact diff, the health gate, rollback and audit compare the artifact, not the source
of the configuration.

Today's gaps (see `25-affluences-parity.md`) are each a missing lane, not a missing product.

## 1. The configuration ladder

One resolver, every capability:

```
enforced (any level) > environment overlay (scoped beats unscoped)
                     > service > group default > project default > registry default
```

- Every stored value carries `sourceLabel` / `sourceLevelId`; reads return provenance, not just a
  value.
- `enforced` at a level locks the key for everything below it; the API refuses a write that tries to
  loosen it, and says which level holds it.
- Environment overlays key on `env_kind` (stable / preview / ephemeral) **and** on a specific
  environment, so `production` can differ from another stable environment.
- A key that a business never sets must still have a working default; a key with no consumer is
  refused at registration time (the integrity check that already guards the settings registry).

New surfaces are added as **registry entries**, not as branches in the runtime:

| Surface | Existing | To add |
|---|---|---|
| settings | `specs.ts` (32 keys), `resolve.ts`, `validate.ts` | schedule, secrets, scrape, L4, notification keys |
| middleware | `MIDDLEWARE_KINDS` (now 17) | plugin-provided kinds |
| runners | `runtime-runner-registry` | `schedule`, delegated k8s/nomad |
| providers | `container-registry`, git hosts | secret stores, scrape backends |

## 2. Compute: service type × runner kind

Two orthogonal axes, so every workload shape is expressible without a new special case:

- **type** — `application`, `compose`, `sub-services`, `database`, `worker`, `static`,
  `kubernetes`, `nomad`.
- **runner kind** — `service`, `function`, `job`, `schedule`, `daemon`, `static` (already declared
  in `component.schema.ts`).

Lanes:

- **Declared**: type + kind + image/command + replicas + limits + probes + placement.
- **Raw**: a compose file (compose/sub-services), a custom command/entrypoint, a Dockerfile, or a
  plain image. Same runner, no special path.
- **Delegated**: `kubernetes` / `nomad` types name an external workload; the platform owns the
  release intent and status, the cluster owns execution. Webhook-triggered external jobs are the
  same lane with a different executor.

Better than necessary: placement (`node.labels`, spread), rolling/recreate/blue-green/canary,
restart policy, grace period, health gate per environment, and a per-environment `replicas`
min/max that clamps rather than replaces.

## 3. Schedules: the first missing lane

The vocabulary exists (`runner.kind: 'schedule'` with `schedule`, `timezone`, `scheduleOverlap`,
`jobRetries`, `jobTimeoutSeconds`, `jobTtlSeconds`); nothing persists or executes it. Design:

- **Declared**: a schedule is a property of a component — cron or interval, timezone, overlap
  (`skip` / `allow` / `replace`), timeout, retries, TTL, concurrency cap, and a command. Stored in a
  `service_schedules` table; history rows reuse `deployments`/`deployment_runs`.
- **Raw**: "run this one-shot container now" and "run at this instant" use the same executor; a cron
  string is syntax, not a separate runtime.
- **Delegated**: an external scheduler (k8s CronJob, Argo, Temporal, the business's own cron) calls
  a signed trigger URL `POST /services/:id/schedules/:name/trigger`. The platform records the run,
  enforces overlap, and reports failures in the inbox. It does not need to own the clock.
- **Portable**: interval (`every: 5m`), cron with timezone, and "on event" (webhook/queue) are all
  the same schedule record with a different trigger, so a business that cannot use cron still has a
  path.

Better than necessary: manual **run now**, dry-run (render the container, do not start), run history
with exit code and duration, overlap policy enforced server-side (not by hoping the clock is slow),
catch-up policy after downtime, and a notification on failure. A missed run is visible as a missed
run, not as an absent row.

## 4. Images and releases: four ways to pin a version

- **Per-environment image override** — `services` stays the shape, the environment overlay names the
  image/tag. This is the Affluences model and the missing field (54 of 95 paired services differ
  between stages).
- **Digest promotion** — build once, promote the immutable digest; the environment never names a tag.
- **Tag pattern** — watch a registry repository for `^release-` and deploy the highest match; for
  businesses whose CI owns versioning.
- **External push** — CI posts the digest (webhook) and the platform deploys it.

All four end in the same artifact: `image`, `digest`, `source` (build / registry / bundle / push).
The impact diff always reports **digest changes**, because a moved tag is invisible otherwise. A
floating tag is allowed only if the environment says so (`allowFloatingTags`), and the refusal names
the rule.

## 5. Configuration and secrets: four lanes, one snapshot

- **Literal** — a value in the service or environment.
- **Ladder** — a reference to a project/group/environment variable, resolved by the same ladder.
- **Platform secret** — sealed at rest, masked on read, `sync: false` in manifests.
- **External secret** — a `secretRef` to a provider (GCP Secret Manager first, then Vault, AWS,
  Azure), resolved **at deploy** into the encrypted snapshot, with an `exists` check at save time.

Additional lanes that businesses ask for and that cost little once the port exists: whole-store
injection (`envFrom`), file-mounted secrets, and version-pinned refs (`secret://gsm/prod/db#3`).

Better than necessary: a missing key fails the plan **before** a container starts, the error names
the key and the provider; rotation is a redeploy with a diff; the snapshot never contains a value
that the caller did not ask to resolve; and `explain` shows where each key came from without showing
its value.

## 6. Networking: typed, raw, delegated, and L4

Four lanes, deliberately:

- **Typed ingress** — definitions → chains → routes, 17 middleware kinds, exact Traefik render,
  deny-by-default on any invalid middleware in the chain.
- **Raw Traefik** — the per-service `traefikConfig` / template tables, for the object the typed lane
  does not model. The compiler refuses a raw key that collides with a declared one, so the raw lane
  cannot shadow the typed lane.
- **Delegated** — an external tunnel/LB (Cloudflare Tunnel, a customer's own ingress). The platform
  allocates the hostname and DNS record, marks the route `external`, and reports reachability; it
  does not claim to render a router it does not own.
- **L4** — TCP/UDP routers with the same route/middleware object, so a UDP collector is not a
  second-class citizen.

Middleware extensibility is the proof the pattern works: adding four kinds
(`redirectRegex`, `replacePathRegex`, `addPrefix`, `buffering`) was four registry entries with
schemas, cross-field rules, exact render and tests — no compiler change. Done in this slice.

### Middleware configuration surface (implemented in `packages/capabilities`)

Every kind is configurable, not just selectable. The pieces and the exact semantics:

- **The kind owns its contract.** `listMiddlewareKinds()` returns, per kind: `id`, `label`,
  `phase`, `secret`, Traefik key, and `configSchema` — a JSON Schema generated from the same zod
  object that validates writes. A form is generated from it, so adding a kind adds its fields with
  no UI code and no second schema to drift.
- **A definition stores a base config; values store deltas.** `middleware_values` rows are scoped
  `global` / `group` / `service`, optionally per `env_kind`, with an `enforced` flag.
  `resolveMiddlewareValue()` applies the ladder in order and returns the effective config,
  per-key provenance (`sources`), the keys held by enforcement, and the writes that lost to it
  (`suppressed`) — so the console can explain a refusal instead of showing a stale value.
- **Deltas merge, they do not replace.** Objects merge key by key (`headers` can add one header
  without dropping the rest), arrays and scalars replace, `null` removes a key. The compiler uses
  the same merge for chain-entry overrides, so an override of one header no longer silently drops
  the others.
- **Enforcement is per key and directional.** A key set by an `enforced` row cannot be changed by a
  more specific row; the blocked row is reported. A less specific enforced row still beats a more
  specific free one, which is what "enforced" has to mean.
- **Refusal is the default.** Unknown kind, unknown chain, disabled definition, invalid config, or
  a config that cannot render all refuse the route with the offending key and message; nothing is
  published half-configured.
- **Checked against real input.** `tools/affluences-parity/check-middlewares.ts` takes the 25
  middlewares of the Affluences repository (headers, rate limit, strip prefix, redirect/replace
  regex, add prefix, buffering), validates and renders each through the registry: **25/25 rendered,
  0 refused**.

- **Preview and publish share one computation.** `previewMiddleware()` resolves every definition at
  its own scope, validates the effective config, and returns the rendered Traefik object with
  provenance and refusals. A global definition reads only global values — that is what "shared"
  means — while a service definition reads global + the service's group + the service, and the
  environment row wins inside that scope.

### The API surface (fleet tier, implemented)

Ten procedures under `ingress`, guarded by `ingress:read` / `ingress:write` plus an operator role:

| Procedure | Route | Rule |
|---|---|---|
| `ingress.kinds` | `GET /ingress/kinds` | the catalogue plus each kind's JSON Schema |
| `ingress.listMiddleware` | `GET /ingress/middlewares` | definitions with scope, config, etag |
| `ingress.getMiddleware` | `GET /ingress/middlewares/:id` | 404 names the id |
| `ingress.createMiddleware` | `POST /ingress/middlewares` | kind must exist, config must validate, name unique per scope |
| `ingress.updateMiddleware` | `PUT /ingress/middlewares/:id` | `rowVersion` etag; a stale write is 409 with the read version |
| `ingress.deleteMiddleware` | `DELETE /ingress/middlewares/:id` | refused while a chain entry uses it |
| `ingress.listValues` | `GET /ingress/middlewares/:id/values` | every scope/env delta |
| `ingress.upsertValue` | `POST /ingress/middlewares/:id/values` | upsert by `(scope, env)`; the merged config is validated |
| `ingress.deleteValue` | `DELETE /ingress/middlewares/:id/values/:valueId` | scoped to its definition |
| `ingress.preview` | `POST /ingress/preview` | the same resolution and render the compiler uses |
| `ingress.chains.list/get` | `GET /ingress/chains`, `GET /ingress/chains/:id` | ordered entries, etag |
| `ingress.chains.create/update/remove` | `POST`, `PUT`, `DELETE /ingress/chains[/:id]` | entries replace in order; a definition appears once; delete cascades entries |
| `ingress.chains.preview` | `POST /ingress/chains/:id/preview` | renders the chain in order with entry overrides and per-entry refusals |
| `ingress.routes.*` | `GET/POST/PUT/DELETE /ingress/routes[/:id]` | operator routes: matcher (hosts, path, methods, headers), target, chains, TLS, split (weights sum to 100), etag |
| `ingress.compiled` | `GET /ingress/compiled?envKind=` | the active document, its snapshot id and hash |
| `ingress.publish` | `POST /ingress/publish` | compiles every enabled route + resolved middleware and swaps the active snapshot; any compile error refuses the whole publish |
| `ingress.snapshots` | `GET /ingress/snapshots?envKind=&limit=` | the ledger, newest first, with the active flag |
| `ingress.rollback` | `POST /ingress/rollback` | makes an earlier snapshot active again, in one transaction |

The dashboard reaches the same ten procedures through the BFF under `/ingress/*` (the BFF owns the
session and delegates `ingress:read`/`ingress:write` to the fleet on the caller's credentials), and
the console page lives at `/network/middlewares`: definitions list, schema-generated form per kind,
scoped value rows with an `enforced` switch, the preview panel, and a chains section (ordered
entries, per-entry override JSON, chain preview). The form is generated from
`configSchema`, so a new kind gains its fields with no editor change.

Verified live on the dev stack: `GET /ingress/kinds` answers 401 (not 404) on both the fleet and the
BFF with no session, and `/network/middlewares` compiles and returns 200.

The engine path is complete: definitions → values ladder → chains → routes → `compileIngress` →
content-addressed snapshot → active document, with rollback swapping the active row in one
transaction. Publishing refuses the whole document on any invalid middleware or route rather than
emitting a partial one.

Still missing: the console screens for routes and publish/rollback (the API and the page for
middleware/chains exist), and consuming the active document at the edge. Today the fleet stores the
snapshot; the Traefik publisher that reads it is unchanged.

Open decision (next slice): a service-scoped value on a *global* definition. Today it is ignored by
design (the resolver is given the definition's scope), so a business tunes a middleware per service
by creating a service-scoped definition. The alternative is one middleware instance per (definition, route) with
content-addressed names, which supports per-route tuning of a shared definition at the cost of more
objects in the published document. The current rule is deterministic and keeps shared names; the
upgrade is additive.

## 7. Storage, data and files

- **Managed volume** — size, persistence, backup schedule, retention, restore.
- **Bind mount** — host path for a business that owns the disk.
- **Config file** — a managed file (config content + mount path + read-only), replacing the
  ConfigMap gap found in the import.
- **External** — an object store or NFS reference (URI + credential ref), never proxied.

## 8. Observability

- **Health** — http/tcp/exec probes, per environment, with start period and expected status/text.
- **Metrics** — per-service scrape descriptor (path, port, scheme, interval, labels) rendered into
  the node's Prometheus/VM/OTLP discovery; the platform's own `/metrics` stays separate.
- **Logs** — stdout plus a driver choice; retention as a setting.
- **Traces** — an OTLP endpoint reference at project level, inherited by services.

Convention lane: a service that declares `metrics.path` gets a scrape entry with sane defaults.
Explicit lane: a full descriptor. External lane: "my own agent scrapes it" — the descriptor is
still recorded, so the dashboard can show coverage instead of guessing.

## 9. Delivery, governance and notifications

- **Approvals** — per-environment `requireApproval`, second approver, step-up for destructive
  actions, expiry.
- **Policies** — typed rules (no floating tags, no privileged containers, resource ceiling, required
  probes) evaluated at plan time with the same severity model as impact.
- **Gates** — image exists, secret exists, health passes, diff approved.
- **Notifications** — in-app, web push, and outbound chat/webhook on deploy, failure, degraded and
  schedule failure. One event, many transports; a transport that fails does not fail the deploy.
- **Audit** — every config revision and every deploy, with the resolved artifact hash.

## 10. Tenancy and environments

- **project** = tenant; **group** = domain/service tree with inherited defaults; **environment** =
  stable / preview / ephemeral with its own rules, trigger, TTL and quota.
- Isolation: a network per project (and per preview), resource quotas per project and environment,
  access scopes per group.
- A business with two brands gets two projects; a business with two stages gets two stable
  environments; a business with per-customer previews gets preview environments and a TTL. No new
  concept is needed for any of these.

## 11. Business archetypes this must cover

| Archetype | Exercises |
|---|---|
| SaaS web app | multi-env, per-env image, schedules, secrets, approvals |
| Data pipelines | schedules, job retries/TTL, external scheduler, long-running workers |
| IoT ingestion | UDP/TCP routes, daemons per node, secrets, high-cardinality metrics |
| Agency / multi-tenant | many projects, groups as tenants, quotas, delegated DNS/TLS |
| E-commerce | blue-green/canary, per-env pin, webhooks, chat notifications |
| Marketing sites | static type, raw compose, external CDN/tunnel, no runtime |
| ML batch | jobs with TTL, GPU placement, artifact bundles, external orchestrator |

Each cell must be reachable through at least one lane, and the console must be able to explain which
lane produced a given artifact.

## 12. Rollout, each slice independently shippable

| Slice | Content | Done when |
|---|---|---|
| S0 | four middleware kinds, per-kind config schemas, scoped value ladder, preview engine | 77 capability tests pass; 25/25 real middlewares render |
| S1 | per-environment image override + impact names the digest | 54/95 paired services expressible; override is diffed |
| S2 | schedule persistence + executor + trigger URL + history | 65 Affluences schedules run, overlap and retries enforced, failures visible |
| S3 | secret provider port + GSM adapter + save-time existence check | 365 keys resolve at deploy; a missing key fails the plan |
| S4 | scrape descriptor + policy rules (floating tag, privileged, ceiling) | 50 targets discovered; a violating plan is refused with a reason |
| S5 | L4 routers + config-file volumes + chat/webhook transport | UDP collector and the 4 ConfigMap mounts import |
| S6 | importer: inventory → full project (manifest + edge + schedules + secrets) | `manifest.plan` on the imported project is the import report |

## 13. What "better than necessary" means here

Every slice ships with, at minimum: validation and refusal with a reason; an impact diff that names
the artifact change; `explain` for where each value came from; a dry run; idempotent apply; undo
(rollback or revert to the previous revision); and a test that proves the refusal, not just the happy
path. A capability that cannot be explained, diffed or undone is not done.

The import proof in `25-affluences-parity.md` stays the external acceptance test: 98 production
workloads, 77 + 21 services, zero schema issues today; after S1–S5 the same import must also carry
the schedules, the secret refs, the 25 middlewares, the 50 scrape targets and the 54 hosts.
