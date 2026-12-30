# 23 — Plugin platform and marketplace

> **Shipped layer:** group Modules ([group-modules.md](./group-modules.md)) is the shipped
> first-party, group-scoped capability/settings layer. `packages/extensions` now ships the pure
> extension-platform foundation (manifest schema, canonical digest/Ed25519 trust verification,
> platform/protocol compatibility and contribution resolution); install registry, node
> convergence, worker sandbox and marketplace UI described here remain future.

> **Status:** design accepted for Phase 1; Phases 2–3 are specified, not built.
> **Answers:** how an extension is declared, where its code runs, what it may do, how it
> contributes a builder / runner / deploy hook / notification channel / middleware kind /
> settings field kind / integration / dashboard panel / CLI command without forking core,
> and what "installed on every node" means in a mesh.

---

> **Normative corrections** — `24-extensibility-program.md` §24.7 and `23a-extension-examples.md`:
> contribution ids are lowercase kebab (`deployer.security-headers`); the registries are
> **late-bound** so disable-during-release resolves the current install state on every call
> (H7); the breaker is per `(extension, action)` with an error-rate floor (H8); marketplace trust
> roots come from configuration, never from the mirror being fetched (M8); upgrade approval needs
> a different actor holding the permission (H10). The five worked manifests in `23a` are the
> reference shapes.

## 1. What is hardcoded today, and why it hurts

Most extension points the product needs already exist as a *typed seam*; the one that does not
(the ingress middleware kind registry) is specified in
[22](./22-network-middleware.md). What is missing everywhere is a declaration format, a registry
that reads it, an install record, and a trust boundary.

| Capability | The seam today | What is fixed today | Failure it causes |
|---|---|---|---|
| Builders | `BuilderRegistry` + `BUILDER_STRATEGIES` (`apps/api/tier/runtime/src/modules/deployment/builders/builder-registry/builder-registry.service.ts`), contract `BuilderStrategy` | the five strategies listed in `deployment.module.ts` (`BUILDER_STRATEGIES` factory) | a new builder is a core edit + release |
| Runners | `RuntimeRunnerRegistry` (`apps/api/tier/runtime/src/modules/runners/runtime-runner-registry.service.ts`) | the literal `all` array inside `execute` | same |
| Deploy hooks (outbound) | `deploy-hook.service.ts` is **inbound** only; the pipeline is `executeJob` in `queue/deployment-queue.worker.service.ts` | no post/pre-deploy stage exists | every operator writes an external CI watcher |
| Notification channels | `ChannelAdapterRegistry` (`apps/api/shared/src/core/modules/notifications/channels/registry.ts`) — already has `register()` | `ChannelKind` is the closed union `'slack' \| 'discord' \| 'webhook' \| 'push'` (`notifications/types.ts`) | a new channel is a core edit and a DB enum change (`notification_channels.kind`) |
| Middleware kinds | `MiddlewareBuilder` + `HttpMiddlewareConfig` (`apps/api/shared/src/core/modules/traefik/config-builder/builders/middleware-builder.ts`); the target registry is specified in `docs/architecture/22-network-middleware.md` §3 but nothing registers into it yet | `routing.middlewares` options are six static strings (`apps/api/tier/project/src/modules/group/settings-schema/settings-schema.data.ts:188`) | a new ingress middleware is a core edit |
| Settings field kinds | `Control` union (`apps/dashboard/src/domains/tree/schema/types.ts`) + `settingControlSchema` (`packages/contracts/project/modules/group/settings-schema.ts`) | seven controls, rendered by `value-control.tsx` | every new field shape is dashboard React |
| Integrations | `SourceProvider` (`apps/api/tier/fleet/src/modules/providers/base/source-provider.interface.ts`), `REGISTERED_PROVIDERS` (`providers/dns/shared/dns-provider-registry.service.ts`) | arrays in the module | same |
| Dashboard | `WORK` / `ADMIN` / `DEEP_LINKS` (`apps/dashboard/src/lib/nav/nav.ts`) | static arrays; a route is a folder | same |
| CLI | commander registrations in `apps/cli/src/main.ts` | static | same |

The settings schema proves the shape already works: it is **data served by the platform**
(`groups.schema` → `packages/contracts/project/modules/group/settings-schema.ts`, served by
`apps/api/tier/project/src/modules/group/settings-schema/settings-schema.service.ts`, consumed through
`useSettingsSchema` in `apps/dashboard/src/domains/tree/schema/use-settings-schema.ts`, with the
bundled copy as fallback). Extensions are the same idea one level up: *the platform decides what
exists; the dashboard renders it*.

Two hard facts constrain the design and are not negotiable:

1. **Kind vocabularies are closed in three places at once** — zod enums
   (`DEPLOYMENT_BUILDER_KINDS`, `RUNTIME_RUNNER_KINDS` in
   `packages/contracts/entities/src/entities/deployment/`), a Postgres enum
   (`service_runner_type`, `packages/schema/src/global/project/deployment.ts:53`), and
   `ChannelKind`. An extension cannot add a kind without touching all three.
2. **A node never accepts an inbound connection** (`docs/architecture/03-configurator-protocol.md`,
   `docs/architecture/07-swarm-runtime.md`). Whatever distributes extension code cannot push;
   the node pulls.

---

## 2. Vocabulary and invariants

**Where this sits in the series.** This document is the install/trust/lifecycle layer over three
designs that already own their own surfaces: the settings registry
([20](./20-service-settings-model.md)) owns `SettingSpec`, `SettingControl` and `RowsControl`; the
settings diff engine ([21](./21-settings-diff-engine.md)) owns what a change does before it is
saved; network middleware ([22](./22-network-middleware.md)) owns `MiddlewareKind` and its
registry. Nothing here redefines those; it says how an extension is declared, gated, installed
and converged onto them.

| Term | Meaning |
|---|---|
| **Extension** | one identity: `<publisher>.<name>` (reverse-DNS, ≥2 labels). |
| **Version** | an immutable, content-addressed manifest + (optionally) a bundle. Semver. |
| **Install** | the operator's decision to use one extension at **one exact version**, with a config. One row. |
| **Contribution** | one registry entry an extension adds: a builder id, a channel kind, a panel id, … |
| **Kind** | the *class* of contribution (`builder`, `notification-channel`, …). |
| **Runtime class** | where the code runs: `in-process`, `webhook`, `worker`, `declarative`. |
| **Convergence** | every node that can receive the work runs the pinned version. |

Invariants:

1. **Kinds are core. Contributions are data.** An extension never defines a new vocabulary;
   it adds members to an existing one.
2. **Nothing resolves unless its install is `enabled` *and* converged.** Absence is a typed
   error naming the extension — never a silent skip, never a fallback to another kind. This is
   the rule `ChannelAdapterRegistry` already states in its own comment.
3. **An extension never receives an actor, a session, a database handle, or ambient authority.**
   It receives a request envelope and, for `worker`, one audience-bound token per call
   (`@deployer/auth/server/actor-claim`, the same 30 s claim the BFF mints per peer in
   `apps/api/tier/bff/src/clients/service-auth-context.ts`).
4. **Fail closed.** Unknown signer, digest mismatch, incompatible range, undeclared kind,
   permission escalation, partial convergence → refuse the operation.
5. **One writer per fact.** `fleet` owns every `extension_*` table; runtime, identity and project
   read (recorded in `packages/schema/src/ownership/table-ownership.ts`).
6. **No extension code in the dashboard process, ever.** UI contributions are declarative data
   (Phase 1–2) or an iframe with a CSP and a postMessage bridge (Phase 3).
7. **Install is explicit and version-pinned.** No floating ranges at runtime; upgrades are a
   separate, converged action.

---

## 3. The manifest

New package: `packages/extensions` (`@deployer/extensions`), subpath exports, same build
convention as `packages/swarm` (`pkg-build.config.ts` = `build({})`, `dist/{types,esm,cjs}`,
`./*` export map). It depends on `zod`, `@deployer/contracts-entities`, and nothing from `apps/`.
It owns **the vocabulary**, not the storage and not the registries.

```
packages/extensions/src/
  manifest.ts          the zod schema + inferred types (SSOT)
  kinds.ts             EXTENSION_KINDS, CONTRIBUTION_KINDS, runtime-class enum
  capability.ts        capability → authz Permission projection (isPermission)
  compat.ts            semver range vs DEPLOYER_VERSION + manifest version
  signature.ts         canonical JSON + Ed25519 verify (node:crypto, no dependency)
  bundle.ts            tar reader + digest + entrypoint rules (Phase 2)
  resolve.ts           pure: (installs, versions, kind) → resolved contributions + shadowed
  errors.ts            ExtensionRefused / ExtensionShadowed / ExtensionNotConverged / ExtensionFailed
  index.ts
```

### 3.1 Schema

