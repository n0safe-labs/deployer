# 22 — Network middleware: definitions, chains, routes

> **Status:** target design. Nothing here is implemented yet; every claim about
> today's code cites the file it comes from.
> **Scope:** the HTTP ingress only (the `http` section of the Traefik dynamic
> configuration). TCP/UDP routers and mesh policy are out of scope.
> **Answers:** how an operator composes per-service and per-route middleware in a
> `docs/architecture/18-ingress-lanes-and-domains.md` world, how that survives a
> per-environment override, what the ingress can actually enforce, and how a
> change is validated, diffed and rolled back.
>
> **Normative corrections** — `24-extensibility-program.md` §24.7 and the verified catalogue
> `22a-middleware-kind-catalog.md`:
> - `ChangeSeverity`, `CapabilityFacts` and `KindDescriptor` are the definitions in §24.7.1.
> - `ipWhiteList` **is still enforced by Traefik 3.6** (deprecated, logs a warning, returns 403);
>   the product still refuses it, for removal-path reasons, not because it is inert.
> - `stripPrefix.forceSlash` is honoured with a warning; `headers.sslRedirect` is silently
>   ignored and is not offered; `circuitBreaker` has no `RequestCount()`.
> - Canary requires `LaneTraefikConfig.http.services` to accept a `weighted` service before the
>   contract can save it (H6).
> - A chain is an aggregate with its own resolver, never a `merge` setting (D6).
> - `forwardAuth` needs `service.ingress` in the authz catalogue, a target allowlist and
>   `trustForwardHeader` always emitted (H4, D7).
> - Publishing is per-tenant serialized with one atomic swap; a refused document keeps that
>   tenant's last good routes (H3).

---

## 1. What exists, and what it cannot express

| Fact | Where |
| --- | --- |
| Routers are `(route, lane)` pairs built in one pure function; the only middleware input is a flat `middlewares: string[]` on the route plus a `Record<string, unknown>` of raw Traefik definitions | `platform-ingress/services/lane-traefik-config/lane-traefik-config.ts` (`LaneRoute`, `LaneConfigInput`, `buildLaneTraefikConfig`) |
| The one real router set hard-codes its middleware names (`strip-prefix-*`, `strip-platform-api`, `platform-setup-redirect`) and their definitions inline | `traefik/services/traefik-ingress-config/traefik-ingress-config.service.ts` (`toLaneRoute`, `STRIP_PREFIX`, `SETUP_REDIRECT_MIDDLEWARE`) |
| Per-service hosts come from `service_domain_mappings` and are upserted by host; the route row carries a free-form `middleware` JSON column that nothing renders | `domain/services/domain-routing/domain-routing.service.ts` (`syncServiceRoutes`, `existingByHost`), `packages/schema/src/global/traefik/index.ts` (`traefikDomainRoutes.middleware`) |
| A middleware builder exists, but it is a fluent one-shot: one name → one config, no ordering contract, no reference semantics | `traefik/config-builder/builders/middleware-builder.ts` |
| A middleware library exists, but its "chains" are three fixed presets (`getApiChain`, `getWebAppChain`, `getAdminChain`) that embed hard-coded order and naming | `traefik/services/traefik-middleware-library.service.ts` |
| Middleware rows have a coarse `type` enum (`auth \| compression \| headers \| ratelimit \| redirect \| custom`) and no per-environment value; the unique index is `(service_id, name)`, which does not constrain `service_id IS NULL` rows at all in Postgres | `packages/schema/src/global/traefik/index.ts` (`traefikMiddlewares`) |
| The only ingress validator parses a YAML document and checks structural emptiness; it knows nothing about kind, order, capability or matchers | `traefik/services/traefik-validation.service.ts` (`validateTraefikConfig`) |
| The tree already models ordered, inherited middleware names with a merge mode (`routing.middlewares`) and per-`envKind` values, narrowed by policy | `apps/dashboard/src/domains/tree/core/catalog.ts` line 289, `tree/schema/default-schema.ts` lines 107-116, `tree/settings-previews/settings.ts` (`resolveSetting`), `tree/routing-policy/policy.ts` (`effectiveValue`) |
| The runtime is Traefik v3.6 (`traefik:v3.6.10`), one ingress task per node (`node-local` scope) | `infra/docker/compose/common/api/docker-compose.config.yml` line 25, `apps/api/shared/AGENTS.md` (supervisor table), `supervisors/platform/traefik/traefik.supervisor.spec.ts` line 197 |
| Public TLS is either terminated by the edge or by ACME on `public-tls`; the builder already branches on it | `edge/edge-provider.ts` (`EdgeIngressPlan.tls`), `lane-traefik-config.ts` (`publicAcme`) |

Five defects follow directly:

1. **No reference identity.** A name in `middlewares[]` has no schema, no owner and
   no place to be reused; the compiler passes it through untouched.
2. **No order model.** Order is the array order of whichever code path wrote the
   array, so two writers (domain sync and platform routes) cannot both be right.
3. **No environment dimension.** `traefik_middlewares.config` is one JSON document
   for every environment. Staging cannot have a 5 r/s limit while production has
   100 r/s without duplicating the object.
4. **No capability check.** `ipWhiteList` is still declared in
   `traefik/interfaces/middleware.interfaces.ts`; Traefik 3.6 still enforces it but logs
   a deprecation warning, so nothing moves it off the removal path. `redirectScheme` is
   offered on an edge that already terminates TLS, where it loops.
5. **No impact surface.** A middleware edit is invisible until the next poll; the
   operator cannot see which routes change.

The design below keeps every existing mechanism that is already correct (lanes,
reserved hosts, the pure lane compiler, the manifest/diff conventions) and adds
the three layers those defects are missing.

---

## 2. The model: definitions, chains, routes

Three objects, one direction of reference:

```
MiddlewareDefinition (named, typed, reusable)
        ▲ ref
MiddlewareChain  ── entries: [ { definition, position, overrides } ]
        ▲ ref
IngressRoute     ── matcher + target + tls + chain refs (+ split)
```

An **override** never mutates the definition. A route decides *which* definitions
and *in what order*; a value decides *how*. Retuning is a value write, reordering
is a chain write, and neither silently rewrites the other. That separation is what
makes the diff in §8 route-level instead of "the whole config changed".

### 2.1 `MiddlewareDefinition`

```ts
type MiddlewareDefinition = {
    id: string                    // uuid, stable
    name: string                  // [a-z][a-z0-9-]{1,62}, unique per scope
    kind: string                  // registry key, e.g. 'rateLimit'
    kindVersion: number           // the schema version the config was written against
    scope: { kind: 'global' } | { kind: 'group'; groupId: string }
                                | { kind: 'service'; serviceId: string }
    owner: 'operator' | 'generated'
    description: string | null
    config: Record<string, unknown>   // validated by the kind schema
    enabled: boolean
}
```