```ts
// packages/extensions/src/manifest.ts
import z from 'zod/v4'

export const EXTENSION_ID = /^[a-z0-9]([a-z0-9-]*[a-z0-9])?(\.[a-z0-9]([a-z0-9-]*[a-z0-9])?)+$/
export const extensionIdSchema = z.string().min(3).max(96).regex(EXTENSION_ID)

/** The first-party namespace. Reserved: only the `deployer` publisher may use it. */
export const FIRST_PARTY_PUBLISHER = 'deployer'

export const EXTENSION_KINDS = [
    'builder',
    'runner',
    'trigger-source',
    'deploy-hook',
    'notification-channel',
    'middleware-kind',
    'settings-field-kind',
    'settings-option-source',
    'provider',            // code | dns | registry | edge | secrets
    'dashboard-panel',
    'cli-command',
] as const
export const extensionKindSchema = z.enum(EXTENSION_KINDS)

export const runtimeClassSchema = z.enum([
    'in-process',  // compiled into the image; enabled by config
    'webhook',     // no code: the core worker POSTs to a URL
    'worker',      // separate container, isolated
    'declarative', // UI only
])

/** A contribution is a member of a kind. `local` is scoped to the extension. */
const contributionBase = {
    id: z.string().min(1).max(64).regex(/^[a-z0-9][a-z0-9-]*$/),
    label: z.string().min(1).max(80),
    description: z.string().max(400).optional(),
}

const extensionManifestV1 = z.object({
    manifestVersion: z.literal(1),
    id: extensionIdSchema,
    name: z.string().min(1).max(80),
    version: z.string().regex(/^\d+\.\d+\.\d+(-[0-9A-Za-z.-]+)?$/),
    publisher: z.object({
        id: z.string().min(1).max(64),
        displayName: z.string().min(1).max(120),
        homepage: z.url().optional(),
    }),
    description: z.string().min(1).max(400),
    license: z.string().min(1).max(64),
    /** Exclusive: compare with the platform's own version and manifest version. */
    engines: z.object({
        platform: z.string().min(1),   // semver range, e.g. "^1.4.0"
        protocol: z.number().int().positive(), // extension protocol (see 3.4)
    }),

    kinds: z.array(extensionKindSchema).min(1),
    runs: z.discriminatedUnion('class', [
        z.object({
            class: z.literal('in-process'),
            /** The module the image must already contain. Never loaded from disk. */
            entry: z.string().regex(/^@deployer\/ext-[a-z0-9-]+$/),
        }),
        z.object({
            class: z.literal('webhook'),
            /** Where the core worker POSTs. https only; validated by ssrf.ts at call time. */
            endpoint: z.url().startsWith('https://'),
            signingKeyId: z.string().min(1).max(64).optional(),
        }),
        z.object({
            class: z.literal('worker'),
            /** Digest-pinned. A tag is a refusal. */
            image: z.string().regex(/^[a-z0-9./:_-]+@sha256:[a-f0-9]{64}$/),
            command: z.array(z.string()).max(16).optional(),
            healthcheck: z.object({
                kind: z.enum(['http', 'tcp']),
                port: z.number().int().min(1).max(65535),
                path: z.string().startsWith('/').optional(),
                intervalSeconds: z.number().int().min(5).max(300).default(15),
                timeoutSeconds: z.number().int().min(1).max(60).default(5),
            }),
            resources: z.object({
                cpuShares: z.number().int().min(64).max(8192).default(256),
                memoryLimitBytes: z.number().int().min(32 * 1024 * 1024).default(128 * 1024 * 1024),
            }),
            /** `mesh-wide` = one shared worker; `node-local` = one per node (see §4.2). */
            placement: z.enum(['mesh-wide', 'node-local']).default('mesh-wide'),
        }),
        z.object({ class: z.literal('declarative') }),
    ]),

    /**
     * What the extension may ask the platform for.
     *
     * `permissions` uses the authz catalogue VERBATIM (`@deployer/auth/authz`,
     * `PERMISSIONS`). There is no second vocabulary: `isPermission()` validates every
     * entry at install time, and the installer must hold all of them.
     */
    access: z.object({
        permissions: z.array(z.string()).default([]),
        scopes: z.array(z.enum(['platform', 'project', 'environment', 'service', 'node'])).default([]),
        /** Outbound hosts, `host:port`, no wildcards wider than one label. */
        egress: z.array(z.string().regex(/^[a-z0-9*.-]+(:\d{1,5})?$/)).default([]),
        /** Config keys whose values are sealed and never returned. */
        secrets: z.array(z.string()).default([]),
    }),

    /** The config form. A SUBSET of the settings schema — see 3.3. */
    config: z.object({
        version: z.number().int().positive(),
        fields: z.array(settingSpecSubsetSchema).default([]),
        /** Where to read the value of a `provider` option source, when the extension offers one. */
        optionSources: z.array(z.object({
            id: z.string().min(1).max(64),
            kind: z.enum(['provider', 'environment-kinds', 'environments', 'regions', 'owners', 'roles', 'static']),
            label: z.string().min(1).max(80),
            /** `static` only. */
            options: z.array(z.object({ value: z.string(), label: z.string(), hint: z.string().optional() })).optional(),
        })).default([]),
    }),

    contributions: z.object({
        builders: z.array(z.object({
            ...contributionBase,
            /** Advertised capability, so the catalog and preflight agree (mirrors `BuilderRegistry.supportedBuilders`). */
            producesDockerfile: z.boolean().default(false),
        })).default([]),
        runners: z.array(z.object({
            ...contributionBase,
            /** `container` = one workload; `stack` = an orchestrated set (compose-like). */
            shape: z.enum(['container', 'stack']).default('container'),
        })).default([]),
        triggerSources: z.array(z.object({
            ...contributionBase,
            /** Claims events by `<provider>/<eventName>`; a glob is one `*` segment. */
            accepts: z.array(z.string().regex(/^[a-z0-9-]+\/[a-z0-9-*]+$/)).min(1),
        })).default([]),
        deployHooks: z.array(z.object({
            ...contributionBase,
            stage: z.enum(['before_build', 'after_build', 'before_release', 'after_release', 'on_failure']),
            mode: z.enum(['blocking', 'observe']).default('observe'),
            order: z.number().int().min(-1000).max(1000).default(0),
            timeoutSeconds: z.number().int().min(1).max(300).default(30),
        })).default([]),
        notificationChannels: z.array(z.object({
            ...contributionBase,
            /** Non-secret config the channel needs, as settings controls. */
            fields: z.array(settingSpecSubsetSchema).default([]),
            /** Whether the channel can be project-scoped, as `notification_channels.scope` allows today. */
            scopes: z.array(z.enum(['platform', 'project'])).default(['platform', 'project']),
        })).default([]),
        middlewareKinds: z.array(z.object({
            ...contributionBase,
            /** Registry version (docs/architecture/22-network-middleware.md §3): bumped on an incompatible schema change. */
            version: z.number().int().positive(),
            /** Must be on the runtime's static Traefik allow-list for the deployed version (`kinds/traefik-v3.6.keys.ts`). */
            traefikKey: z.string().min(1).max(64),
            /** Order bucket 0–5 (22 §4.3). */
            phase: z.number().int().min(0).max(5),
            /** The kind's own parameters, as settings controls. */
            fields: z.array(settingSpecSubsetSchema).default([]),
        })).default([]),
        settingsFieldKinds: z.array(z.object({
            ...contributionBase,
            /** The settings registry's rows control (docs/architecture/20-service-settings-model.md §20.3.5). */
            container: z.literal('rows'),
            /** The shape of one row. */
            fields: z.array(settingSpecSubsetSchema).min(1).max(24),
            min: z.number().int().nonnegative().optional(),
            max: z.number().int().positive().optional(),
            uniqueBy: z.array(z.string().min(1)).max(4).default([]),
        })).default([]),
        settingsOptionSources: z.array(z.object({
            ...contributionBase,
            source: z.string().min(1).max(64),
        })).default([]),
        providers: z.array(z.object({
            ...contributionBase,
            providerKind: z.enum(['code', 'dns', 'registry', 'edge', 'secrets']),
        })).default([]),
        panels: z.array(z.object({
            id: z.string().min(1).max(64).regex(/^[a-z0-9][a-z0-9-]*$/),
            label: z.string().min(1).max(60),
            icon: z.string().min(1).max(40),
            /** Under `/extensions`, never at the root. */
            route: z.string().startsWith('/'),
            /** The capability a caller needs to see it (docs/architecture/17-console-contracts.md §5). */
            capability: z.string().optional(),
            view: panelViewSchema,
        })).default([]),
        cliCommands: z.array(z.object({
            name: z.string().regex(/^[a-z][a-z0-9-]*$/),
            summary: z.string().min(1).max(120),
            args: z.array(z.object({
                name: z.string().regex(/^[a-z][a-z0-9-]*$/),
                required: z.boolean().default(false),
                variadic: z.boolean().default(false),
            })).default([]),
            /** A dotted procedure path the CLI calls; the CLI validates it against the served catalog. */
            procedure: z.string().min(1),
        })).default([]),
    }),

    /** Screenshots and copy for the marketplace card. Data only. */
    marketing: z.object({
        summary: z.string().max(200),
        readme: z.string().max(20_000).optional(),
        screenshots: z.array(z.url()).max(6).default([]),
        categories: z.array(z.string()).max(6).default([]),
    }).optional(),
})

export const extensionManifestSchema = extensionManifestV1
export type ExtensionManifest = z.output<typeof extensionManifestSchema>
```

`panelViewSchema` and the resolver types are the other two declarations this file owns:

```ts
/** A panel is a set of blocks over procedures the BFF already exposes and gates. */
export const panelViewSchema = z.object({
    blocks: z.array(z.discriminatedUnion('type', [
        z.object({ type: z.literal('table'), procedure: z.string(), columns: z.array(z.object({ key: z.string(), label: z.string(), format: z.enum(['text', 'instant', 'duration', 'bytes', 'status']).optional() })).min(1) }),
        z.object({ type: z.literal('stats'), procedure: z.string(), keys: z.array(z.string().min(1)).min(1).max(6) }),
        z.object({ type: z.literal('markdown'), source: z.string().max(20_000) }),
    ])).min(1).max(8),
})

export type ContributionKind =
    | 'builder' | 'runner' | 'trigger-source' | 'deploy-hook'
    | 'notification-channel' | 'middleware-kind' | 'settings-field-kind'
    | 'settings-option-source' | 'provider' | 'dashboard-panel' | 'cli-command'

/** An install the resolver may use: enabled AND fully converged (§4.2). */
export type EnabledInstall = {
    readonly installId: string
    readonly extensionId: string
    readonly version: string
    readonly config: Readonly<Record<string, unknown>>
}

export type ResolvedContribution = {
    readonly kind: ContributionKind
    readonly extensionId: string
    readonly version: string
    readonly installId: string
    /** The contribution's own `id`, unique within the extension. */
    readonly id: string
    readonly order: number
    readonly origin: 'core' | 'extension'
}

export type Shadowed = {
    readonly kind: ContributionKind
    readonly id: string
    readonly winner: { extensionId: string; version: string }
    readonly loser: { extensionId: string; version: string }
}
```

`settingSpecSubsetSchema` is the settings registry's `SettingSpec`
(`packages/contracts/entities/src/entities/settings/spec.schema.ts`, `docs/architecture/20-service-settings-model.md`
§20.3.2) minus the members an extension may not set: no `binding` (an extension never writes a
service setting), no `defaultFrom`, no `appliesTo`/`appliesWhen`/`requires` (those read the tree,
which an extension cannot see), no `supports` profile, no `mode` (extension config is always
`override`). `secret` is derived from `access.secrets`, so a field cannot claim secrecy the
runtime does not honour. Today's carrier is
`packages/contracts/project/modules/group/settings-schema.ts`, which 20 phase 0 re-exports —
one shape throughout.

### 3.2 Provenance and signature

```ts
// packages/extensions/src/signature.ts
export type Signature = {
    readonly alg: 'ed25519'
    /** Key id, resolved against `extension_publishers.key_ids` (trust roots). */
    readonly keyId: string
    /** hex, over `digest`. */
    readonly value: string
}

export type SignedManifest = {
    readonly manifest: ExtensionManifest
    /** sha256 of `canonicalJson(manifest)`, hex. */
    readonly digest: string
    readonly signature: Signature
    /** Phase 2 worker bundles only: sha256 of the tar, and the tar's size. */
    readonly bundle?: { readonly digest: string; readonly bytes: number }
}
```

- `canonicalJson` = sorted keys, no whitespace, no `undefined`; one function, one spec.
- `node:crypto` `createVerify('ed25519')` / `verify(null, …)` — no new dependency. Existing
  precedent for hand-rolled crypto in-tree: `apps/api/shared/src/core/modules/secrets/sealed-box.ts`.
- Phase 1 has exactly **one** trusted key: the first-party release key, shipped in
  `packages/extensions/trust/first-party.pem`. A manifest whose publisher is not `deployer` is
  refused outright in Phase 1 (`ExtensionRefused{reason:'third-party-not-allowed'}`).

### 3.3 Lifecycle

```
available ──install──► installed ──enable──► enabled ⇄ disabled
                          │                    │
                          │                    ├─(convergence gap)─► degraded
                          └──uninstall──► uninstalling ──► removed
enabled|degraded ──upgrade(target)──► upgrading ──► enabled | degraded
```

- **install**: validate manifest (schema, compat, signature, capabilities the caller holds),
  pin the version, materialize config defaults, write `extension_installs`, publish
  `extensions.install.changed`. Installing does not enable.
- **enable**: snapshot the resolved contributions, refuse if any contribution collides with an
  already-enabled one under the conflict rules (§6.7), write `enabled`, wait for convergence
  (bounded; see §4.2), then flip the in-process registry. Until convergence the state is
  `degraded` and the kind is unusable — not silently partial.
- **disable**: remove the contributions from every registry **before** the row is written, so a
  request in flight cannot resolve a disabled kind. In-flight work already claimed by a worker
  finishes; the claim carries the version it started with.
- **upgrade**: stage the target version (verify, converge nodes) then activate atomically. Two
  versions of one extension never serve at once. A failed upgrade leaves the previous version
  active and records `extension_events`.
- **uninstall**: disable, then delete per-node artifacts (`bundle`, `config`, sealed secrets),
  then the row. Idempotent: uninstalling a removed extension is a no-op, not a 404.

### 3.4 Compatibility

```ts
// packages/extensions/src/compat.ts
export const EXTENSION_PROTOCOL = 1
export function checkCompatible(
    m: ExtensionManifest,
    platformVersion: string,   // DEPLOYER_VERSION, apps/api/shared/src/core/utils/deployer-version/deployer-version.ts
): { ok: true } | { ok: false; reason: string }
```

Three independent versions, exactly like the configurator
(`packages/configurator-protocol/src/version.ts` → `negotiate`): the platform release version
(`DEPLOYER_VERSION`, compared with the existing `semverCompare` in
`apps/api/shared/src/core/utils/deployer-version/deployer-version.ts`), the extension protocol
(`engines.protocol`, major must match), and the manifest version (`manifestVersion`, exact). A
node older than the range refuses to converge and reports why; it never runs an unverified
combination.

---

## 4. Runtime model

### 4.1 Four classes, four isolation levels

| Class | Where it runs | What it can do | Trust |
|---|---|---|---|
| `in-process` | inside `svc-runtime` / `svc-identity` / `svc-fleet`, compiled into the image | full Effect context of its registry seam | first-party only (Phase 1) |
| `webhook` | nowhere — the core worker POSTs | one endpoint, signed, SSRF-guarded | declarative, no code |
| `worker` | `deployer-extension-host` container | oRPC over the platform overlay, no DB, no Docker socket | signed bundle (Phase 2) |
| `declarative` | the dashboard | render data | data only |

`in-process` is not a sandbox and the docs must say so. It exists because first-party code
shipping in the image is the only way to get a builder or a runner with real Docker access, and
because Phase 1 must not pretend to isolate code it does not isolate.

`runs.class` governs the **code-bearing** kinds (`builder`, `runner`, `trigger-source`,
`deploy-hook`, `notification-channel`, `middleware-kind`, `provider`). The declarative kinds
(`dashboard-panel`, `cli-command`, `settings-field-kind`, `settings-option-source`) are data and
are allowed on any class — a `webhook` extension with a panel is normal, and the panel still
renders only procedures the BFF gates per caller.

### 4.2 "Installed on every node" in a mesh

There are two placements, and they map onto the supervisor scopes that already exist
(`packages/supervision/src/schemas/process-info.ts` → `runtime: 'swarm-global' | 'swarm-replicated'`;
`docs/architecture/07-swarm-runtime.md` §7.4):

- **`node-local`** — the contribution is executed *on the node running the work*: builders,
  runners, deploy hooks, middleware rendering. These must exist on **every node in the work
  pool**, which is `swarm-global` semantics (one task per node, like the mesh agent in
  `packages/platform-supervisors/src/node-agent/node-agent-supervisor.ts`, scope `node-local`).
- **`mesh-wide`** — the contribution is executed once for the whole platform: notification
  channels, trigger sources, ingress middleware config. `swarm-replicated`, one instance.

Convergence protocol (pull, because nodes never accept inbound):

```
fleet (leader)                         node-agent (every node)
  │                                        │
  │  ◄── POST extensions.desired{nodeId} ──┤   on boot, then every 60 s and on event
  │  ──► { revision, pinned: [{id, version, digest, configRef}] }
  │                                        │  verify digest, materialize, report
  │  ◄── POST extensions.report{...} ──────┤
  │      { entryId, version, state, health, lastError }
```

- `extensions.desired` is served only to a caller whose node claim matches `nodeId` (the same
  audience-bound claim path the services use; `apps/api/tier/bff/src/clients/service-auth-context.ts`).