`scope` replaces the current `isGlobal: boolean` + nullable `serviceId` pair. The
group scope is the only addition to today's model, and it is what "inheritance
from project/group" needs a storage home for.

**Values, per environment.** A definition carries a base `config` and any number
of scoped value rows:

```ts
type MiddlewareValue = {
    definitionId: string
    scope: { kind: 'global' } | { kind: 'group'; groupId: string } | { kind: 'service'; serviceId: string }
    envKind: 'production' | 'staging' | 'development' | 'custom' | null
    config: Record<string, unknown>   // partial; merged over the next-lower layer
}
```

`envKind` is the same vocabulary the tree already stores in
`group_settings.env_kind` (`packages/schema/src/global/project/group.ts` line 86) and
resolves through the same tier rule (`tree/core/types.ts`, `tierOf`). One environment
vocabulary in the product, not two.

### 2.2 `MiddlewareChain`

```ts
type MiddlewareChain = {
    id: string
    name: string                  // [a-z][a-z0-9-]{1,62}
    scope: DefinitionScope        // same union as above
    owner: 'operator' | 'generated'
    entries: ChainEntry[]         // ordered; position is authoritative
    enabled: boolean
}
type ChainEntry = {
    definitionId: string
    position: number              // 0-based, contiguous
    overrides: Record<string, unknown>  // this chain's delta on the definition
}
```

Every chain compiles to a single **Traefik `chain`** object, so the order the
operator sees is the order Traefik applies. Inside a chain Traefik
runs the middlewares in declared order for the request and in reverse for the
response; that asymmetry is why `compress` is last and `headers` is before it.

### 2.3 `IngressRoute`

The route is a matcher plus a target plus references. It replaces
`traefikDomainRoutes`' `hostRule`/`pathRule`/`middleware` triple with a structured
shape and keeps the existing row (fleet-owned, `table-ownership.ts` line 225) as
its storage.

```ts
type IngressRoute = {
    id: string
    owner: 'operator' | 'generated'
    source: 'platform' | 'mapping' | 'deploy' | 'preview'
    sourceRef: string | null      // mapping id, deployment id, preview key
    matcher: {
        hosts: string[]           // normalized, lowercase, no trailing dot
        pathPrefix: string | null // '/v1', null = whole host
        methods: string[]         // [] = any
        headers: Record<string, string>  // header matcher, {} = none
    }
    priority: number | null       // null = computed (§5.2)
    target:
        | { serviceId: string; port: number; protocol: 'http' | 'https' }
        // An origin outside the overlay (an ExternalName Service such as a CDN).
        // Compiles to a loadBalancer URL; exclusive with a port and a split.
        | { serviceId: string; externalUrl: string; protocol: 'http' | 'https' }
    split: SplitRef | null        // §5.4, mutually exclusive with a plain target
    chains: string[]              // chain ids, applied in this order
    tls: 'inherit' | 'acme' | 'edge' | 'none'
    redirects: RedirectRule[]     // §2.4
    visibility: 'private' | 'public'
    enabled: boolean
}
```

A target is either a service port on the overlay or an external http(s) origin. The
external form renders one `loadBalancer` server with that URL, keeps the owning
`serviceId`, and carries no port; it is refused when combined with a split or a port.

### 2.4 Redirects on the route, not in a chain

A redirect is a *router-level* decision: it fires before the request reaches a
backend, and its matcher is the route's matcher. Modelling it as an ordinary
chain entry would let it run after `stripPrefix`, which is never what an operator
means. The route therefore carries up to two rules:

```ts
type RedirectRule =
    | { kind: 'scheme'; to: 'http' | 'https'; permanent: boolean }
    | { kind: 'regex'; regex: string; replacement: string; permanent: boolean }
```

They compile to `redirectScheme` / `redirectRegex` middlewares that the compiler
prepends to the route's chain, ahead of every definition. A route with a scheme
redirect and `tls: 'none'` is refused (§4.2).

### 2.5 Scope and precedence — one rule, written once

Resolution mirrors `effectiveValue` in `apps/dashboard/src/domains/tree/routing-policy/policy.ts`
so the dashboard, the API and the tests cannot disagree.

**Levels**, outermost first:

```
root project group → … → service's group → service → route
```

`service` and `route` enter only for chain composition; value resolution stops at
the definition's nearest scope.

**Value precedence** for one definition on one route, for environment `E`:

```
1. chain-entry overrides of the nearest entry that names the definition
2. value rows with envKind = E, nearest scope first, merged over
3. value rows with envKind = null, nearest scope first, merged over
4. the definition's base config
5. the kind schema's defaults
6. any level with `enforced: true` wins over 1-3 and below may not remove it
```

Steps 2 and 3 compose by key (a staging value that only sets `average` keeps the
production base's `burst`), which is the merge behaviour the tree already
implements in `mergeValues` (`tree/settings-previews/settings.ts` line 74).

**Chain precedence** is append-only:

```
chain(route) = dedupeByDefinition(
    chainEntries(root) + … + chainEntries(group) + chainEntries(service) + route.chains
)
```

- Concatenation is root → leaf, so a group's baseline runs first and a service
  appends.
- A repeated definition keeps its **first** position and the nearest entry's
  overrides. Position stability matters: moving a middleware is an explicit
  reorder, never a side effect of adding it lower down.
- A level may set `routing.chains.mode = 'override'` instead of appending. That
  is refused while any ancestor enforces a chain (the policy path in `tree/routing-policy/policy.ts`
  already blocks the same shape for `override` keys; `validateWrite` in
  `tree/settings-previews/settings.ts` line 212 is the function to extend).
- The route always appends last, so a route-specific middleware can never jump
  ahead of an inherited security definition. If an operator needs that, they
  edit the chain, not the route.

**Why this rule and not "nearest wins" for chains.** With nearest-wins, adding a
group-level `rateLimit` would silently remove the root's `ipAllowList` from every
service below it. Append-only makes adding a middleware a safe operation; the
only destructive operation is an explicit `override`, which the policy engine can
already refuse.

### 2.6 Generated versus operator objects

| Object | Id | Who writes it | Rename rule |
| --- | --- | --- | --- |
| platform routes | `platform-*`, fixed names (`platform-api`, `platform-web-console`, …) | `TraefikIngressConfigService` | never renamed; the constant is the name |
| mapping routes | derived from `sourceRef` + host | `syncServiceRoutes` upsert-by-host | a host change deactivates the old row and creates a new one — no rename path exists today (`existingByHost`) and none is added |
| preview routes | `sourceRef = preview:<name>` | `addPreviewRoute` / `removePreviewRoute` | same as mapping; promotion is `promotePreviewToStable`, which writes a mapping and lets sync supersede the preview |
| operator routes | uuid | the API | freely renamed; the uuid is the identity |

The dashboard must render a generated route read-only with a link to its source
("Edit the domain mapping", "Edit the deployment"), because an inline edit would
be overwritten by the next sync — the same honesty rule the console applies to
policy-derived values (`tree/routing-policy/policy.ts`, `source.kind`).

---

## 3. The kind registry (planned)

A kind is data plus four functions. It is the *only* place that knows a Traefik
key.

```ts
// apps/api/tier/fleet/src/modules/ingress/kinds/kind.ts
export type MiddlewareKind = {
    /** Stable registry key, e.g. 'rateLimit'. Stored on the definition. */
    id: string
    /** Bump when the schema changes incompatibly; old rows keep their version. */
    version: number
    label: string
    description: string
    /** What the UI renders. Pure data, like tree/schema/types.ts Control. */
    schema: z.ZodType<Record<string, unknown>>
    /** Cross-field checks the schema cannot express. Returns [] when valid. */
    validate: (config: Config, ctx: KindContext) => ValidationIssue[]
    /** The Traefik key this renders to, and where it attaches. */
    render: (config: Config, ctx: RenderContext) => RenderedMiddleware
    requirements: Requirements
    /** Order bucket; see §4.3. */
    phase: 0 | 1 | 2 | 3 | 4 | 5
}
export type RenderedMiddleware =
    | { attach: 'middleware'; key: string; value: Record<string, unknown> }
    | { attach: 'service'; key: 'weighted' | 'loadBalancer'; value: Record<string, unknown> }
export type Requirements = {
    /** Minimum Traefik minor, e.g. '3.6'. */
    traefik?: string
    /** Needs a TLS-serving lane to be meaningful. */
    tls?: boolean
    /** Needs the ingress to be able to dial an address (forwardAuth). */
    egress?: 'mesh' | 'any'
    /** One counter per ingress task: state is not shared across nodes. */
    perTaskState?: boolean
    /** Reads a secret (basicAuth users, forwardAuth TLS client cert). */
    secret?: boolean
}
export type CapabilityFacts = {
    traefikVersion: string            // parsed from DEPLOYER_TRAEFIK_IMAGE
    tls: 'edge' | 'acme' | 'none'     // EdgeIngressPlan.tls
    lane: 'local' | 'private' | 'public'
    ingressTasks: number              // node-local ⇒ one per node
    canDial: (address: string) => boolean
    secretsAvailable: boolean
}
```

`validate` receives a `KindContext` with the other definitions in the same chain,
because the real errors are cross-definition (two auths, retry without buffering).

### 3.1 Built-in kinds

Every one of these already has a config type in
`traefik/interfaces/middleware.interfaces.ts`, and most have a builder method in
`middleware-builder.ts`. The registry makes the mapping explicit and adds the
checks that were missing.

| Kind | Renders | Phase | Notes the validator enforces |
| --- | --- | --- | --- |
| `rateLimit` | `rateLimit` | 3 | `average >= 1`; `burst >= average`; `period` matches `/^\d+(ms|s|m|h)$/`; `perTaskState` ⇒ warning on a multi-node ingress |
| `inFlightReq` | `inFlightReq` | 3 | `amount >= 1`; `sourceCriterion` at most one of `ipStrategy`/`requestHeaderName`/`requestHost` |
| `ipAllowList` | `ipAllowList` | 1 | CIDRs parse; **`ipWhiteList` is not a kind** — declared in `middleware.interfaces.ts`, still enforced by 3.6 with a deprecation warning, refused here so it cannot be added to a new chain (§4.1) |
| `basicAuth` | `basicAuth` | 1 | `users[]` non-empty or `usersFile` set, never both; `htpasswd` lines match `user:hash`; `secret` required |
| `forwardAuth` | `forwardAuth` | 1 | `address` is an absolute URL on a reachable host; `tls` client cert pair is either both or neither; cannot coexist with another auth kind |
| `digestAuth` | `digestAuth` | 1 | same coexistence rule |
| `headers` | `headers` | 2 | `stsSeconds > 0` requires TLS; `frameDeny` and `customFrameOptionsValue` are exclusive; `customRequestHeaders` cannot set `Host` |
| `cors` | `headers` (the CORS subset) | 2 | `accessControlAllowCredentials` + `*` origin is refused; `accessControlAllowOriginListRegex` uses Go regexp |
| `compress` | `compress` | 5 | `excludedContentTypes` are MIME types; at most one `compress` per chain |
| `redirectScheme` | `redirectScheme` | 0 | route-level only (§2.4); requires `tls !== 'none'`; on `tls: 'edge'` requires the edge to forward the original scheme |
| `redirectRegex` | `redirectRegex` | 0 | Go regexp; replacement must be a URL for cross-host redirects |
| `stripPrefix` | `stripPrefix` | 0 | prefix starts with `/`; stripping a prefix the matcher does not carry is a warning |
| `addPrefix` | `addPrefix` | 0 | one `addPrefix` per chain; `stripPrefix` + `addPrefix` of the same string is a no-op warning |
| `replacePath` | `replacePath` | 0 | exclusive with `replacePathRegex` |
| `replacePathRegex` | `replacePathRegex` | 0 | Go regexp |
| `retry` | `retry` | 4 | `attempts >= 1`; `initialInterval` parses; without `buffering` and with a body-carrying method ⇒ warning |
| `buffering` | `buffering` | 3 | `mem*Bytes <= max*Bytes`; one per chain |
| `circuitBreaker` | `circuitBreaker` | 4 | expression parses against Traefik's `RequestCount()/NetworkErrorRatio()/ResponseCodeRatio()` grammar; `checkPeriod`/`fallbackDuration`/`recoveryDuration` parse |
| `trafficSplit` | `weighted` service | — | §5.4; not a chain entry, attaches to the route's target |

Traefik keys are case-sensitive (`ipAllowList`, `inFlightReq`,
`circuitBreaker`). The renderer is the only place they appear.

### 3.2 Capability checks

`requirements` is checked against `CapabilityFacts` on every compile, per lane,
because a route exists once per visible lane:

| Requirement | Refusal |
| --- | --- |
| `tls` and `facts.tls === 'none'` | "This header needs HTTPS, and no lane serves HTTPS." |
| `tls: 'edge'` + `redirectScheme` to `https` | "The edge already terminates TLS; redirecting again loops unless the edge forwards the original scheme (`X-Forwarded-Proto`)." |
| `perTaskState` and `facts.ingressTasks > 1` | Warning, not a refusal: "The limit is per ingress task; N tasks allow N× this rate." |
| `egress` and `!canDial(address)` | Refusal: the ingress cannot reach the auth service. |
| `secret` and `!secretsAvailable` | Refusal at save time, not compile: the operator must connect a secret store. |
| `traefik` above `facts.traefikVersion` | Refusal: "This middleware needs Traefik ≥ X.Y." |

`facts` is derived from what the runtime reports, not from a constant:
`DEPLOYER_TRAEFIK_IMAGE` (`infra/docker/compose/common/api/docker-compose.config.yml`
line 25), `EdgeProviderRegistry.ingressPlan(lanes).tls`
(`edge/edge-provider.ts`), and the supervisor's replica count (`node-local` ⇒ one
per node, per `apps/api/shared/AGENTS.md`).