- The leader is elected with the existing lease, not a new one:
  `ControlPlaneLeaderService` (`apps/api/shared/src/core/modules/database/services/control-plane-leader.service.ts`).
  Only the leader computes desired state and opens an upgrade; a report is written by whichever
  replica receives it, as an idempotent upsert keyed `(node_id, extension_id)`, so a failover
  cannot fork the record.
- A per-node local row (`node_config` companion table, see §7.2) lets the agent serve the last
  known desired set while fleet is unreachable — an offline node keeps its pinned versions and
  reports drift when it reconnects. It never invents a version.

Example: an enabled `node-local` builder must be converged on every node that can run a build.
If node B still reports version `1.2.0` while the install pins `1.3.0`, the builder's
contribution state is `degraded` and **new builds that could land on B are refused**, naming B.
That is the "no silent partial" rule applied to placement.

### 4.3 Version pinning

`extension_installs.version` is an exact semver. Ranges exist only in `engines.platform`
(compatibility) and in the marketplace's "latest" pointer — never at execution time. Work
claims record `{ extensionId, version }`, so a deployment that started on `1.2.0` completes on
`1.2.0` even if an upgrade activates meanwhile.

### 4.4 Failure isolation

The rule: **a broken extension fails the operation it was asked to perform, with its name, and
produces a visible record.** It never degrades into another kind.

Three mechanisms:

1. **Bounded execution.** Every call into an extension contribution goes through one helper —
   `packages/extensions/src/invoke.ts`, used by each service that owns a seam — that applies
   `Effect.timeout` (manifest `timeoutSeconds`, default 30 s; builders/runners use the
   deployment's own job deadline), and maps every failure to
   `ExtensionFailed{ extensionId, version, kind, cause }`.
2. **Circuit breaker.** N=5 consecutive failures within 5 minutes flips the install to
   `degraded` and *stops dispatching to it*; the kind becomes unavailable and the failure is
   surfaced. Recovery is explicit (an operator re-enables, or the next successful health probe
   of a `worker` clears it). State lives in `extension_events` + the install row; no in-memory
   only counter, so a restart cannot forget a bad extension.
3. **Attribution.** `deployment_logs` rows written by the pipeline carry
   `metadata.extensionId` and `metadata.extensionVersion`; `attentionKindSchema`
   (`packages/contracts/bff/modules/attention/attention.ts`) gains `'extension'`, and
   `apps/api/tier/bff/src/modules/attention/derive-attention-items/derive-attention-items.ts` emits one row per
   degraded install and one per failed hook invocation. A deployment that failed *because of*
   an extension is therefore never a generic "build failed".

For `worker` (Phase 2): the container is a swarm service with a healthcheck; the swarm
reschedules it. A worker that is down makes its kind unusable with `ExtensionNotConverged`,
which fails the operation before it starts rather than halfway through — the check is at
resolve time, not at call time.

---

## 5. Security

### 5.1 Capabilities are the authz catalogue

There is no parallel permission language. `access.permissions` is a list of strings that must
satisfy `isPermission()` (`packages/auth/src/authz/definition.ts`), and installation requires the
**caller** to hold every one of them — decided in the handler with `Authz` against the
actor, not with a static `accessRequired` chain (the list is data, so the chain cannot be
static; this is the `accessDeferred` case from `docs/architecture/access-requirements.md` §5).

At runtime an extension never inherits those permissions. They are the *operator's* gate for
turning it on. What the extension actually receives is decided per call:

| Runtime class | What crosses the boundary |
|---|---|
| `in-process` | an Effect context containing only the port it implements (e.g. a `ChannelAdapter` gets a `ChannelTarget` and a `NotificationMessage`). No `CurrentActor`, no repository. |
| `webhook` | a signed JSON body: the event, the channel's non-secret config, a timestamp. No token, no URL to the platform. |
| `worker` | one oRPC request with `x-deployer-ext-claim`: audience `extension:<id>`, 30 s, single-use, bound to one operation and one resource id. |

That claim reuses the actor-claim machinery verbatim (`@deployer/auth/server/actor-claim`,
verify path at `packages/auth/src/server/actor-claim.ts:318`: wrong audience and expiry are the
same `null` on purpose). An extension cannot widen its own audience.

### 5.2 Secret handling

Three layers, all existing code:

1. **At rest in Postgres** — `encryptedText` (`packages/schema/src/codecs/codec-registry.ts`,
   sealed via `EncryptedTextSealer`). Extension secrets live in
   `extension_config_secrets` (`install_id`, `key`, `value encryptedText`), never in the
   install's `config jsonb`. Precedent: `notification_channels.target`
   (`packages/schema/src/global/platform/notifications.ts:31`).
2. **In reads** — a read returns `{ key, configured: true, maskedHint: '…a1b2' }`. There is no
   procedure that returns a value; the BFF's `toChannel` mapper already teaches this
   (`apps/api/tier/bff/src/modules/integrations/mappers/mappers.ts` — "the target is never returned").
3. **Per node** — a `node-local` extension that needs a secret receives it sealed for that
   node's roster key, not in the desired-state payload:
   `sealBox` / `openBox` in `apps/api/shared/src/core/modules/secrets/sealed-box.ts`. A node
   without a wrap cannot read it; revoking a node re-seals under a new data key.

Rotation is the existing secrets path (`docs/architecture/secrets-lifecycle.md`): a new
generation is written, nodes converge, the old one is retired. No new mechanism.

### 5.3 Supply chain

Refusals, in order, at install/upgrade/stage time:

| Check | Refusal |
|---|---|
| manifest schema + `manifestVersion` | `ExtensionRefused{'schema'}` |
| `engines.platform` vs `DEPLOYER_VERSION` (`semverCompare`) | `'incompatible-platform'` |
| `engines.protocol` major vs `EXTENSION_PROTOCOL` | `'incompatible-protocol'` |
| digest == `canonicalJson(manifest)` | `'digest-mismatch'` |
| signature verifies under a trusted `keyId` | `'unknown-signer'` / `'bad-signature'` |
| publisher namespace (`deployer` reserved) | `'publisher-mismatch'` |
| version not yanked/revoked (`extension_versions.revokedAt`) | `'revoked'` |
| every `access.permissions` entry is a real permission | `'unknown-permission'` |
| worker image is digest-pinned (rule and helpers: `packages/config/env/src/pinned-image.ts`); bundle digest matches; bundle size ≤ 32 MiB | `'payload'` |
| worker image passes the existing scanner | `'vulnerable-image'` |

The scanner is already in-tree: `apps/api/tier/runtime/src/modules/docker/repositories/images/security/`
(`scanner-output.ts` normalizes Trivy/Grype; `docker-image-scanner.types.ts` declares the scanner
union). Phase 2 reuses it before a bundle is admitted to a mirror.

**Permission escalation** is its own refusal: an upgrade whose `access` is not a subset of the
granted set needs a fresh approval, recorded through the existing approval flow
(`access_requests`, identity) rather than a new table.

### 5.4 Sandboxing externally supplied code

- Phase 1: none, and `in-process` is refused for any publisher other than `deployer`. Not a
  policy statement — a code path that does not exist.
- Phase 2: `worker` only. The container runs with `--read-only`, a tmpfs workdir, no Docker
  socket, no host mounts, a network namespace that reaches only the platform overlay, and an
  egress allowlist enforced by the overlay ACL (the extension's `access.egress`). It is
  `swarm-global` or `swarm-replicated` per manifest, labelled
  `deployer.platform.role=extension-host` (`packages/platform-supervisors/src/swarm-service/swarm-service-ops.ts`
  → `PLATFORM_ROLE_LABEL`) so cleanup tooling finds it.
- Phase 2 `worker` contributions are limited to `builder`, `runner`, `deploy-hook`,
  `notification-channel`, `trigger-source`, `provider`. They may not contribute a middleware
  renderer or a settings field kind: those execute in core request paths and cannot be isolated.
- Phase 3: panels run in an iframe with `sandbox="allow-scripts"` (no `allow-same-origin`), CSP
  `default-src 'none'; connect-src 'none'`, and all data arrives over `postMessage` from the
  parent, which calls the BFF with the *caller's* session. The iframe never holds a token.

### 5.5 Fail-closed defaults

- No install row → contribution absent.
- `degraded` or partial convergence → contribution absent for new work, with a named reason.
- Unknown kind in a persisted `builderId`/`kind` → write refused at the contract, read rendered
  as "unsupported (extension removed)" rather than an empty default.
- A failed `worker` healthcheck → not schedulable, kind unusable.
- If `fleet` is unreachable, a node keeps its last pinned set (never "latest") and refuses kinds
  whose desired version it cannot confirm.

---

## 6. Composition — one seam per kind

Each registry is extended by **one** read-only provider that asks the extension resolver for
enabled contributions of its kind. No `if (extension)` in a domain path.

### 6.1 Builders

`BuilderRegistry` is constructed from an array (`new BuilderRegistry.live(strategies)` in
`apps/api/tier/runtime/src/modules/deployment/deployment.module.ts:482`). The factory gains one
source:

```ts
// apps/api/tier/runtime/src/modules/deployment/builders/extension-builder.strategies.ts
export function extensionBuilderStrategies(
    resolved: readonly ResolvedContribution[],
): readonly BuilderStrategy[]
```

An `in-process` builder wraps the manifest's `entry` module, which default-exports a
`BuilderStrategy` (`base/builder-strategy.interface.ts`). A `worker` builder is one strategy
whose `build` calls the host over oRPC. Availability follows the same shape the registry already
publishes: `isAvailable()` false + `unavailableReason()` = the convergence reason, so the catalog
(`supportedBuilders()`) tells the truth instead of offering an option that throws.

### 6.2 Runners

`RuntimeRunnerRegistry.execute` builds `all` inline
(`runtime-runner-registry.service.ts`). Replace the literal with:

```ts
const all = [...CORE_RUNNERS(docker, swarm, compose), ...extensionRunners(resolved)]
```

A `ResolvedContribution` of kind `runner` maps to `DeploymentRuntimeRunner`
(`runtime-runner.interface.ts`): `runnerType` + `executeRuntime(input)`. The default-kind
resolution (`DEFAULT_KINDS = new Set(['docker'])`) is untouched; an extension runner is never a
default, because a default that silently becomes third-party code is the failure the current
comment warns about.

### 6.3 Deploy hooks

Two directions, one name, so the doc is explicit:

- **Inbound** (already exists): `DeploymentTriggerSource` under `DeploymentTriggerRegistry`
  (`apps/api/tier/runtime/src/modules/deployment/triggers/deployment-trigger-registry/deployment-trigger-registry.service.ts`).
  Extension-contributed sources join the same constructor array; `accepts` in the manifest is
  checked by `matches()`.
- **Outbound** (new): a `DeployLifecycleHook` seam in the pipeline:

```ts
// apps/api/tier/runtime/src/modules/deployment/hooks/deploy-lifecycle-hook.interface.ts
export type DeployHookStage =
    | 'before_build' | 'after_build' | 'before_release' | 'after_release' | 'on_failure'

export type DeployLifecycleHook = {
    readonly extensionId: string
    readonly hookId: string
    readonly stage: DeployHookStage
    readonly mode: 'blocking' | 'observe'
    readonly run: (ctx: DeployHookContext) => Effect.Effect<DeployHookOutcome, ExtensionFailed>
}

export type DeployHookOutcome =
    | { readonly ok: true; readonly message?: string }
    | { readonly ok: false; readonly reason: string; readonly retryable?: boolean }
```

`DeployHookContext` carries `{ deploymentId, serviceId, projectId, environment, stage, artifact?, version }`
— references only, no environment values (the build-log secret rule from `executeJob` applies).
Invocation points are exactly the pipeline functions that already exist:

| Stage | Call site |
|---|---|
| `before_build` / `after_build` | around `resolveContainerImageWithPolicy` in `executeJob` (`apps/api/tier/runtime/src/modules/deployment/queue/deployment-queue/deployment-queue.worker.service.ts:769`) |
| `before_release` / `after_release` | the deployment service's `completeQueueJob` (`apps/api/tier/runtime/src/modules/deployment/services/deployment/deployment.service.ts:4437`), which runs the artifact through the runner — not the queue-bookkeeping method of the same name in `queue/deployment-queue-lifecycle/deployment-queue-lifecycle.service.ts:446` |
| `on_failure` | the deployment service's failure transition, reached from the worker's `.failQueueJob` call (`deployment-queue.worker.service.ts:360`) |

`observe` hooks run detached with a timeout and their failure is recorded; `blocking` hooks
run inline and a failure fails the deployment with `ExtensionFailed` naming the hook. Default is
`observe`: an extension may not break a deploy until an operator marks the hook blocking.

### 6.4 Notification channels

`ChannelAdapterRegistry.register` already exists and is called at boot with
`builtInChannelAdapters` (`apps/api/shared/src/core/modules/notifications/channels/adapters/adapters.ts`).
`ChannelKind` becomes `string`, with:

- `builtInChannelKinds` = the four current members (kept for the settings copy and the DB default);
- `ChannelAdapter.kind` typed `string`, validated at registration against the resolver;
- a kind with no adapter stays an **honest delivery failure** recorded against the channel — the
  registry's own documented rule.

Extension channel contributions supply `fields` (rendered by the same `ValueControl`) and, for
`webhook` class, the endpoint receives the signed payload shape already defined by
`webhookAdapter` (`signWebhookPayload`, HMAC over `<timestamp>.<body>`, `x-deployer-signature`).
`notification_channels.kind` moves from the pg enum to `text` + a CHECK in the Phase 2 migration
(§6.8); Phase 1 adds first-party kinds to the enum, because they ship with the image.

SSRF: every extension channel target goes through `apps/api/shared/src/core/modules/notifications/ssrf/ssrf.ts`
before the first POST. No exceptions.

### 6.5 Middleware kinds

The contract already has an owner: `MiddlewareKind` and `MiddlewareKindRegistry`
(`apps/api/tier/fleet/src/modules/ingress/kinds/kind.ts`, specified in
`docs/architecture/22-network-middleware.md` §3). This doc does not define a second seam; it
adds the install gate to that one.

- A `MiddlewareKind` is `{ id, version, label, description, schema, validate, render,
  requirements, phase }` and `render` returns a `RenderedMiddleware`. It is **code**, so only an
  `in-process` extension (first-party, §4.1) may supply one.
- The manifest declares the kind's identity and parameter form (`id`, `version`, `traefikKey`,
  `phase`, `fields`). At registration the registry refuses a kind whose `traefikKey` is not on
  the runtime's static allow-list for the deployed Traefik version
  (`kinds/traefik-v3.6.keys.ts`) — 22 §3.3 rule 2. An unknown key is refused at registration,
  never at publish.
- Registration carries `source: 'extension'` plus the extension id, and only happens while the
  install is `enabled` and converged. Disabling removes the kind from `list()`, so
  `GET /ingress/kinds` stops offering it and every `MiddlewareDefinition` that stored
  `kind + kindVersion` becomes inert and is reported by the compiler — 22 §3.3 rule 3 and
  §4.1. Nothing is silently reapplied under a newer schema.
- The operator-facing authoring model is 22's definitions → chains → routes, not the flat
  `routing.middlewares` list (`apps/api/tier/project/src/modules/group/settings-schema/settings-schema.data.ts:188`).
  That flat list is retired by 22; this document does not extend it.

Third-party (Phase 2+) middleware kinds are refused, consistent with 22 §3.3's stated trust
model: a marketplace changes who may register, not the interface.

### 6.6 Settings field kinds

The settings registry (`packages/contracts/entities/src/entities/settings/registry.ts`,
`docs/architecture/20-service-settings-model.md` §20.3.5) already owns the container primitive
this needs: `RowsControl`.

```ts
type RowsControl = {
  type: 'rows'
  fields: { key: string; label: string; control: SettingControl; required?: boolean }[]
  min?: number; max?: number
  identity: 'id' | string
  uniqueBy?: string[]
}
```

An extension's `settingsFieldKinds` entry is exactly that shape minus `control` recursion —
`{ id, container: 'rows', fields, min, max, uniqueBy }`, with each row field using the seven
existing `SettingControl` members. It is **data, not code**: no new React, no expression
language, no arbitrary layout.

- The dashboard's row editor comes from 20's `RowsControl` renderer, not from this doc. There is
  one renderer for every extension field kind, which is the whole point.
- Until 20 lands, the group wire schema (`packages/contracts/project/modules/group/settings-schema.ts`)
  carries the same `Control` union and the same `ValueControl` dispatcher
  (`apps/dashboard/src/domains/tree/components/settings/value-control.tsx:622`) renders it; 20
  phase 0 re-exports that file, so no second shape is introduced at any point.
- A field kind that would need a *new* control is a core change (add a primitive to 20's
  `SettingControl`). That ceiling is deliberate: a settings control is an authoring surface and
  cannot be isolated, so it never accepts extension code.

### 6.7 Registries, ordering, conflicts

Resolution is a pure function so it can be tested without Effect:

```ts
// packages/extensions/src/resolve.ts
export function resolveContributions(
    kind: ContributionKind,
    installs: readonly EnabledInstall[],   // enabled only, with pinned version + convergence
    manifests: ReadonlyMap<string, ExtensionManifest>,
): { active: readonly ResolvedContribution[]; shadowed: readonly Shadowed[] }
```

Rules, deterministic and reported:

1. A core/built-in contribution always wins over an extension one.
2. Between extensions: higher semver, then higher install id (lexicographic) — the same
   "later one wins, and the registry says so" rule `BuilderRegistryImpl` and
   `DeploymentTriggerRegistryImpl` already use.
3. A loser is **not** dropped silently: it appears in `extensions.contributions.shadowed` with
   both ids, and the install detail page shows "shadowed by X".
4. Ordering-sensitive kinds sort by `order` then id (`deploy-hook`), and the resolved order is
   served, so the UI never guesses. Middleware ordering is not here: a kind's position in a
   chain is its `phase` and the chain's own entry order (22 §4.3).

`extensions.contributions` is the single read every truth-teller uses: builder catalogs
(`packages/utils/provider-schema/src/catalog/builders.ts` currently hand-maintains its list and
a spec exists precisely because it drifted), settings option sources, the CLI command table, and
the dashboard nav.

### 6.8 The closed-enum problem, and the two-phase answer

`builder_id` is `service_runner_type` (pg enum), and contracts validate with `z.enum`. There is
no bridge that keeps both. So:

- **Phase 1** — kinds stay closed. First-party extensions add their ids to
  `DEPLOYMENT_BUILDER_KINDS` / `RUNTIME_RUNNER_KINDS` / `ChannelKind` in the same commit, and a
  spec (`packages/extensions/src/kinds.spec.ts`) asserts every manifest's contributions are a
  subset of the core lists. The registries read the *manifest*, not a second hand-written list,
  so drift is impossible; the enums are generated from the manifests at build time.
- **Phase 2** — replace the enum column with `text` + a CHECK constraint
  (`builder_id ~ '^[a-z0-9_]+$'` and, when it starts with `x-`, existence in `extension_installs`
  is enforced in the write path), and widen the contract to `z.string().refine(isUsableKind)`.
  This is a real replacement (`docs/architecture/09-implementation-plan.md`: replace, never
  bridge), done when third-party kinds actually exist.

Rationale for the order: opening the enum before there is a signature and an isolated host would
let unverified code into a closed vocabulary with no way back.

---

## 7. Marketplace service

### 7.1 Placement — no new deployable

The marketplace lives in **`fleet`**, not a new tier service:

- fleet already owns nodes, enrollment, providers and the platform surface
  (`apps/api/tier/fleet/src/modules/{cluster,providers,fleet,enrollment,platform,reachability}`);
- install state is platform-wide and per-node, and `cluster_nodes`
  (`packages/schema/src/global/fleet/cluster.ts:62`) is fleet's table;
- a new service would mean a new row in `API_SERVICES`
  (`packages/config/env/src/services.ts`), a new compose entry, a new port and a new boot gate
  for a CRUD surface plus a sync job. That is scaffolding, not capability;
- 22 already places the `MiddlewareKindRegistry` in fleet
  (`apps/api/tier/fleet/src/modules/ingress/`), so the module that gates a kind and the registry
  that accepts it live in one service and share one deploy.

New fleet module:

```
apps/api/tier/fleet/src/modules/extensions/
  extensions.module.ts              createModuleContext, imports what it reads
  controllers/
    extensions.catalog.controller.ts
    extensions.installs.controller.ts
    extensions.convergence.controller.ts   // desired/report (node-facing)
    extensions.mirrors.controller.ts
  services/
    extension-catalog.service.ts
    extension-install.service.ts
    extension-convergence.service.ts
    extension-health.service.ts
  repositories/
    extension-catalog.repository.ts
    extension-install.repository.ts
    extension-node-state.repository.ts
    extension-event.repository.ts
```

### 7.2 Storage

Extension tables live under `packages/schema/src/global/fleet/` (global Postgres; generate with
`bun --cwd packages/schema run db:global:generate`):

```ts
export const extensionPublishers = pgTable('extension_publishers', {
    id: text('id').primaryKey(),                       // `deployer`, `acme`
    displayName: text('display_name').notNull(),
    homepage: text('homepage'),
    /** Trust roots: which signing keys this publisher may use. Phase 1: one row. */
    keyIds: jsonb('key_ids').$type<string[]>().notNull().default([]),
    createdAt: timestamp('created_at').notNull().defaultNow(),
})

export const extensions = pgTable('extensions', {
    id: text('id').primaryKey(),                       // `acme.pg-backups`
    publisherId: text('publisher_id').notNull().references(() => extensionPublishers.id),
    name: text('name').notNull(),
    description: text('description').notNull(),
    kinds: jsonb('kinds').$type<string[]>().notNull(),
    categories: jsonb('categories').$type<string[]>().notNull().default([]),
    latestVersion: text('latest_version'),
    deprecatedAt: timestamp('deprecated_at'),
    createdAt: timestamp('created_at').notNull().defaultNow(),
    updatedAt: timestamp('updated_at').notNull().defaultNow(),
})

export const extensionVersions = pgTable('extension_versions', {
    extensionId: text('extension_id').notNull().references(() => extensions.id, { onDelete: 'cascade' }),
    version: text('version').notNull(),
    manifest: jsonb('manifest').$type<ExtensionManifest>().notNull(),
    manifestDigest: text('manifest_digest').notNull(),
    signature: jsonb('signature').$type<Signature>().notNull(),
    bundleDigest: text('bundle_digest'),
    bundleBytes: integer('bundle_bytes'),
    source: text('source', { enum: ['bundled', 'mirror', 'marketplace', 'local'] }).notNull(),
    publishedAt: timestamp('published_at').notNull().defaultNow(),
    revokedAt: timestamp('revoked_at'),
    revokedReason: text('revoked_reason'),
}, (t) => [primaryKey({ columns: [t.extensionId, t.version] })])

export const extensionInstalls = pgTable('extension_installs', {
    id: uuid('id').primaryKey().defaultRandom(),
    extensionId: text('extension_id').notNull().references(() => extensions.id),
    version: text('version').notNull(),                // exact, pinned
    state: text('state', { enum: ['installed', 'enabled', 'disabled', 'degraded', 'upgrading', 'uninstalling'] }).notNull(),
    source: text('source', { enum: ['bundled', 'mirror', 'marketplace', 'local'] }).notNull(),
    /** Non-secret config only; secret keys live in extension_config_secrets. */
    config: jsonb('config').$type<Record<string, unknown>>().notNull().default({}),
    configVersion: integer('config_version').notNull().default(1),
    grantedPermissions: jsonb('granted_permissions').$type<string[]>().notNull().default([]),
    grantedEgress: jsonb('granted_egress').$type<string[]>().notNull().default([]),
    installedBy: text('installed_by'),
    installedAt: timestamp('installed_at').notNull().defaultNow(),
    enabledAt: timestamp('enabled_at'),
    updatedAt: timestamp('updated_at').notNull().defaultNow(),
})

export const extensionConfigSecrets = pgTable('extension_config_secrets', {
    id: uuid('id').primaryKey().defaultRandom(),
    installId: uuid('install_id').notNull().references(() => extensionInstalls.id, { onDelete: 'cascade' }),
    key: text('key').notNull(),
    value: encryptedText('value').notNull(),
    updatedAt: timestamp('updated_at').notNull().defaultNow(),
}, (t) => [uniqueIndex('extension_config_secrets_key').on(t.installId, t.key)])

/** One row per (node, extension): what that node runs and how it is doing. */
export const extensionNodeState = pgTable('extension_node_state', {
    nodeId: text('node_id').notNull(),
    extensionId: text('extension_id').notNull(),
    version: text('version').notNull(),
    state: text('state', { enum: ['pending', 'active', 'failed', 'stale'] }).notNull(),
    health: text('health', { enum: ['healthy', 'unhealthy', 'unknown'] }).notNull().default('unknown'),
    lastError: text('last_error'),
    reportedAt: timestamp('reported_at').notNull().defaultNow(),
}, (t) => [primaryKey({ columns: [t.nodeId, t.extensionId] })])

export const extensionEvents = pgTable('extension_events', {
    id: uuid('id').primaryKey().defaultRandom(),
    extensionId: text('extension_id').notNull(),
    version: text('version'),
    nodeId: text('node_id'),
    kind: text('kind', { enum: ['lifecycle', 'health', 'dispatch', 'config', 'supply-chain'] }).notNull(),
    severity: text('severity', { enum: ['info', 'warning', 'error'] }).notNull(),
    message: text('message').notNull(),
    metadata: jsonb('metadata').$type<Record<string, unknown>>().notNull().default({}),
    at: timestamp('at').notNull().defaultNow(),
}, (t) => [index('extension_events_extension_idx').on(t.extensionId, t.at)])

export const extensionMirrors = pgTable('extension_mirrors', {
    id: uuid('id').primaryKey().defaultRandom(),
    label: text('label').notNull(),
    url: text('url'),                                   // https, one of url|fileRoot
    fileRoot: text('file_root'),                        // absolute path, air-gapped mirrors
    /** Trust roots this mirror may introduce. Empty = only already-trusted keys. */
    trustedKeyIds: jsonb('trusted_key_ids').$type<string[]>().notNull().default([]),
    enabled: boolean('enabled').notNull().default(true),
    lastSyncedAt: timestamp('last_synced_at'),
    lastSyncError: text('last_sync_error'),
    indexDigest: text('index_digest'),
    createdAt: timestamp('created_at').notNull().defaultNow(),
})
```

Ownership: add every table above to `packages/schema/src/ownership/table-ownership.ts`
under `fleet`. `extension_installs`, `extension_versions` and `extension_node_state` get a
`SHARED_TABLES` entry: writer `fleet`, readers `runtime`, `identity`, `project`, `bff`, reason
"every service must know which contributions are enabled, but only fleet may decide".

Per-node local state (SQLite, under `packages/schema/src/local/` +
`migrations/local`): `extension_node_desired(node_id, revision, payload jsonb, applied_at)` — the
offline fallback described in §4.2.

### 7.3 Contract and API surface

`packages/contracts/fleet/modules/extensions/` (`@deployer/fleet-contracts`, added to
`packages/contracts/fleet/index.ts`).

| Procedure | Method / path | Input | Output |
|---|---|---|---|
| `extensions.catalog.list` | `GET /extensions/catalog` | `{ q?, kind?, source?, cursor? }` | `ExtensionCatalogPage` |
| `extensions.catalog.get` | `GET /extensions/catalog/{extensionId}` | `{ extensionId }` | `ExtensionDetail` |
| `extensions.catalog.versions` | `GET /extensions/catalog/{extensionId}/versions` | `{ extensionId }` | `ExtensionVersion[]` |
| `extensions.installs.list` | `GET /extensions/installs` | `{}` | `ExtensionInstall[]` |
| `extensions.installs.get` | `GET /extensions/installs/{installId}` | `{ installId }` | `ExtensionInstallDetail` |
| `extensions.installs.create` | `POST /extensions/installs` | `{ extensionId, version, config, secrets }` | `ExtensionInstall` |
| `extensions.installs.configure` | `POST /extensions/installs/{installId}/config` | `{ config, secrets? }` | `ExtensionInstall` |
| `extensions.installs.setEnabled` | `POST /extensions/installs/{installId}/enabled` | `{ enabled }` | `ExtensionInstall` |
| `extensions.installs.upgrade` | `POST /extensions/installs/{installId}/upgrade` | `{ version }` | `ExtensionInstall` |
| `extensions.installs.remove` | `DELETE /extensions/installs/{installId}` | `{ installId }` | `{ removed: true }` |
| `extensions.health` | `GET /extensions/installs/{installId}/health` | `{ installId }` | `ExtensionHealth` |
| `extensions.events` | `GET /extensions/installs/{installId}/events` | `{ installId, limit, cursor }` | `ExtensionEventPage` |
| `extensions.contributions` | `GET /extensions/contributions` | `{}` | `ExtensionContributions` |
| `extensions.convergence.desired` | `POST /extensions/convergence/desired` | `{ nodeId }` | `ExtensionDesired` |
| `extensions.convergence.report` | `POST /extensions/convergence/report` | `{ nodeId, revision, entries }` | `{ accepted: true }` |
| `extensions.mirrors.list` / `.add` / `.remove` / `.sync` | `/extensions/mirrors…` | as named | `ExtensionMirror[]` |

Write-path schemas, zod v4, same style as `packages/contracts/project/modules/group/index.ts`:

```ts
export const extensionInstallInputSchema = z.object({
    extensionId: extensionIdSchema,
    version: z.string().regex(/^\d+\.\d+\.\d+(-[0-9A-Za-z.-]+)?$/),
    config: z.record(z.string(), z.unknown()).default({}),
    /** One entry per `access.secrets` key. Values are write-only. */
    secrets: z.record(z.string(), z.string().min(1).max(8192)).default({}),
    /** Escalation acknowledgement: the operator re-approves a wider `access` block. */
    approveEscalation: z.boolean().default(false),
})
```

```ts
export const extensionConvergenceReportSchema = z.object({
    nodeId: z.string().min(1),
    revision: z.number().int().nonnegative(),
    entries: z.array(z.object({
        extensionId: extensionIdSchema,
        version: z.string(),
        state: z.enum(['active', 'failed', 'stale']),
        health: z.enum(['healthy', 'unhealthy', 'unknown']),
        lastError: z.string().max(4000).nullable(),
        reportedAt: z.string(),           // ISO 8601
    })).max(256),
})
```

`extensions.convergence.*` are the only procedures a node-agent calls. They are gated by the
node's own claim (audience `node:<id>`), never by a user session, and they can read and write
nothing but their own `nodeId`.

The BFF composes screen-shaped procedures in `packages/contracts/bff/modules/extensions.ts`
(added to `packages/contracts/bff/index.ts` and the BFF router), following the existing rule that
no procedure forwards a service response:

| Procedure | Screen |
|---|---|
| `extensions.marketplace` | browse: cards + install state + filters |
| `extensions.detail` | one extension: versions, contributions, config schema, readme |
| `extensions.installed` | installed list: state, pinned version, convergence summary |
| `extensions.install` / `uninstall` / `setEnabled` / `configure` / `upgrade` | the mutations above, with the BFF mapping fleet errors to wire codes |
| `extensions.health` | per-node convergence, last errors, recent events |
| `extensions.events` | the log page |
| `extensions.contributions` | the registry view the dashboard and CLI render (never a hardcoded list) |

### 7.4 Catalog sources, mirrors, offline

Three sources, one shape (`SignedManifest` + optional bundle):

- **bundled** — manifests shipped in the image at `packages/extensions/catalog/*.json`, seeded
  into `extension_versions` at boot by fleet (idempotent upsert keyed by digest). Phase 1 is
  *only* this. No network.
- **mirror** — a static directory: `{base}/index.json` (signed list of
  `{id, version, digest, bundle?}`), `{base}/manifests/<id>/<version>.json`,
  `{base}/bundles/<digest>.tar`. Synced by a fleet job, never on the request path. A mirror row
  has exactly one of `url` (`https://` only) or `fileRoot` (an absolute path readable by the
  service) — that is how an air-gapped install works without inventing a second protocol.
- **marketplace** — Phase 3: the same static layout behind a hosted API. It is a mirror with
  accounts and a review pipeline, not a different protocol. That is deliberate: the client code
  written in Phase 2 keeps working.

Offline behaviour: `catalog.list` serves from `extensions`/`extension_versions`; a failed sync
records `lastSyncError` and changes nothing else. **A mirror outage never disables an installed
extension** — execution reads installs, not the catalog.

---

## 8. Dashboard and CLI

### 8.1 Dashboard

New routes, one page plus one generic renderer:

```
apps/dashboard/src/app/(app)/settings/extensions/page.tsx                  browse + installed
apps/dashboard/src/app/(app)/settings/extensions/[extensionId]/page.tsx    detail + config + health
apps/dashboard/src/app/(app)/extensions/[extensionId]/[panelId]/page.tsx   generic panel renderer
```

- Nav: one entry in `ADMIN` (`apps/dashboard/src/lib/nav/nav.ts`) — `{ href: '/settings/extensions' }` —
  and extension panels appear under `/extensions`, never at the root, so a panel cannot shadow a
  core route (the manifest's `route` must start with `/` and the resolver rejects anything that
  collides with a core path).
- Cards show: name, publisher, kinds, pinned version, state badge, health dot, and **which
  nodes are behind** when `degraded`. Never a green dot from an unread source — the same rule as
  `notChecked` in the integrations screens.
- Config form: rendered from the manifest's `config.fields` through `useSettingsSchema`'s
  machinery, i.e. `ValueControl` (`apps/dashboard/src/domains/tree/components/settings/value-control.tsx`).
  Secret fields render as write-only inputs with `configured: true` + masked hint.
- Panels: the generic renderer maps `PanelView` to existing primitives (`DataTable` +
  `PageFrame` from `@deployer/ui/dashboard`, under the table contract in
  `docs/architecture/17-console-contracts.md` §2) and calls the BFF procedure named in the view.
  A panel with a capability the caller lacks is absent, not disabled — and the API refuses it
  independently.
- Capability gating uses what exists today: the caller's grant list from `access.overview`
  (`apps/api/tier/bff/src/modules/access/access.mapper.ts` → `viewer.capabilities`, catalogue
  projected by `access-roles.service.ts`), not a role name. The `useCan` / `lib/access` contract
  in 17 §5 is the target; the extensions pages adopt it when it lands rather than inventing a
  second gate.
- Disabled extension: listed with a "Disabled" badge; every contribution it owns is absent from
  pickers, with the reason available on the detail page. Misconfigured: the install is
  `degraded`, the failing keys are marked, and any operation that would use it fails naming the
  extension and key — never an empty default.
- Health page: a table of nodes × state, last error per node, and the last 200
  `extension_events` rows.

### 8.2 CLI

`apps/cli/src/commands.ts` + `main.ts`, staying a plain API client (`apps/cli/src/api.ts`) —
no extension code is ever loaded into the CLI process:

```
deployer extensions list
deployer extensions search <query>
deployer extensions install <id>[@<version>] [--set key=value] [--secret key] 
deployer extensions enable|disable <id>
deployer extensions configure <id> [--set key=value] [--secret key]
deployer extensions upgrade <id> [--to <version>]
deployer extensions health <id>          # per-node convergence + last errors
deployer extensions logs <id> [-n 100]
deployer extensions uninstall <id>
```

Contributed commands (`cliCommands` in the manifest) are validated against
`extensions.contributions` before registration: the CLI asks the API which commands exist for
this caller and registers a thin commander command that calls the named procedure. If the
procedure is not in the served catalog the command is not registered — a manifest cannot name an
API path that does not exist.

Exit codes follow `docs/architecture/11-cli-as-a-client.md`; a refused install prints the
`ExtensionRefused` reason verbatim (`unknown-signer`, `incompatible-platform`, …).

---

## 9. Phased plan

### Phase 1 — first-party internal registry (no third-party code)

**Build**

1. `packages/extensions` — manifest, kinds, compat, signature (verify only), resolve, errors; specs.
2. `extension_*` tables (catalog, versions, installs, config secrets, node state, events) +
   migration + ownership entries + `SHARED_TABLES` readers.
3. fleet `modules/extensions` — catalog seed from bundled manifests, install/config/enable,
   convergence desired/report, health/events.
4. Registry adapters at each seam: builder, runner, trigger source, notification channel,
   middleware kind, settings field kind (20's `rows` control), provider, panel, CLI command.
5. Convert the three adapters in `builtInChannelAdapters` (Slack, Discord, generic signed
   webhook) plus identity's `push` adapter (`apps/api/tier/identity/src/modules/push/adapters/push-channel.adapter.ts`)
   to bundled manifests — proving the seam on code that already exists, without changing behaviour.
6. One new first-party extension of each class: one `webhook` channel (e.g. `deployer.ntfy`),
   one `in-process` builder wrapper, one `deploy-hook` (`before_release`, observe), one
   middleware kind, one settings field kind, one panel.
7. BFF `modules/extensions` + dashboard pages + CLI commands.
8. `attentionKindSchema` gains `'extension'`; `derive-attention-items.ts` emits degraded installs.

**Acceptance tests**

| Test | Asserts |
|---|---|
| `packages/extensions/src/manifest.spec.ts` | unknown kind, unknown permission, bad id, missing engine → refused |
| `packages/extensions/src/kinds.spec.ts` | every bundled manifest's contributions ⊆ core enums (the drift guard) |
| `packages/extensions/src/resolve.spec.ts` | core > extension; duplicate ids → deterministic winner + `shadowed` |
| `apps/api/shared/.../channels/registry.spec.ts` | a disabled channel kind is an honest `failed` delivery naming the extension |
| `apps/api/tier/runtime/.../builder-registry.spec.ts` | disabled extension builder → `available:false` + reason; `resolve` fails naming it |
| `apps/api/tier/runtime/.../deploy-lifecycle-hook.spec.ts` | `observe` failure does not fail the deployment; `blocking` does, with `extensionId` |
| `apps/api/tier/bff/src/modules/extensions/*.spec.ts` | config read returns `maskedHint` only; install refuses unheld permissions |
| `apps/api/tier/fleet/.../extension-convergence.spec.ts` | partial convergence → `degraded`, new work refused, node named |
| dashboard e2e | browse → install → configure → deploy through the extension builder → disable → deploy fails naming the extension |

**Non-goals:** third-party publishers, network install, upgrade over the wire, signature
enforcement beyond the single first-party key, dynamic code loading, panel iframes.

### Phase 2 — signed bundles and an isolated host

**Build**

1. `packages/extensions/src/bundle.ts` — tar reader, digest, entrypoint rules; `deployer-ext`
   CLI to build/sign a bundle.
2. Ed25519 signing + `extension_publishers.key_ids` trust roots; `extension_versions.revokedAt`
   honoured by convergence.
3. `deployer-extension-host` supervisor (`packages/platform-supervisors/src/extension-host/`),
   `swarm-global`/`swarm-replicated`, labelled `deployer.platform.role=extension-host`,
   read-only rootfs, no Docker socket, overlay-only network, egress allowlist.
4. Worker class over oRPC with `x-deployer-ext-claim` (audience `extension:<id>`); per-node
   sealed config (`sealBox`); convergence of the pinned version.
5. Open the kind enums: `service_runner_type` → `text` + CHECK, `ChannelKind` → `string`,
   contract validators → `z.string().refine(isUsableKind)`.
6. Circuit breaker + `ExtensionFailed` attribution in every service.
7. Mirrors + `extensions.mirrors.sync`; bundled catalog becomes one mirror among others.

**Acceptance tests**

| Test | Asserts |
|---|---|
| `signature.spec.ts` | tampered manifest, wrong key, yanked version → `ExtensionRefused` |
| `bundle.spec.ts` | tag-pinned image, bundle digest mismatch, >32 MiB → refused |
| extension-host e2e | worker crash → install `degraded`, deployment fails naming the extension, attention row exists |
| `convergence.spec.ts` | two-node mesh reaches the pinned version ≤ 60 s; offline node reports `stale` and keeps the old version |
| `revocation.spec.ts` | a revoked version stops converging and disables the install |
| `permission-escalation.spec.ts` | wider `access` on upgrade needs approval; without it, refused |

**Non-goals:** hosted catalog, publisher accounts, panel iframes, middleware/settings-field
contributions from third parties (they execute in core paths and stay first-party).

### Phase 3 — hosted marketplace

**Build**

1. Hosted catalog service implementing the mirror contract; publisher accounts; review
   pipeline (signature + bundle scan + manifest lint) before a version enters `index.json`.
2. Transparency log (append-only, verifiable inclusion) for published digests.
3. Marketplace UI: search, categories, screenshots, install counts, deprecation.
4. Sandboxed panel iframes: `sandbox="allow-scripts"` without `allow-same-origin`, strict CSP,
   postMessage bridge; the parent calls the BFF with the caller's session.

**Acceptance tests**

| Test | Asserts |
|---|---|
| mirror outage | catalog read fails to cache; installed extensions keep running and stay enabled |
| panel isolation | iframe cannot `fetch` the API, cannot read cookies, and a malicious postMessage cannot invoke a procedure the caller lacks |
| uninstall | per-node artifacts, sealed secrets and local rows are gone; second uninstall is a no-op |
| review pipeline | an unsigned or digest-mismatched upload never reaches `index.json` |

**Non-goals:** arbitrary JS in the dashboard or in a service process; extension-defined authz
permissions; extensions reaching the database or the Docker socket; per-tenant private
marketplaces (single-tenant assumption is documented and unchanged); hot reload of `in-process`
code; billing.

---

## 10. Risks and open decisions

1. **`in-process` has no isolation.** Accepted for Phase 1 because the alternative is a
   distributed system for code that already ships in the image. The gate is the publisher
   namespace check, and it must be a hard refusal, not a flag.
2. **Convergence latency vs availability.** Refusing work while a node is behind is correct but
   can surprise an operator mid-rollout. The install detail page must show the blocked nodes
   *before* the deploy is attempted, and the deployment error must name them.
3. **Two vocabularies of "kind"** (`serviceRunnerType` vs `DEPLOYMENT_BUILDER_KINDS`) already
   exist and confuse the catalog. Phase 2's column change is the moment to collapse them; doing
   it earlier touches every write path.
4. **Settings field kinds stay a closed core container set.** That is a deliberate ceiling: a
   field kind that needs new React is a core change. If a real need appears, add a primitive, not
   an escape hatch.
5. **`extensions.convergence.*` must not become a general node API.** It reads and writes one
   `nodeId`, and the claim's audience is the node — enforced where the claim is verified, not in
   the handler.

---

## See also

- [23a — Extension examples](./23a-extension-examples.md) — five first-party manifests worked end to
  end: channel, builder, middleware kind, registry provider, panel + CLI.
- [03 — Configurator protocol](./03-configurator-protocol.md) — the node-dials-out rule and the
  three-version negotiation this doc reuses.
- [07 — Swarm runtime](./07-swarm-runtime.md) §7.4 — `node-local` vs `mesh-wide` placement.
- [09 — Implementation plan](./09-implementation-plan.md) — replace, never bridge.
- [14 — Orchestrator](./14-orchestrator.md) — who may serve before the database exists.
- [17 — Console contracts](./17-console-contracts.md) §5 — capability gates, page frame, the
  denial list a panel must obey.
- [20 — Service settings model](./20-service-settings-model.md) — the settings registry, its
  `SettingControl`/`RowsControl`, and the `SettingSpec` an extension's config and field kinds
  are a restricted projection of.
- [21 — Settings diff engine](./21-settings-diff-engine.md) — the change-set vocabulary a config
  write reports before it is applied.
- [22 — Network middleware](./22-network-middleware.md) §3 — `MiddlewareKind` and
  `MiddlewareKindRegistry`; §4 — deny-by-default compile and inert definitions.
- [Access requirements](./access-requirements.md) — permissions are code, roles are data, scopes
  and conditions are plugins.
- [Secrets lifecycle](./secrets-lifecycle.md) — rotation without cutting off nodes.