### 3.3 The extension seam (no marketplace)

A kind is registered into `MiddlewareKindRegistry` at module construction, exactly
the way edge providers register into `EdgeProviderRegistry`
(`edge/edge-provider.ts`). The seam is:

```ts
export class MiddlewareKindRegistry extends Context.Service<…>()('fleet/MiddlewareKindRegistry') {
    static readonly live = class {
        register(kind: MiddlewareKind, source: 'builtin' | 'extension'): void
        get(id: string, version?: number): MiddlewareKind | null
        list(): MiddlewareKindInfo[]   // for GET /ingress/kinds
    }
}
```

Rules that keep it safe without a marketplace:

1. A registered kind must carry `source: 'extension'` and a `provider` name; the
   list endpoint returns them, so the UI can label the origin.
2. Extension kinds may only render to a `key` that is on the runtime's known set.
   The registry loads the set from a static allow-list generated from the Traefik
   version (`kinds/traefik-v3.6.keys.ts`, planned); an unknown key is refused at
   registration, not at publish time.
3. A definition stores `kind + kindVersion`, so a registry that loses a kind
   leaves those definitions inert and the compiler reports them — never silently
   applies a newer schema to an old document.
4. No network install, no signed bundle, no discovery. A third party adds a
   renderer to the allow-list in a release. That is the whole seam; a marketplace
   would change the trust model, not this interface.

---

## 4. Safety

### 4.1 Deny by default

The compile of a chain is **all-or-nothing**:

- unknown `kind` → `UnknownMiddlewareKind` (422 at save, `false` at compile);
- known kind, missing required key → `MiddlewareContractInvalid` (the existing
  error class in `traefik/errors/middleware.error.ts`);
- a definition whose `kindVersion` has no schema → `MiddlewareVersionUnsupported`;
- a kind that the current runtime cannot enforce → `MiddlewareUnsupported`.

A route with any refused entry is **not published**. The ingress keeps serving the
last good configuration — the HTTP provider already behaves that way by design
(`traefik-ingress-config.service.ts` header comment: "a node that loses the API
keeps routing with the last configuration it fetched"). Silently dropping the
offending middleware would remove an auth check while the router still deploys,
which is the failure `parseMiddlewareConfiguration` already refuses to commit for
malformed JSON (`traefik-sync.service.ts` lines 146-158).

### 4.2 Reserved hosts, labels and paths

Hosts and labels are already centralized: `reservedHosts`, `isReservedHost`,
`isReservedLabel` in `platform-ingress/services/reserved-hosts/reserved-hosts.ts`, applied by
`withoutReservedHosts` in `traefik-ingress-config.service.ts`. Reuse them
unchanged for operator routes.

Paths are the gap. Add one list, one function:

```ts
// platform-ingress/services/reserved-paths.ts
export const RESERVED_PATHS = [
    PLATFORM_WEB_CONSOLE_PATH,        // '/manage/web-app'
    '/setup/done',                    // SETUP_DONE_PATH
    '/internal/ingress/traefik-config',
    '/health',                        // liveness/readiness of platform services
] as const
export function conflictsWithReservedPath(pathPrefix: string, platformHost: boolean): boolean
```

A tenant route may use any path on its own host; a route that claims a **platform
host** may not claim a reserved prefix unless it is the platform route itself
(owner `platform`). The API surface's configured path
(`surfaces.api.path`, `ingressSurfacesSchema` in
`packages/contracts/entities/src/entities/ingress/lanes.schema.ts`) is added to the list
at compile time, because the operator can change it.

### 4.3 Ordering conflicts

Three rules, in increasing severity:

1. **Out of phase** (warning). A chain whose entries' `phase` values decrease is
   accepted but flagged: `retry` before `ipAllowList`, `compress` in the middle.
   The explanation tells the operator the response direction is reversed.
2. **Known incompatibility** (error):
   - two auth kinds (`basicAuth`, `forwardAuth`, `digestAuth`) in one chain;
   - `redirectScheme` both on the route and inside a chain;
   - `compress` twice;
   - `replacePath` and `replacePathRegex` together;
   - `stripPrefix` + `addPrefix` of the same string (a no-op that hides intent);
   - a chain that references a chain (the compiler inlines; nesting would create a
     second order authority).
3. **Semantic risk** (warning that requires an acknowledgement checkbox):
   - `retry` with `POST`/`PUT`/`PATCH` and no `buffering`;
   - `circuitBreaker` on a route with a single backend and no fallback;
   - `rateLimit` on a node-local ingress with more than one node (§3.2);
   - `forwardAuth` with `trustForwardHeader: true` on a public lane.

The rule set lives next to the kinds (`kinds/conflicts.ts`, planned) so the save endpoint,
the compile and the dashboard preview call the same function.

### 4.4 Matcher conflicts

Two routers with the same normalized matcher and the same priority are
non-deterministic in Traefik; `PRIORITY` constants exist in
`traefik-ingress-config.service.ts` precisely because equal-length `Host()` rules
have undefined precedence (`reserved-hosts.ts` header comment says the same).

Compile-time check, over the whole candidate set (not one route at a time):

```
key = (sorted hosts, pathPrefix, sorted methods, sorted headers)
if two enabled routes on the same lane have the same key and the same priority:
    → MatcherConflict (422), naming both route ids and their sources
```

Allowed overlaps require a differentiator, and then the priority is computed so
the narrower wins:

| Differentiator | Priority |
| --- | --- |
| explicit `priority` | as written |
| path prefix | `1000 + pathPrefix.length` (existing convention) |
| method matcher | + 10 |
| header matcher | + 5 per header |
| host-only route | 1 |

The platform's own priorities (console 2000, setup 3000, setup redirect 3100)
stay above tenant routes; a tenant route may not set a priority ≥ 2000 without
the `ingress:manage-platform` capability.

### 4.5 Validation before publish

The publish pipeline is a pure function followed by one write:

```
snapshot = compile(scope, envKind)          // buildLaneTraefikConfig + renderers
  ├─ kind schema validation                 (§3)
  ├─ cross-entry conflicts                  (§4.3)
  ├─ capability check per lane              (§3.2)
  ├─ matcher conflict check                 (§4.4)
  ├─ reserved host/path check               (§4.2)
  └─ YAML round-trip
        TraefikConfigBuilder.load(stringify(snapshot))
        validateTraefikConfig(...)           // existing structural validator
```

Then, and only then, the writer is called. Two writers exist and both are
already atomic:

- swarm: the HTTP endpoint returns the snapshot; Traefik polls and swaps.
- compose/operator: `ManagedIngressConfigPublisher.publish()` writes
  `dynamic-lanes.yml` through a temp file + rename
  (`managed-ingress-config-publisher.service.ts` lines 63-72).

Add one step to the publisher: store the candidate's content hash and keep the
previous file as `<file>.prev` before the rename. Rollback is then a rename, not
a recompile.

### 4.6 Rollback

Three levels, chosen by blast radius:

| Trigger | Rollback |
| --- | --- |
| validation refuses the candidate | nothing is written; the last good config keeps serving |
| publish succeeds, behaviour is wrong | reintroduce the previous chain version (definitions and chains are versioned rows, see §7) |
| the file was written but is unusable | `ManagedIngressConfigPublisher` restores `<file>.prev` on the next tick when the new file fails the parse check |

A snapshot row (`ingress_config_snapshots`, §7) is written for every successful
publish with the compiled JSON, the hash, the actor and the reason. Restoring one
is a normal publish of that document through the same pipeline, so it cannot
reintroduce a config that the current registry would refuse.

---

## 5. Routes

### 5.1 Matcher

The matcher is normalized at write time, not at render time:

- hosts: `normalizeHost` (lowercase, no trailing dot) and deduplicated;
- path prefixes: leading `/`, no trailing `/` except root;
- methods: upper-case, from the fixed set;
- headers: header names lower-case, values as written.

Rendering joins them in a fixed order so a golden config is stable:

```
(Host(`a`) || Host(`b`)) && PathPrefix(`/v1`) && Method(`POST`) && Header(`x-canary`, `1`)
```

`hostRule`/`pathRule` in `traefikDomainRoutes` are derived columns for the
migration phase only; the compiler reads the structured matcher.

### 5.2 Rule, not route, per lane

`buildLaneTraefikConfig` already produces one router per `(route, lane)` and picks
the entrypoint (`LANE_ENTRYPOINTS`) and TLS (`public-tls` + ACME). Keep that
function as the single lane authority. The middleware list it receives is now
`renderChain(route)`, computed once per route and reused by every lane, except
for the existing public-only additions (`publicMiddlewares`) which stay a
separate field.

### 5.3 Previews

A preview is a route with `source: 'preview'` and a distinct host
(`pr-142.shop.example.com`, pattern from `previews.urlPattern` in
`tree/settings-previews/previews.ts`). It shares the service chain, because a preview of a service
must exercise the same auth and limits — otherwise the preview proves nothing.
Two differences are allowed and explicit:

- `enabled` is driven by the preview lifecycle (`addPreviewRoute`,
  `removePreviewRoute`, `promotePreviewToStable` in `domain-routing.service.ts`);
- a preview may carry `protections` from `PreviewDefaults` (sign-in, token) which
  the compiler renders as `forwardAuth`/`basicAuth` **prepended** to the shared
  chain, never replacing it.

Promotion writes a mapping and lets `syncServiceRoutes` retire the preview row by
host. No route is renamed.

### 5.4 Blue/green and canary

Both are one router with a weighted backend, not two routes:

```yaml
http:
  services:
    svc-shop:
      weighted:
        services:
          - name: svc-shop-stable
            weight: 90
          - name: svc-shop-canary
            weight: 10
```

This is already expressible: `ServiceBuilder.weighted` and the
`WeightedConfig` interface exist (`traefik/config-builder/builders/service-builder.ts`
lines 48-56), and the round-trip test covers a canary
(`service-builder.spec.ts` line 366). The chain lives on the router, so **both
colours share it**, which is the property that makes a canary meaningful.

The `trafficSplit` kind (registry, §3.1) renders the weighted service. It is
attached to the route's `split`, not to `chains`, because a Traefik middleware
cannot change a backend weight. `releases.rollout` (`tree/core/catalog.ts` line 313)
selects the strategy; the split percentages are route state, because they change
per rollout, not per environment.

A canary that needs a *different* chain (for example, an internal-only auth) is a
second route with the same host and a header matcher
(`Header('x-canary','1')`) and priority + 1. The matcher-conflict check requires
that differentiator; otherwise the two backends would fight for the same request.

---

## 6. Compilation, publishing, and what the runtime receives

```
IngressCompiler.compile(scope, envKind):
  routes   = platformRoutes ++ mappingRoutes ++ deployRoutes ++ previewRoutes ++ operatorRoutes
  chains   = resolveChains(routes)                 // §2.5
  render   = for each route: renderRedirects ++ renderChains ++ renderSplit
  middlewares = dedupe by rendered id             // one Traefik object per definition
  config   = buildLaneTraefikConfig({ lanes, domains, routes: rendered, services, middlewares, … })
```

Two naming rules, both deterministic:

- middleware id: `mw-<definitionId first 8>-<kind>` — stable across publishes so
  a diff of the YAML only shows real changes;
- router id: `<route.name>-<lane>` — unchanged from `buildLaneTraefikConfig`.

Because the ids are stable, the compiled document is diffable with a plain
structural diff, which §8 consumes.

A single definition used by ten routes renders **once**; the ten routers
reference the same middleware name. That is what "reusable across services"
means at the Traefik level. A definition whose value differs per environment
renders one object per environment, and the environment is part of the compile
input, not part of the id.

---

## 7. Diff and impact (`21-settings-diff-engine.md`)

`21` will own the generic settings diff. The ingress contributes one provider and
one report shape; it must not implement a second diff engine.

```ts
// apps/api/tier/fleet/src/modules/ingress/diff/ingress-diff.ts
export type IngressChangeSet = {
    routes: RouteDelta[]
    chains: ChainDelta[]
    definitions: DefinitionDelta[]
    summary: { added: number; removed: number; changed: number; risky: number }
}
export type RouteDelta = {
    routeId: string
    change: 'added' | 'removed' | 'changed'
    before: CompiledRoute | null
    after: CompiledRoute | null
    /** Structural deltas, path-addressed: 'matcher.pathPrefix', 'chains[2]', 'target.port'. */
    fields: { path: string; before: unknown; after: unknown }[]
    impact: RouteImpact
}
export type RouteImpact = {
    hosts: string[]
    rule: string
    precedence: { priority: number; beats: string[]; losesTo: string[] }
    backends: { url: string; weight: number }[]
    /** The chain as the request will meet it, in order. */
    steps: {
        position: number
        definitionId: string
        kind: string
        phase: number
        summary: string          // "rate limit 100 r/s, burst 50"
        fromNodeId: string       // where the entry was inherited from
        enforced: boolean
    }[]
    risks: { severity: 'warning' | 'problem'; message: string; fix: string | null }[]
}

export interface IngressDiffSource {
    readonly compile: (scope: IngressScope, envKind: EnvKind) => Effect.Effect<CompiledIngress, CompileFailure>
    readonly diff: (before: CompiledIngress, after: CompiledIngress) => IngressChangeSet
    /** The settings rows this change depends on, so 21 can mark sections dirty and invert the map. */
    readonly settingsTouched: (change: IngressChangeSet) => readonly { nodeId: string; key: string }[]
}
```

What `21` gets from this, and what it must provide:

| `21` provides | Ingress returns |
| --- | --- |
| a candidate state (settings + definitions + chains, before/after) | `IngressChangeSet` |
| the affected-node walk | `settingsTouched` for the inverse "which routes does this setting reach" |
| the change-set renderer | `RouteImpact` sentences: "3 routes lose their rate limit", "the console route now returns 401 for `/api`" |

The explanation is the same shape as `decisionTrail` in
`apps/dashboard/src/domains/tree/network/network.ts` (lines 713-855): an ordered list of
steps, each with `outcome`, `sentence`, `tone` and a target that opens the object
that decides it. Reusing that type means one renderer serves network policy and
middleware chains.

---

## 8. API contracts

New contract module `packages/contracts/fleet/modules/ingress/`, exported from
`packages/contracts/fleet/index.ts` and composed by
`apps/api/tier/bff/src/orpc/app-contract.ts`. Fleet owns the `traefik_*` tables
(`packages/schema/src/ownership/table-ownership.ts` lines 466-478), so the
definitions, chains, routes and snapshots live there. Project keeps owning
`service_domain_mappings`; fleet reads the mapping through
`apps/api/tier/fleet/src/core/ports/domain-routing.port.ts` (already exists) and
gets the group lineage + effective chain through a new
`apps/api/tier/fleet/src/core/ports/ingress-policy.port.ts` (planned; `Pick<GroupService,
'levelsOf' | 'resolveChain'>`), so the tree is still resolved in one place.

### 8.1 Schemas

```ts
// packages/contracts/fleet/modules/ingress/schemas.ts
import z from 'zod/v4'

export const middlewareNameSchema = z
    .string()
    .min(2)
    .max(63)
    .regex(/^[a-z][a-z0-9-]*$/, 'lowercase letters, digits and dashes')

export const ingressScopeSchema = z.discriminatedUnion('kind', [
    z.object({ kind: z.literal('global') }),
    z.object({ kind: z.literal('group'), groupId: z.uuid() }),
    z.object({ kind: z.literal('service'), serviceId: z.uuid() }),
])

export const middlewareDefinitionSchema = z.object({
    id: z.uuid(),
    name: middlewareNameSchema,
    kind: z.string().min(1),
    kindVersion: z.number().int().positive(),
    scope: ingressScopeSchema,
    owner: z.enum(['operator', 'generated']),
    description: z.string().nullable(),
    config: z.record(z.string(), z.unknown()),   // narrowed by the kind server-side
    enabled: z.boolean(),
})

export const middlewareValueInputSchema = z.object({
    envKind: z.enum(['production', 'staging', 'development', 'custom']).nullable(),
    config: z.record(z.string(), z.unknown()),
})

export const chainEntryInputSchema = z.object({
    definitionId: z.uuid(),
    overrides: z.record(z.string(), z.unknown()).default({}),
})

export const middlewareChainSchema = z.object({
    id: z.uuid(),
    name: middlewareNameSchema,
    scope: ingressScopeSchema,
    owner: z.enum(['operator', 'generated']),
    entries: z.array(chainEntryInputSchema.extend({ position: z.number().int().nonnegative() })),
    enabled: z.boolean(),
})

export const routeMatcherSchema = z.object({
    hosts: z.array(z.string().min(1)).min(1),
    pathPrefix: z.string().regex(/^\/[A-Za-z0-9/_.-]*$/).nullable(),
    methods: z.array(z.enum(['GET', 'HEAD', 'POST', 'PUT', 'PATCH', 'DELETE', 'OPTIONS'])).default([]),
    headers: z.record(z.string(), z.string()).default({}),
})

export const ingressRouteInputSchema = z.object({
    matcher: routeMatcherSchema,
    priority: z.number().int().min(1).nullable(),
    target: z.object({
        serviceId: z.uuid(),
        port: z.number().int().min(1).max(65535),
        protocol: z.enum(['http', 'https']),
    }),
    chains: z.array(z.uuid()).default([]),
    tls: z.enum(['inherit', 'acme', 'edge', 'none']).default('inherit'),
    redirects: z.array(z.discriminatedUnion('kind', [
        z.object({ kind: z.literal('scheme'), to: z.enum(['http', 'https']), permanent: z.boolean() }),
        z.object({ kind: z.literal('regex'), regex: z.string(), replacement: z.string(), permanent: z.boolean() }),
    ])).default([]),
    visibility: z.enum(['private', 'public']),
})
```

### 8.2 Procedures

| Contract | Method + path | Notes |
| --- | --- | --- |
| `ingressListKinds` | `GET /ingress/kinds` | registry catalogue: id, version, label, JSON schema, phase, requirements, `source` |
| `ingressListMiddlewares` | `GET /ingress/middlewares?scope…` | definitions + usage count (how many chains) |
| `ingressCreateMiddleware` | `POST /ingress/middlewares` | validates against the kind schema and `validate()` |
| `ingressUpdateMiddleware` | `PATCH /ingress/middlewares/{id}` | versioned write; a `kind` change is refused |
| `ingressDeleteMiddleware` | `DELETE /ingress/middlewares/{id}` | 409 `MIDDLEWARE_IN_USE` unless `?force=true`; force deactivates and reports affected chains |
| `ingressSetMiddlewareValue` | `POST /ingress/middlewares/{id}/values` | per-scope, per-`envKind` |
| `ingressResetMiddlewareValue` | `DELETE /ingress/middlewares/{id}/values/{valueId}` | falls back to the next layer |
| `ingressListChains` | `GET /ingress/chains?scope…` | includes the ordered entries |
| `ingressCreateChain` | `POST /ingress/chains` | |
| `ingressUpdateChain` | `PATCH /ingress/chains/{id}` | name/scope/enabled |
| `ingressSetChainEntries` | `PUT /ingress/chains/{id}/entries` | replaces the whole ordered list in one write |
| `ingressDeleteChain` | `DELETE /ingress/chains/{id}` | 409 when a route references it |
| `ingressListRoutes` | `GET /ingress/routes?serviceId&env` | compiled view: matcher, chains, effective priority, source |
| `ingressCreateRoute` | `POST /ingress/routes` | operator routes only; generated routes are refused with the source to edit |
| `ingressUpdateRoute` | `PATCH /ingress/routes/{id}` | |
| `ingressDeleteRoute` | `DELETE /ingress/routes/{id}` | |
| `ingressPreview` | `POST /ingress/preview` | the dry run: `{ changes, envKind }` → `IngressChangeSet`; writes nothing |
| `ingressExplain` | `POST /ingress/explain` | `{ routeId, sample: { host, path, method, headers } }` → the ordered step list of §7 |
| `ingressGetCompiled` | `GET /ingress/compiled?env` | the exact JSON the ingress polls, for debugging |
| `ingressPublish` | `POST /ingress/publish` | compile → validate → snapshot → notify pollers |
| `ingressRollback` | `POST /ingress/rollback` | `{ snapshotId }` → publish that snapshot |
| `ingressListSnapshots` | `GET /ingress/snapshots` | hash, createdAt, actor, reason |

`ingressPreview` and `ingressExplain` are the two the dashboard calls before
every save; they are reads and take no lock. `ingressPublish` is the only write
that changes what the ingress serves, and it is idempotent on the content hash.

Errors reuse the typed-domain-error convention
(`standardDomainErrorContracts`), with these codes:
`MIDDLEWARE_KIND_UNKNOWN`, `MIDDLEWARE_CONTRACT_INVALID`, `MIDDLEWARE_IN_USE`,
`MIDDLEWARE_UNSUPPORTED`, `CHAIN_ORDER_INVALID`, `ROUTE_MATCHER_CONFLICT`,
`RESERVED_PATH_CLAIMED`, `INGRESS_VALIDATION_FAILED`, `INGRESS_ROLLBACK_UNKNOWN`.

The HTTP endpoint Traefik polls (`TRAEFIK_CONFIG_PATH =
'internal/ingress/traefik-config'`) stays outside oRPC, authenticated by the
derived ingress token (`traefik-ingress-config.controller.ts`). It gains one
thing: it serves the **last published snapshot**, never an ad-hoc build, so a
poll cannot observe a candidate that did not pass validation.

---

## 9. Storage

All tables are global Postgres (`packages/schema/src/global/traefik/`), and
every new table must be added to `table-ownership.ts` or
`table-ownership.spec.ts` fails the build.

| Table | Purpose | Key constraints |
| --- | --- | --- |
| `traefik_middlewares` (extended) | definitions | add `kind`, `kind_version`, `scope_kind`, `group_id`, `owner`; widen `type` → keep as a legacy mirror; replace `(service_id, name)` with two partial uniques: `(name) WHERE scope_kind='global'`, `(scope_kind, coalesce(group_id, service_id), name) WHERE scope_kind<>'global'` |
| `traefik_middleware_values` (new) | per-scope, per-`envKind` config | unique `(middleware_id, scope_kind, coalesce(group_id, service_id), coalesce(env_kind,'*'))` |
| `traefik_middleware_chains` (new) | chains | unique `(scope_kind, coalesce(group_id, service_id), name)`; `owner`, `enabled` |
| `traefik_middleware_chain_entries` (new) | ordered refs | unique `(chain_id, position)` and `(chain_id, definition_id)`; `position` int, check `>= 0` |
| `traefik_domain_routes` (extended) | routes | add `matcher` jsonb, `chain_ids` jsonb, `owner`, `source`, `source_ref`, `split` jsonb; keep `host_rule`/`path_rule` as derived columns during migration |
| `ingress_config_snapshots` (new) | published documents | `id`, `hash`, `content` jsonb, `env_kind`, `reason`, `actor`, `created_at`; unique `(hash)` |
| `group_settings` (project) | chain refs at group/service level | new keys `routing.chains` (list, merge) and `routing.middleware.values.<name>` (map), same `env_kind` column |

The existing `traefikMiddlewares` unique index is worth calling out: in Postgres
`NULL` values are distinct, so `unique(service_id, name)` does **not** stop two
global rows with the same name. The partial index above fixes that, and the
migration must deduplicate before creating it.

Backups: `traefikBackups` already exists (`backupType: 'config' | 'middleware' | …`)
and is fleet-owned. Keep it for the file-based path; `ingress_config_snapshots`
is the authoritative server-side history, because the swarm path has no file.

---

## 10. Dashboard

### 10.1 Where it lives

| Surface | File |
| --- | --- |
| group/service "Routing and edge" section (already exists) | `apps/dashboard/src/domains/tree/schema/default-schema.ts` (`spec('routing.middlewares', …)`), rendered by the group settings page |
| new service tab | `apps/dashboard/src/app/(app)/services/[serviceId]/_components/service-tabs.tsx` — add `networking` |
| route list + chain list | new `apps/dashboard/src/app/(app)/services/[serviceId]/networking/page.tsx` + `_components/routes-view.tsx` |
| chain editor | new `apps/dashboard/src/app/(app)/services/[serviceId]/networking/_components/chain-editor.tsx` |
| definitions library | new `apps/dashboard/src/domains/ingress/middlewares/` (list + `middleware-editor.tsx`), reusing the list/detail pattern of `apps/dashboard/src/domains/network/domains/domains-view.tsx` |
| "what this chain does" | new `apps/dashboard/src/domains/ingress/explain.tsx`, modelled on `decisionTrail` |

Forms follow `17-console-contracts.md`: `FormSheet` for add/edit, `DecisionDialog`
with `level: 'consequence'` for removing a chain, `'typed'` for deleting a
definition still referenced by a generated route.

### 10.2 List of chains

The section shows the **effective** chain for the service, one row per entry, each
row carrying:

- position and kind label;
- a summary sentence from the kind (`"rate limit 100 r/s, burst 50"`);
- provenance: the node the entry was inherited from, or "set here";
- a lock when an ancestor enforced it (`resolveSetting(...).locked`);
- an env badge when the value comes from an `envKind` row.

Above the list: the inherited prefix (collapsed), so "add" always adds at the end
and never silently reorders. The route list underneath shows each route with its
own appended chain and a link to its source when it is generated.

### 10.3 Add/edit sheet

Three steps, server-validated at each one:

1. **Kind** — `GET /ingress/kinds`, grouped by phase, disabled with a reason when
   a requirement fails for the current lane/TLS (the same `Requirements` check
   the compiler uses; the UI never decides support on its own).
2. **Config** — generated from the kind's JSON schema (the `Control` union in
   `tree/schema/types.ts` already covers toggle/select/number/duration/text/map).
3. **Scope and values** — base config, plus optional per-environment overrides
   pre-filled from the resolved parent value, showing "production differs".

The save bar calls `ingressPreview` first and renders the returned risks; a
problem blocks save, a warning requires the acknowledgement checkbox.

### 10.4 "What this chain does to a request"

A vertical list, one row per step, in request order, then a note that the
response is traversed in reverse. Each row:

```
1  ipAllowList   10.0.0.0/8, 192.168.0.0/16      from northwind (enforced)
2  headers       HSTS 1y, nosniff                from storefront
3  rateLimit     100 r/s, burst 50                from storefront (production value)
4  compress      text/* excluded                  from root
→ backend shop:8080 (90 %) · shop-canary:8080 (10 %)
```

With no route selected the panel explains the service default; with a route
selected it appends that route's additions and redirect, so the operator can see
exactly where a request would be redirected before reaching a definition.

### 10.5 Capability gates

Explain and preview are reads (`service:read`). Every write asks for
`service:ingress:write`; changing a platform route or a priority ≥ 2000 asks for
`ingress:manage-platform`. This uses the existing capability resolver
(`17-console-contracts.md` §5), not a role name.

---

## 11. Migration from the fixed builder

The phases keep the ingress serving at every step. Each one has an exit
condition that is testable.

**P0 — freeze the compiler surface (no behaviour change).**
Extract `renderChain(route)` from `buildLaneTraefikConfig`'s inline array
concatenation and have the platform routes call it with their current three
middlewares. Add golden snapshots of today's output. Exit: byte-identical YAML
for a fixture covering every lane.

**P1 — definitions, chains, read-only UI.**
Add the registry with the nineteen built-in kinds and the tables. Backfill
`traefik_middlewares` rows into definitions (`type → kind` mapping:
`ratelimit → rateLimit`, `auth → basicAuth`, `compression → compress`,
`headers → headers`, `redirect → redirectScheme`, `custom → refuse and report`).
The compiler prefers a chain when a route has one and falls back to the legacy
`middlewares[]` otherwise. Exit: every existing row compiles; the library presets
(`getApiChain` etc.) are re-expressed as seeded chains with the same order.

**P2 — routes and values.**
Structured matchers on `traefik_domain_routes`, chain refs, `envKind` values,
capability checks, the validation gate and snapshots. The old `middleware` JSON
column is read once during migration and then ignored. Exit: the route-level diff
and explain endpoints round-trip for every mapping.

**P3 — settings integration.**
`routing.middlewares` (currently a list of static option ids in
`tree/schema/default-schema.ts` line 107) becomes `routing.chains` (list of chain
ids, merge) and `routing.middleware.values.<name>` (map). The dashboard stops
offering the static six options and offers the real library, narrowed by policy
(`tree/routing-policy/policy.ts` already narrows a multiselect). Exit: adding a group-level chain
adds it to every service below in the preview, and `validateWrite` refuses an
`override` under an enforced chain.

**P4 — extension seam only.**
`MiddlewareKindRegistry.register(kind, 'extension')` plus the
`traefik-v3.6.keys.ts` allow-list. No marketplace, no install, no discovery.

Deleted at the end: the inline middleware maps in
`traefik-ingress-config.service.ts`, the three chain presets in
`traefik-middleware-library.service.ts`, and the duplicate `type` vocabulary in
`traefik/config-builder/builders/middleware-builder.ts`. `MiddlewareBuilder` stays as a low-level helper
the registry's renderers may use; it stops being an authoring surface.

---

## 12. Acceptance tests

**Golden configs** (pure, no cluster):

- `apps/api/shared/src/core/modules/platform-ingress/services/__tests__/lane-traefik-config.golden.spec.ts` (planned)
  — one fixture per lane × one fixture per kind, snapshot the YAML.
- extend `apps/api/shared/src/core/modules/traefik/config-builder/builders/__tests__/traefik-config-builder-integration.spec.ts`
  with a chain that contains every built-in kind and asserts the round trip
  (`load → build → compile`).
- `apps/api/tier/fleet/src/modules/ingress/kinds/__tests__/kinds.spec.ts` (planned) —
  every kind: valid config renders the expected Traefik key; each refusal case
  from §3.1 and §3.2 returns its message.

**Resolution and safety** (pure):

- `resolveChain` table test: root + group + service + route, dedupe keeps the
  first position, `enforced` prefix cannot be removed, `override` under an
  enforced chain is refused.
- `conflicts.spec.ts`: every error pair and every warning pair from §4.3.
- `matchers.spec.ts`: equal matcher + equal priority is refused; path/method/
  header differentiators produce the documented priorities; a reserved host or
  path is refused with the source named.
- `capabilities.spec.ts`: `tls: 'none'` refuses HSTS and scheme redirect;
  `tls: 'edge'` refuses a redundant scheme redirect; `perTaskState` warns when
  `ingressTasks > 1`; an unknown Traefik minor refuses the version-gated kind.

**Publish and rollback** (integration, SQLite like the other shared specs):

- a candidate with one unknown kind publishes nothing, `GET
  /internal/ingress/traefik-config` still returns the previous document, and the
  publisher's file is unchanged (`managed-ingress-config-publisher.service.spec.ts`).
- a valid publish writes a snapshot, and `ingressRollback` to the previous
  snapshot produces a document equal to the earlier `GET`.
- `ingressPreview` returns a `RouteDelta` for a middleware value change whose
  `fields` contains only `config.average`, not the whole chain.

**One browser flow** (`qa/`, Playwright with `channel: 'chrome'`,
`qa/run.mjs` + `qa/cases.mjs`):

1. open a service → Networking;
2. add a rate limit from the sheet, choose "production: 100 r/s, staging: 5 r/s";
3. move it above compression; the risk line updates;
4. open "Explain" and assert the four ordered steps and the reversed-response
   note;
5. save, publish, reload, and assert the chain shows the same order and the
   environment badge;
6. make the config invalid (a duplicate auth) and assert the save is blocked with
   the problem named, then assert the live route still serves.

Add this as `qa/cases/ingress-middleware.mjs` (planned; `qa/cases/` holds only the
demo-domain cases today) with a `hand` note next to
`qa/hand/6-fleet-network.md`.

**Migration guard:** `bun run check:module-claims` and
`table-ownership.spec.ts` must pass with the new tables claimed once
(`fleet`), and `apps/api/shared/src/core/modules/traefik` must keep compiling
with no import from `apps/api/tier/fleet` (shared is a leaf, per
`apps/api/shared/AGENTS.md`).

---

## 13. Invariants

1. **One order authority.** Order lives on the chain; the compiler never
   re-sorts by kind, phase or name. Phases are validation advice, not a sort key.
2. **One lane authority.** `buildLaneTraefikConfig` decides which entrypoint a
   route lands on; the middleware layer never adds or removes a lane.
3. **One registry.** A Traefik key appears in exactly one kind's `render`.
4. **Deny by default.** Unknown kind, unknown version, unknown key or failed
   capability means the route is not published; nothing is dropped silently.
5. **Generated is read-only.** An object with `owner: 'generated'` is edited at
   its source, never in place.
6. **Values compose, references do not mutate.** Retuning a definition does not
   reorder a chain; reordering a chain does not change a value.
7. **A publish is a snapshot.** What Traefik polls is what passed validation, and
   every published document can be served again verbatim.
