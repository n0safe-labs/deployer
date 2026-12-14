# 22b — Middleware console: definitions, chains, routes

> **Status:** target UX for the model in `22-network-middleware.md`. Nothing in this
> document is built; the API contracts are doc 22 §8, the kinds are
> `22a-middleware-kind-catalog.md`, the lanes are `18-ingress-lanes-and-domains.md`,
> and the console rules are `17-console-contracts.md`.
> **Scope:** the dashboard. It does not redefine the compiler, the kind schemas, the
> conflict rules or the publish protocol; it defines what an operator sees and does.
>
> **One sentence:** a chain is edited as an ordered, provenance-labelled list; a
> route is inspected as the exact router Traefik will receive; a publish is a
> rendered-document diff, a request test, and an explicit per-tenant outcome.

---

## 1. Information architecture

### 1.1 Four surfaces, one object graph

Networking is not one page. It appears where the decision is made, and every
surface renders the same objects from the fleet-owned `traefik_*` tables
(`packages/schema/src/global/traefik/index.ts`).

| Surface | Address | Shows | Writes |
| --- | --- | --- | --- |
| **Service** | `/services/[serviceId]/networking` | the effective chain this service gets, its routes, its service-scoped definitions | service-scoped chains/definitions, operator routes |
| **Project (group)** | `/groups/[path]?tab=network` (the existing group Network tab, `TABS` in `apps/dashboard/src/domains/tree/components/groups-projects/group-view.tsx`) | the chain this group contributes, the chains its services use, route counts per service, inherited locks | a chain reference at group scope; delegation links to the service/fleet editors |
| **Group settings** | `/groups/[path]?tab=settings&section=network` (the existing `network` settings section) | the chain references inherited by every service below | `routing.chains` (the replacement for `routing.middlewares`, `apps/dashboard/src/domains/tree/schema/default-schema.ts`) |
| **Fleet** | `/network/middleware`, `/network/routes`, `/network/publish` | every definition, chain, route and published snapshot | global/group objects, publish, rollback |
| **Fleet overview** | `/network` (existing lanes page) | lanes, edge providers, certificates | lanes and providers, not middleware |

The service tab is added to
`apps/dashboard/src/app/(app)/services/[serviceId]/_components/service-tabs.tsx`.
The fleet tabs are added to `apps/dashboard/src/app/(app)/network/layout.tsx`
(Overview, Routes, Middleware, Publish, Providers, Certificates). A generated
route is never edited from the service page or the route list; it links to the
domain mapping or deployment that owns it (doc 22 §2.6).

The group settings section is a **reference picker only**: it chooses chains, it
does not edit their entries. This keeps one editor for a chain regardless of the
scope that owns it. The section's old static six options
(`security-headers`, `compress`, `rate-limit`, `cors`, `ip-allowlist`,
`basic-auth`) are replaced by a multiselect sourced from real chain ids, narrowed
by `effectiveValue` (`apps/dashboard/src/domains/tree/routing-policy/policy.ts`). That needs a
new `OptionSource` variant (`{ kind: 'chains' }` in
`apps/dashboard/src/domains/tree/schema/types.ts`), because the existing union
only knows static options, providers, environments, regions, owners and roles.

### 1.2 The object graph

```
MiddlewareDefinition   kind + config + scope + values per env
        ▲ entries[].definitionId          (ordered, overrides, enabled)
MiddlewareChain        one aggregate, one resolver, one Traefik chain
        ▲ route.chains[]                  (applied in order)
IngressRoute           matcher + target + tls + redirects
        ▼ buildLaneTraefikConfig × lanesForVisibility
Router(route, lane)    → service → middlewares[]
```

- A **definition** renders once. Ten routes that use it reference the same
  `mw-<definitionId first 8>-<kind>` object (doc 22 §6).
- A **chain** renders one Traefik `chain` object. A route may reference several
  chains; they concatenate in reference order.
- A **route** never owns middleware directly. The two exceptions are redirects
  (route-level, prepended ahead of phase 0, doc 22 §2.4) and the weighted
  service (`split`).
- A **lane** is not an object the operator edits here. It is computed from the
  route's `visibility` and the enabled lanes by `lanesForVisibility` in
  `apps/api/shared/src/core/modules/platform-ingress/services/lane-traefik-config/lane-traefik-config.ts`.
  A `private` route simply has no public router.

### 1.3 Inherited versus own

| Thing | Owned at | Visible below | Can a child remove it |
| --- | --- | --- | --- |
| definition | global, group, or service | yes, by reference | no (only detach from a chain) |
| chain | global, group, or service | yes, appended | no while an ancestor enforces it |
| chain entry | the chain's scope | yes, appended | no; the child may append, not delete |
| value (`MiddlewareValue`) | the definition's scope, per `envKind` | yes, merged | no when `enforced` |
| route | one service | not inherited | n/a |
| preview route | one preview lifecycle | not inherited | n/a |

The effective chain is computed root → group → service → route, deduped by
definition, first position wins, nearest entry's overrides win (doc 22 §2.5).
The console must never present the projection as editable. Every row carries
**provenance** and, when applicable, a lock:

- `Set here`
- `From northwind` (link to the owning group/service)
- `Enforced by the root` (lock, no remove/reorder across the boundary)
- `Generated by the mapping` / `Generated by the deployment` (read-only route)

Use `resolveSetting(...).locked`, `.fromNodeId` and `.enforcedBy` from
`apps/dashboard/src/domains/tree/settings-previews/settings.ts` for the tree-owned chain
references, so the service page and the group settings page cannot disagree about
who wins.

### 1.4 Lists versus detail

| Object | List | Detail |
| --- | --- | --- |
| definitions | `DataTable` in the Middleware tab, columns kind, scope, used by, status | definition page: config, values per env, usage, delete |
| chains | `DataTable` in the Middleware tab, plus a panel on the service page | chain editor page (`detail` measure); it is too large and too stateful for a sheet |
| routes | `DataTable` at `/network/routes` and on the service page | route inspector in a `SplitPane` detail; create/edit in a `FormSheet` |
| snapshots | `DataTable` on `/network/publish` | diff and request-test panel for the selected snapshot |
| request trace | — | `SplitPane` detail of a chain or a route |

Lists use `useUrlState` and `param` (`apps/dashboard/src/lib/url-state/use-search-param.ts`,
`apps/dashboard/src/lib/url-state/search-params/search-params.ts`): `q`, `sort`, `offset`, `limit`, plus
`scope`, `kind`, `source` for routes. Selection is capped and pruned against the
read; `?sel=` carries it. A selected route opens the inspector beside the list;
on a phone, the detail replaces the list with a back control (`SplitPane`).

### 1.5 Dependencies the UI must not pretend to have

Two compiler gaps are visible to the operator:

- `LaneTraefikConfig.http.services` currently accepts only
  `{ loadBalancer: { servers } }`
  (`lane-traefik-config.ts`). Until it widens to the `weighted` union (22a K3,
  doc 22 H6), the **traffic split** control is hidden, not disabled with a
  misleading reason.
- `ipStrategy` in `ipAllowList`/`rateLimit`/`inFlightReq` needs
  `CapabilityFacts.clientIp` and forwarded-header trust (22a K1). Until the fact
  exists, the per-IP controls are refused with the reason in §4.4, not rendered
  as if they worked.

The console reads `GET /ingress/kinds` and `GET /ingress/compiled`; it never
builds a Traefik document of its own.

### 1.6 Where each displayed fact comes from

Every field on the route inspector and the diff must name the code that decides
it. This table is the contract for "no invented facts".

| Displayed fact | Source |
| --- | --- |
| router id `<name>-<lane>`, entrypoint (`web`/`private`/`public`/`public-tls`), per-lane TLS, the router's middleware list | `buildLaneTraefikConfig` and `LANE_ENTRYPOINTS` in `apps/api/shared/src/core/modules/platform-ingress/services/lane-traefik-config/lane-traefik-config.ts` |
| route source (`global-hostname`, `deployment`, `custom-domain`, `preview`), label, hosts, `basePath`, visibility, target | `SupervisedRoute` / `PlatformRoutesSource.listSupervisedRoutes` in `apps/api/shared/src/core/modules/platform-ingress/services/platform-routes-source/platform-routes-source.service.ts`; precedence is the list order, and `dedupeRoutes` gives the first claimant the host/label |
| route source `platform`, fixed names (`platform-api`, `platform-web`, …), platform priorities (console 2000, setup 3000, setup redirect 3100) | `apps/api/shared/src/core/modules/traefik/services/traefik-ingress-config/traefik-ingress-config.service.ts` (`PRIORITY`, `withoutReservedHosts`) |
| reserved host / label / apex | `RESERVED_HOST_LABELS`, `reservedHosts`, `isReservedHost`, `isReservedLabel`, `normalizeHost` in `apps/api/shared/src/core/modules/platform-ingress/services/reserved-hosts/reserved-hosts.ts` |
| reserved path / platform API path | new `reserved-paths.ts` (doc 22 §4.2) plus `surfaces.api.path` from `packages/contracts/entities/src/entities/ingress/lanes.schema.ts` |
| definition/chain/route rows, matcher, chain refs, split | `traefikMiddlewares`, `traefik_middleware_chains`, `traefik_middleware_chain_entries`, `traefik_domain_routes`, `traefikServiceConfigs`, `traefikServiceTargets` in `packages/schema/src/global/traefik/index.ts` |
| generated route lifecycle (preview add/remove/promote, mapping sync) | `addPreviewRoute`, `removePreviewRoute`, `promotePreviewToStable`, `syncServiceRoutes` in `apps/api/shared/src/core/modules/domain/services/domain-routing/domain-routing.service.ts` |
| what the ingress polls, and when | `apps/api/shared/src/core/modules/traefik/controllers/traefik-ingress-config.controller.ts`; the publisher in `apps/api/shared/src/core/modules/traefik/services/managed-ingress-config-publisher/managed-ingress-config-publisher.service.ts` |
| rendered document for debugging | `GET /ingress/compiled` (doc 22 §8.2), not a client-side build |

Because `PlatformRoutesSource` orders routes before dedupe, a generated route's
host may already be claimed by an earlier source. The route list must show the
claim order ("first claimed by the deployment") and must not offer to reorder it;
the operator changes the source (mapping, deployment) instead. This is the same
honesty rule as doc 22 §2.6.

---

## 2. Chain editor

### 2.1 Anatomy

A chain is a **page**, not a sheet: it is an ordered aggregate with its own
dirty state, validation preview and publish consequence.

```
┌ Chain: payments-hardening             [service: shop]  [Enabled]  [Unpublished changes]
│ 2 inherited entries · enforced by northwind                         [Show]
│  🔒 1  ipAllowList   10/8, 192.168/16            from northwind (enforced)
│  🔒 2  headers       HSTS 1y, nosniff            from northwind (enforced)
│
│ This chain · 2 entries
│  ⠿ 3  rateLimit     100 r/s, burst 200          [Production value]  ⚠ 1
│  ⠿ 4  compress      text/event-stream excluded                       ⋯
│
│ [+ Add middleware]                    [Discard]  [Save chain]
│ Preview: 0 problems · 1 warning · 1 acknowledgement needed
└
```

The header uses `PageFrame`/`PageHeader` (`detail` measure). The entries are a
list, not a table: they are ordered, and a table's column grammar fights order.
The save bar follows the one-save-contract rule in doc 17 §4 (there is no
exported `FormSaveBar`; use `FormActions` or the page's own fixed bar). The
editor is not a modal and never a `FormSheet`: a sheet cannot carry a drag
surface and a diff.

The inherited block is collapsed by default and always above the own entries.
"Add" only appends after the last own entry; insert-at-position is not offered in
v1. Reordering is the one explicit operation that changes position.

### 2.2 Adding an entry

`[+ Add middleware]` opens a three-step sheet (`FormSheet`, wide):

1. **Kind.** `GET /ingress/kinds`, searchable, grouped by phase. The group
   headings are the phase buckets from `22a` §1: `0 Redirect and path rewrite`,
   `1 Outer security`, `2 Identity and headers`, `3 Admission control`,
   `4 Resilience`, `5 Response transform`. Each option shows its label, kind id
   and `source` (`builtin` / `extension`, with the extension's provider name).
   An unavailable kind stays visible, disabled, with the exact reason returned
   by the server (never computed in the browser) — hiding it teaches the
   operator nothing.
2. **Config.** Generated from the kind's schema (§2.6). The form also shows the
   kind's phase and its `requirements` facts, because a number field is not a
   promise that the runtime can enforce it.
3. **Values.** The base config, an optional chain-entry override, and optional
   per-`envKind` value rows. Parent values are pre-filled; a field that differs
   from the resolved parent is marked `Production differs` (or the current env's
   name) and has a "Use inherited value" reset.

`Add to chain` appends locally and closes the sheet. Nothing is written until
`Save chain`; the sheet is a draft builder, the page is the draft.

### 2.3 Removing and reordering

Removal is a `ConfirmDialog` at `consequence` level. The consequence names the
entry and the routes it reaches:

> Remove **rate limit 100 r/s** from **payments-hardening**? It stops applying to
> the 4 routes that use this chain. Requests keep reaching the backend without a
> limit.

Reordering has three paths, and the keyboard path is first-class:

- **Drag and drop.** Pointer drag by the handle; drop zones only between own
  entries. The inherited prefix is not a drop target. Auto-scroll at the edges.
  Dragging is an enhancement, never the only way.
- **Move up / Move down** in each row's `⋯` menu. These are always present, and
  are the route the QA harness uses.
- **Keyboard.** A focused row responds to `Alt+↑` / `Alt+↓`; the shortcut is
  listed in the row's `aria-describedby` and in the page's `?` keymap. Focus stays
  on the moved row, and the position is announced (§9.1).

Constraints the editor enforces before the server does:

- An entry may not move above the inherited prefix while an ancestor enforces
  it; the menu item is disabled with "Enforced by northwind; change the order
  there."
- A route-appended block is shown separately and is not reorderable here; it is
  edited on the route.
- Order is authoritative, not phase. A move that decreases phase is accepted
  with the warning in §4.2, never silently "fixed".

The write is one `PUT /ingress/chains/{id}/entries` with the whole ordered list
(doc 22 §8.2), plus `expectedVersion`. A partial reorder cannot be persisted.

### 2.4 Duplicate and copy

Three distinct actions, because the storage has `unique(chain_id,
definition_id)` (doc 22 §9) and dedupes by definition (doc 22 §2.5):

| Action | What it does | Constraint |
| --- | --- | --- |
| **Copy to another chain** | appends the same definition and overrides to another chain | refused if that chain already contains the definition; offers "use the existing entry" with its position |
| **Duplicate as a new definition** | creates `<name>-copy`, opens its editor, then appends it | the only way to have two entries of one kind in a chain |
| **Duplicate chain** | copies the ordered entries into a new chain name | does not copy route attachments; new chain starts unpublished |

"Duplicate entry" inside the same chain is therefore not a valid operation. The
menu says "Duplicate as a new definition" so the operator does not expect two
`rateLimit` rows that cannot exist.

### 2.5 Enable and disable

Three switches with different blast radius; never a silent omission.

| Level | What it means | Compile behaviour | UI requirement |
| --- | --- | --- | --- |
| **definition** `enabled` | the object is usable at all | omitted; an enabled chain that references it is a **problem** | definition badge; publish blocked while referenced |
| **chain** `enabled` | routes skip the whole chain | omitted from those routes; trace says "skipped (chain disabled)" | chain switch; warning on every affected route; typed confirmation if it removes auth or an allow-list |
| **entry** `enabled` | this chain skips this one entry | omitted; trace says "skipped (disabled here)" | row switch; warning + acknowledgement for auth/allow-list; block if the chain becomes empty |

A disabled definition that an enabled chain still references must not publish.
Silently dropping it would remove an auth check while the router deploys, which
is exactly the failure doc 22 §4.1 refuses. The chain row says:

> **Blocked:** `payments-hardening` uses `ops-basic-auth`, which is disabled.
> Re-enable the definition, or remove it from this chain.

A chain whose enabled entries resolve to zero is an empty chain and is refused
(22a §3.21). The editor shows it as a problem before save, not as an empty
`chain: { middlewares: [] }`.

Entry-level `enabled` is an addition to `ChainEntry` (doc 22 §2.2 currently has
`definitionId`, `position`, `overrides`). It is needed because disabling a
definition changes every chain that uses it, while an operator usually means
"skip it here". The compiler must emit the omission and the trace must name it;
see §11.

### 2.6 Per-kind forms

The registry schema is the only source of fields. Map the JSON-Schema subset the
catalog uses to the existing `Control` union
(`apps/dashboard/src/domains/tree/schema/types.ts`):

| Schema | Control |
| --- | --- |
| `boolean` | `toggle`, with the kind's on/off labels |
| `enum` / `oneOf` of constants | `select` |
| `integer` / `number` | `number`, with `min`, `max`, `unit` |
| duration pattern (`/^\d+(ms\|s\|m\|h)$/`, Go duration) | `text` with a duration format, or `duration` where the unit set is fixed |
| `array` of `string` | `multiselect` or a tag input |
| `object` with arbitrary keys | `map` |
| nested object (`sourceCriterion`, `redis`, `tls`) | a `Disclosure` group of the same controls; never a raw JSON box as the primary path |

Cross-field rules (`burst >= average`, one auth kind, `mem <= max`, Go regexp
compilation) are **server-side only**. The form calls the preview/validate
endpoint and renders issues against field paths; it never reimplements
`kind.validate` or `kinds/conflicts.ts` (planned). A schema keyword outside the subset falls
back to a JSON `Textarea` with server validation, and the form says it is a
fallback. Do not silently drop unknown keys: a dropped key is a config the
operator did not write.

---

## 3. Explaining behaviour

### 3.1 "What this chain does to a request"

The trace is an ordered list in **request order**, followed by a note that the
response is walked in reverse. It reuses the `TrailStep` vocabulary from
`decisionTrail` in `apps/dashboard/src/domains/tree/network/network.ts`: a step has an
`outcome`, a `tone`, one sentence, a `target` that opens the deciding object, and
a `reached`/`decisive` pair. The ingress adds the fields the operator needs to
understand middleware:

```ts
type IngressTraceStep = {
    position: number
    definitionId: string | null      // null for a route redirect
    kind: string
    phase: 0 | 1 | 2 | 3 | 4 | 5
    label: string
    summary: string                  // "rate limit 100 r/s, burst 200"
    source: { kind: 'route' | 'service' | 'group' | 'global'; nodeId: string; name: string }
    enforced: boolean
    enabled: boolean
    changes: string[]                // "strips /v1 → /orders", "adds HSTS 1y"
    outcome: 'applies' | 'skipped' | 'refused'
    tone: 'live' | 'idle' | 'fault'
}
```

Rendered:

```
Request  GET https://shop.example.com/v1/orders
         → matched route shop-public (priority 1011)

1  redirectScheme   phase 0  308 to https, before the chain             [route]
2  ipAllowList      phase 1  allows 10.0.0.0/8, 192.168.0.0/16          [northwind, enforced]
3  headers          phase 2  HSTS 1y, nosniff, referrer-policy          [service]
4  stripPrefix      phase 0  /v1/orders → /orders                      [service]
5  rateLimit        phase 3  100 r/s, burst 200 (production value)      [service]
6  compress         phase 5  text/event-stream excluded                [root]

→ backend shop:8080 (90 %) · shop-canary:8080 (10 %)
Response walks the same chain in reverse: compress sees it first, ipAllowList last.
```

The list is **not sorted by phase**. Position is what Traefik applies; phase is
shown so the reader can see an out-of-phase chain. A step with a different
effective value per environment shows the environment badge. A skipped step is
still listed, with its reason; a refused step makes the trace a problem, not a
success.

With no route selected, the panel explains the service's default chain. With a
route selected, it appends the route's additions and redirect, so the operator
sees the redirect before any definition.

### 3.2 Route preview

The route inspector is a `SplitPane` detail with five blocks, in this order:

1. **Matcher.** The exact normalized fields and the exact Traefik rule, in the
   fixed order from doc 22 §5.1. `CodeBlock` + `CopyButton`:
   `(Host(\`a\`) || Host(\`b\`)) && PathPrefix(\`/v1\`) && Method(\`POST\`) && Header(\`x-canary\`, \`1\`)`.
   Fields are shown before the rule so the operator can fix a matcher without
   reading Traefik syntax.
2. **Priority.** The effective number and why: `computed from the path length`,
   `explicit`, or `+10 for a method matcher`. Show `beats` and `losesTo` from the
   `RouteImpact.precedence` shape (doc 22 §7), not a bare number.
3. **Target.** `service:port` and protocol, or the weighted children and
   percentages. If the split is not publishable yet, the block says so and links
   to §1.5.
4. **TLS and lanes.** One chip per visible lane with its entrypoint
   (`web`, `private`, `public`, `public-tls`). `tls: inherit` is resolved, never
   shown raw: `public → public-tls, ACME (letsencrypt)` or `public → public, TLS
   terminated by the edge`. A `tls: none` route says "plain HTTP".
5. **Chain.** A link to the trace in §3.1, with the count and any warning.

A generated route renders the same blocks read-only, plus a source link
("Edit the domain mapping", "Edit the deployment"). The source link is the only
edit affordance; an inline edit would be overwritten by the next sync.

### 3.3 Test with a request

The same trace is reachable from two places:

- a chain page: "Test a request through this chain";
- a route page or `/network/publish`: "Test with a request".

Inputs are a host, a path, a method and optional headers. The route inspector
pre-fills host/path from the route. The output is a **decision**, not a live
request:

```
Verdict: matched shop-public, priority 1011.
Why it won: PathPrefix(/v1) adds 3 to 1000; it beats shop-root (priority 1)
            and loses to the console (2000).
TLS: public lane, public-tls entrypoint, ACME resolver letsencrypt.
Chain: 5 steps apply; 1 skipped (compress, disabled here).
```

Copy must say this uses the compiled configuration and does not send a request.
The same panel, side by side with the published snapshot, answers "will my
unpublished change break this URL?" before publish.

---

## 4. Conflict handling

### 4.1 Three severities, two affordances

One issue shape is rendered everywhere: the chain editor, the route editor, the
publish review and the request test.

```ts
type IngressIssue = {
    severity: 'problem' | 'warning' | 'notice'
    code: string                 // MIDDLEWARE_*, CHAIN_ORDER_INVALID, ROUTE_MATCHER_CONFLICT, …
    message: string              // one sentence, factual
    fix: { label: string; href?: string } | null
    target:
        | { kind: 'entry'; chainId: string; definitionId: string }
        | { kind: 'route'; routeId: string }
        | { kind: 'field'; path: string }       // 'matcher.hosts[0]'
        | { kind: 'chain'; chainId: string }
    ack: { key: string; label: string } | null
}
```

| Severity | Save / publish | UI |
| --- | --- | --- |
| `problem` | blocked, no acknowledgement can override | `InlineAlert tone="danger"`, fix link, field `aria-invalid` |
| `warning` | allowed only after an explicit acknowledgement | `InlineAlert tone="warn"`, one checkbox per warning |
| `notice` | allowed | plain text in the review |

The save bar says `3 problems · 1 warning`. A problem disables the primary
button and names the first blocked reason; it is not a toast, and it is not a
modal. A warning shows a checkbox with its own label (§9.4). The acknowledgement
is bound to the preview hash: changing any config voids it. The server rechecks
on save and publish; a client-side checkbox does not authorize anything.

### 4.2 Ordering

| Rule | Severity | Message and fix |
| --- | --- | --- |
| phase decreases in the chain | warning | "`retry` (phase 4) runs before `ipAllowList` (phase 1). Traefik walks the response in reverse, so `retry` sees responses before the allow-list." Fix: **Reorder to phase order**. |
| two auth kinds (`basicAuth`, `forwardAuth`, `digestAuth`) | problem | "A chain can have one sign-in method. Two would run twice and the second would never see the credentials." Fix: remove one. |
| route redirect and a `redirectScheme` entry | problem | "The route already redirects to HTTPS before the chain. A second redirect can loop." Fix: keep the route redirect. |
| two `compress` | problem | "One compression step per chain." |
| `replacePath` + `replacePathRegex` | problem | "They both replace the path; the second would hide the first." |
| `stripPrefix` + `addPrefix` of the same string | problem | "These cancel each other and hide the intent." |
| nested chain | problem | "A chain cannot reference a chain; order would have two owners." |
| `retry` with `POST`/`PUT`/`PATCH` and no `buffering` | warning + ack | "A retried body may arrive twice. Add buffering, or acknowledge the replay." |
| `circuitBreaker` with a single backend and no fallback | warning + ack | "The breaker has nothing to fall back to; it will return its response code." |
| `rateLimit`/`inFlightReq` with more than one ingress task | warning + ack | "The limit is per ingress task; 3 tasks allow up to 3× this rate." |
| `forwardAuth.trustForwardHeader` on the public lane | problem (22a §3.11 refuses it; doc 22 §4.3 lists a warning, and the verified catalog wins) | "The public lane cannot trust a client-supplied forwarded header." |

The server owns the rule set (`kinds/conflicts.ts`, planned; doc 22 §4.3). The console
renders the returned issues and applies the suggested fix; it does not decide
that a chain is wrong on its own.

### 4.3 Matchers, hosts and paths

- **Matcher conflict.** Two enabled routes on the same lane with the same
  normalized `(hosts, pathPrefix, methods, headers)` and the same priority are
  refused with `ROUTE_MATCHER_CONFLICT` (doc 22 §4.4). The message names both
  routes and their sources: "`shop-public` and `shop-preview` both claim
  `Host(shop.example.com) && PathPrefix(/v1)` with priority 1004. Give one an
  explicit priority or a differentiator." The route editor checks this against
  the whole candidate set through `ingressPreview`, not one route at a time.
- **Reserved hosts.** The host field calls `isReservedHost` /
  `reservedHosts` from
  `apps/api/shared/src/core/modules/platform-ingress/services/reserved-hosts/reserved-hosts.ts`
  with the three lane domains. `api`, `web`, `setup`, `console` and the apex are
  the platform's. The message: "`api.deployer.internal` is the platform's API
  host. Use another name, or move the platform surface in Network." Generated
  platform routes (`owner: 'platform'`) are exempt; tenant routes are not.
- **Reserved paths.** New `reserved-paths.ts` (doc 22 §4.2) holds
  `PLATFORM_WEB_CONSOLE_PATH`, `/setup/done`,
  `/internal/ingress/traefik-config` and `/health`. The API surface's configured
  path (`surfaces.api.path`,
  `packages/contracts/entities/src/entities/ingress/lanes.schema.ts`) is added at
  compile time. A tenant route on a platform host may not claim one; the field
  says which prefix and why. The path/code is `RESERVED_PATH_CLAIMED`.
- **Priority ≥ 2000.** The platform's console (2000), setup (3000) and setup
  redirect (3100) sit above tenant routes. A tenant route may not set a priority
  in that band without `ingress:manage-platform`; the number input is disabled
  with the capability reason.

### 4.4 Capability refusals

The kind picker, the config form, the chain trace and the publish review all use
the same sentence, derived from `Requirements` × `CapabilityFacts` (doc 22 §3.2).
A refusal is a fact about this stack, not an opinion about the config. Because a
route is compiled once per visible lane, availability is **per lane**: the picker
shows a compact lane matrix (`local ✓ · private ✓ · public ✗`) and the reason
for the first failing lane. A kind that is available on one lane and refused on
another is still selectable, with the affected lane named in the chain warning;
the route is not published on that lane until it is fixed.

| Requirement | UI state | Sentence |
| --- | --- | --- |
| `headers.stsSeconds > 0` with `tls: 'none'` | kind config problem; publish blocked | "HSTS needs HTTPS. This stack has no lane that serves TLS. Turn on the public lane, or remove HSTS." |
| `redirectScheme` to `https` with `tls: 'acme'` | kind unavailable | "The entrypoint already redirects HTTP to HTTPS; a router redirect here would loop." |
| `redirectScheme` to `https` with `tls: 'none'` | kind unavailable | "This needs HTTPS, and no lane serves HTTPS." |
| `redirectScheme` to `https` with `tls: 'edge'` and no forwarded scheme | kind unavailable | "The edge terminates TLS, so the ingress sees HTTP. Redirecting again loops unless the edge forwards `X-Forwarded-Proto`." |
| `forwardAuth` address unreachable | kind config problem | "The ingress cannot reach `auth.internal:9000` from this lane. Allow the address, or use a reachable auth service." |
| `secret: true` with `secretsAvailable: false` | kind unavailable at save | "This kind reads a secret. Connect a secret store first." |
| Traefik version below the kind's floor | kind unavailable | "This middleware needs Traefik ≥ 3.6; this stack runs 3.5." |
| `perTaskState` and `ingressTasks > 1` | warning + ack | "The limit is per ingress task; 3 tasks allow up to 3× this rate." |

**The `ipAllowList` case needs a precise sentence.** TLS is not the gate for
`ipAllowList`; the gate is whether the ingress knows the client's address. On a
`cloudflare-tunnel` public lane the TCP peer is the connector, and the supervisor
does not set `forwardedHeaders.trustedIPs`, so an IP rule sees one address for
every client. The picker therefore:

- offers `ipAllowList` with a plain `sourceRange` and a **warning**: "The public
  lane is carried by a tunnel. The ingress sees the connector's address, so this
  list will match the tunnel, not your users.";
- disables `ipStrategy`, `depth`, `excludedIPs` and the per-IP criterion with:
  "The ingress cannot trust a client-supplied address here. Configure forwarded
  headers at the edge first."

That is a capability refusal grounded in `CapabilityFacts`, not a claim that TLS
makes an allow-list valid. A stack policy may add "no allow-list on a plain
public lane" as a product rule; the verified catalog does not require TLS for
`ipAllowList`, so the console must state the trust reason rather than invent a
TLS reason. The same pattern covers `rateLimit.sourceCriterion` and
`inFlightReq.sourceCriterion`.

### 4.5 Warning acknowledgement versus cannot save

- A warning card has one checkbox: "I understand that retries may replay a POST
  body." The Save/Publish button stays enabled once every warning is checked.
- A problem card has no checkbox. The button is disabled with
  `blockedReason`; the fix link focuses the field or opens the kind picker.
- The review summary is the single source: `0 problems · 2 warnings`. Do not
  duplicate the list in the page header and the save bar.
- A warning that is acknowledged and then invalidated by an edit is re-armed;
  the ack is keyed by a hash of the warning set, not by "the operator clicked
  once".

---

## 5. Publish lifecycle

### 5.1 Saved is not serving

Rows are saved as the operator edits; the ingress serves the **last published
snapshot**. The console therefore has one badge per object and one page-level
state:

```
saved rows ──preview──▶ Unpublished changes ──publish──▶ Publishing ──▶ Published <hash>
                              │                                  │
                              └── problems ──▶ Blocked           └── refused (per tenant) / failed
```

| State | Meaning | UI |
| --- | --- | --- |
| `Clean` | current rows equal the last snapshot's source | "Published `<hash>` · 12:04" |
| `Unpublished changes` | a save changed the candidate | "Unpublished changes · Review" |
| `Blocked` | the candidate has problems | "Not publishable: 2 problems" |
| `Publishing` | one atomic swap is in flight per tenant | "Publishing since 12:04 by ada" |
| `Published` | the snapshot is serving | hash, time, actor |
| `Partially published` | some tenants published, one refused | per-tenant table (§5.6) |
| `Unknown` | the snapshot read failed | "Last publish could not be read" |

A chain saved but not published must never carry a "Published" badge. The
service's Networking page says "This service is served by snapshot `4f2a…`;
your changes are not serving yet."

### 5.2 Snapshot history

`/network/publish` lists `ingress_config_snapshots` newest first:
short hash, `createdAt`, actor, reason, `envKind`, and a summary
`+3 ~1 −0 · 1 risky`. Each row opens the diff; actions are **Review**, **Test a
request**, **Roll back**. History is append-only; a rollback publishes a new
snapshot with the old content.

Secret material is redacted on read (`basicAuth.users`, `digestAuth.users`,
`forwardAuth.tls.key`, `rateLimit.redis.password`, 22a §8.3.6). The diff can say
"a value changed" without printing it; the hash still changes, which is the
honest signal.

### 5.3 Rendered-document diff

The diff is of the **document Traefik receives**, not of settings. It is grouped
by the three sections of `LaneTraefikConfig`:

```
Routers (2 changed, 1 added)
  shop-public        changed   rule: Host(shop.example.com)
                                → Host(shop.example.com) && PathPrefix(/v1)
  shop-private       changed   middlewares: [mw-…-headers] → [mw-…-headers, mw-…-rateLimit]
  preview-pr-142     added     rule: Host(pr-142.shop.example.com) && PathPrefix(/v1)

Services (0 changed)

Middlewares (2 added)
  mw-1a2b3c4d-rateLimit   added   rateLimit.average=100, rateLimit.burst=200
  mw-9c0d1e2f-compress    added   compress.excludedContentTypes=[text/event-stream]
```

Rules:

- Group by section first, then by route/definition **source**
  (`platform`, `mapping`, `deploy`, `preview`, `operator`); an operator reviewing
  a tenant change should not read the console's routers.
- Stable ids are what make this readable: `mw-<definitionId first 8>-<kind>`
  and `<route.name>-<lane>` (doc 22 §6). A rename in the UI does not churn the
  diff.
- Field deltas use the path addressing from the settings diff engine
  (`21-settings-diff-engine.md`): `matcher.pathPrefix`, `chains[2]`,
  `target.port`. The ingress provides `IngressChangeSet`; the console does not
  implement a second diff engine (doc 22 §7).
- A filter **Only routes this change affects** and a section tab
  **Changed / All** are the only filters. Counts come from the change set, never
  from the visible rows.
- Each changed row links to the object that decides it: the chain entry, the
  route, the mapping.

### 5.4 Test with a request before publish

The publish page has a two-column panel: **Candidate** and **Published**. The
same host/path/method/headers are evaluated against both through
`ingressExplain` (a read, no lock). The procedure needs to accept a sample
**without** a `routeId`, plus a `candidate | published` selector; doc 22 §8.2
currently only defines `{ routeId, sample }` (see U8 in §11). Differences are
highlighted:

```
                     Candidate                  Published
Verdict              matched shop-public         matched shop-public
Priority             1011                        1004
Chain                6 steps                     4 steps
  rateLimit          applies (100 r/s)           —
  compress           applies                     applies
TLS                  public-tls, ACME            public-tls, ACME
```

This is how "see the diff" becomes "see the consequence". It is not a load test,
a security test, or a live request; the copy says it uses the compiled matcher.

### 5.5 Rollback

Rollback is a forward publish of an older document, through the same validation.
It cannot reintroduce a config the current registry refuses (doc 22 §4.6).

Flow:

1. Snapshot row → **Roll back**.
2. `ConfirmDialog` at `typed` level. Title: "Republish snapshot `4f2a9c1e`?"
   Consequence: "This replaces the document published at 14:20 by ada with the
   one published at 12:04. 4 routes change. It does not revert the settings; it
   publishes the older document." Typed phrase: the short hash.
3. On success: "Republished `4f2a9c1e`. 4 routes are serving the older
   document. This is a new snapshot, `9b31…`."
4. On refusal: "This snapshot cannot be published by the current version:
   `<reason>`. The document serving now is unchanged." Name the exact kind or
   route; do not partially apply.

A rollback button is never labelled "Undo" or "Revert settings".

### 5.6 Per-tenant failure isolation

Publish results are a table, not a boolean:

| Tenant / scope | Outcome | Detail |
| --- | --- | --- |
| northwind | published | 3 routes added, 1 changed |
| storefront | refused | chain `storefront-hardening` uses an unsupported kind `waf` |
| acme | unchanged | no candidate change |

Copy for a partial publish:

> Published for **northwind**. **storefront** was refused: its chain
> `storefront-hardening` uses an unsupported middleware kind. Its last good
> routes are still serving. **acme** had no changes.

Never a green toast when one tenant was refused, and never "Publish failed" when
anything published. The three failure classes are distinct:

1. **Compile refusal for one scope** — that scope keeps its last good routes;
   the others publish.
2. **Write failure** — nothing changed anywhere; "Not published. The ingress is
   still serving `<hash>`."
3. **Poll/convergence not confirmed** — the document was written but no ingress
   has confirmed it. Swarm polls `GET /internal/ingress/traefik-config` every
   5 s (`PROVIDER_POLL_INTERVAL = '5s'` in
   `packages/platform-supervisors/src/traefik/traefik-supervisor.ts`); the file
   publisher rebuilds every 10 s (`PUBLISH_INTERVAL_MS` in
   `apps/api/shared/src/core/modules/traefik/services/managed-ingress-config-publisher/managed-ingress-config-publisher.service.ts`).
   Say "Saved; waiting for the ingress to poll", not "Live".

### 5.7 Capability gates

Explain, preview, diff and test are `service:read`. Every write asks for
`service:ingress:write`. Changing a platform route, or a priority ≥ 2000, asks
for `ingress:manage-platform`. Use `useAccessCapabilities().can(...)` from
`apps/dashboard/src/domains/access/hooks.ts`; while the overview is unknown it
returns `true` so the control stays usable, and the server remains the authority.
Never test a role name. The hidden button is not the boundary.

---

## 6. Unsaved changes, concurrency and previews

### 6.1 Unsaved changes

- The chain editor keeps a local draft. `Save chain` is the only write; there is
  no per-row autosave, because `PUT /entries` replaces the whole ordered list.
- `beforeunload` guards a reload/close. In-app navigation through `AppLink`
  triggers a `ConfirmDialog`: "Leave without saving `payments-hardening`? 2
  entries were moved. Your changes are lost." The discard button is the
  destructive action and is second in the DOM.
- A recoverable draft is stored in `sessionStorage` under
  `ingress-draft:<objectKind>:<id>:<baseVersion>`. Re-opening offers **Restore
  draft** or **Discard**; it never auto-applies. The key includes the base
  version, so a stale draft cannot silently overwrite a newer one.
- The route/definition sheets already close through `FormSheet`; the chain page
  adds the same guard at page level. A dirty editor is not hidden behind a tab
  switch without the guard.

### 6.2 Concurrency

- Writes carry `expectedVersion` (`version` / `updatedAt`). A mismatch returns
  409 `STALE_WRITE`; the editor shows "Someone else changed this chain" with
  **Reload** and **Copy my changes** (JSON to the clipboard). It never force-writes.
- Two tabs editing the same object: the second save gets the same 409. The
  compare view shows the other version's entries, not a generic error.
- Publish is per-tenant serialized with one atomic swap (doc 22 H3). A second
  publisher gets `PUBLISH_IN_PROGRESS` with the actor and start time. The button
  reads "Publishing since 12:04 by ada" and is disabled; do not queue silently.
- Rollback and publish share the lock. A rollback during a publish is refused
  with the same message.

### 6.3 Preview environments

A preview route shares the service's chain, because a preview that skipped auth
or limits would prove nothing (doc 22 §5.3). Two explicit differences:

- `enabled` is driven by the preview lifecycle (`addPreviewRoute`,
  `removePreviewRoute`, `promotePreviewToStable` in
  `apps/api/shared/src/core/modules/domain/services/domain-routing/domain-routing.service.ts`).
  The route's enable switch is disabled with "Controlled by the preview
  lifecycle".
- `PreviewDefaults.protection` may prepend `forwardAuth`/`basicAuth`
  (`apps/dashboard/src/domains/tree/settings-previews/previews.ts`). The chain editor shows those
  as a separate locked prefix: "Preview protection (1 entry, from preview
  policy)" and links to the preview policy. They never replace the shared chain.

Promotion writes a mapping and lets `syncServiceRoutes` retire the preview row by
host; no route is renamed (doc 22 §5.3). The UI says "Promotion writes a domain
mapping; the preview route is retired, not renamed."

---

## 7. Empty and degraded states

| State | What the operator sees | What must not be implied |
| --- | --- | --- |
| no routes for the service | `EmptyState`: "No route reaches this service yet. Its containers can still be reached on the mesh." Actions: **Add a domain mapping**, **Create a route**. | that the service is unreachable everywhere |
| no chain applies | "No middleware chain applies. Requests pass straight to the backend." Tone `idle`, with **Create a chain**. | that the backend is unauthenticated — say only what is known |
| chain resolves to zero enabled entries | `Blocked`: "This chain has no enabled entries. An empty chain is not published." | that an empty chain is a no-op |
| library could not be read | `NotChecked sources={['the middleware library']}` with retry | "no middleware" |
| unknown kind, e.g. a definition created by an older client or a newer build | row: "Unsupported middleware `waf`, kind version 3. This build does not know it." It cannot be edited, only removed or disabled. Publish is blocked while an enabled chain uses it. | that the middleware is absent |
| kind version unsupported | "Written for `rateLimit` version 2; this build supports version 1. Upgrade the definition, or remove it." No raw editor. | that the old config still applies |
| extension disabled while its kind is in a chain | banner on the chain and route, and in the publish result: "The `acme-waf` extension that provides `waf` is disabled. Requests are **not published** while this chain uses it. The last good configuration is still serving." Link: **Open Extensions**. | that the chain was dropped |
| definition disabled but referenced | `Blocked` row naming the definition and the chains that use it | that the definition is only skipped |
| legacy row (`traefikDomainRoutes.middleware` JSON, or a `custom` middleware type) | read-only row: "Legacy middleware from before chains. It is not editable here; migrate it to a definition." Link to the migration note. | that it is a live chain entry with a schema |
| public lane off / `tls: 'none'` | lane chips show `public off`; HTTPS-only kinds are unavailable with §4.4's sentence | that HTTPS is configured |
| snapshot read failed | "Last publish could not be read. The ingress may still be serving a document we cannot show." | "not published" |
| publish in progress | actor and start time; no second publish | that it is stuck |
| generated route | read-only inspector + source link | that it can be edited here |

The fail-closed extension state is the important one: the chain remains saved,
the route remains saved, and **nothing is published** while the extension is
disabled. The console names the extension, the kind, and every affected route;
it never drops the entry to make the document compile.

---

## 8. Component inventory and file layout

### 8.1 Pages

```
apps/dashboard/src/app/(app)/services/[serviceId]/networking/
  page.tsx                       effective chain + routes for one service
  loading.tsx                    RouteLoading variant="detail"
  error.tsx                      RouteError area="networking"
  chains/[chainId]/page.tsx      chain editor (service context)
  routes/[routeId]/page.tsx      route inspector fallback for direct links

apps/dashboard/src/app/(app)/network/
  middleware/page.tsx            definitions + chains library
  middleware/definitions/[definitionId]/page.tsx
  middleware/chains/[chainId]/page.tsx
  routes/page.tsx                all routes
  routes/loading.tsx
  routes/error.tsx
  publish/page.tsx               snapshots, diff, request test
  publish/loading.tsx
  publish/error.tsx
```

Add `networking` to
`apps/dashboard/src/app/(app)/services/[serviceId]/_components/service-tabs.tsx`
and Routes / Middleware / Publish to
`apps/dashboard/src/app/(app)/network/layout.tsx`. Each page follows the existing
`loading.tsx` + `error.tsx` pair shown by `services/[serviceId]/ports/page.tsx`.

The chain editor component is shared by both chain routes; the service context
only changes the breadcrumb and the default scope for "new chain".

### 8.2 Domain modules

```
apps/dashboard/src/domains/network/middleware/
  model.ts                 pure: effective chain projection, provenance, summaries,
                           phase labels, issue grouping, diff grouping
  model.spec.ts            table tests over fixture chains (no React)
  hooks.ts                 TanStack Query reads/writes for /ingress/*
  kinds.ts                 GET /ingress/kinds; per-kind availability and reason from
                           the server's CapabilityFacts; phase groups
  definitions/
    definitions-view.tsx   DataTable: name, kind, scope, used by, state
    definition-panel.tsx   config, values per env, usage, delete
    definition-sheet.tsx   FormSheet: create/edit (kind immutable after create)
  chains/
    chains-view.tsx        DataTable: name, scope, entries, state, used by
    chain-editor.tsx       page frame, inherited prefix, entries, save bar
    entry-list.tsx         ordered list, DnD enhancement, Move up/down
    entry-row.tsx          position, kind, summary, provenance, locks, menu
    kind-picker.tsx        searchable, phase-grouped, disabled reasons
    kind-form.tsx          schema → Control; JSON fallback
    inherited-prefix.tsx   locked block with source links
  routes/
    routes-view.tsx        DataTable: matcher, priority, target, source, chain
    route-inspector.tsx    SplitPane detail: matcher/priority/target/TLS/chain
    route-sheet.tsx        FormSheet: create/edit operator routes
    matcher-fields.tsx     hosts, path, methods, headers; reserved checks
  explain/
    chain-trace.tsx        ordered IngressTraceStep list + response note
    request-simulator.tsx  host/path/method/headers; candidate vs published
  publish/
    publish-view.tsx       state, snapshot list, diff, test
    snapshot-list.tsx      DataTable newest first
    document-diff.tsx      routers/services/middlewares, field deltas
    warning-ack.tsx        one checkbox per warning, ack hash
    publish-result.tsx     per-tenant outcome table
```

`model.ts` is pure and tested with the repo's vitest setup; it is where the
"effective chain" and "issue grouping" logic lives, so the service page, route
inspector and publish page cannot derive it three times.

### 8.3 Reused primitives

| Need | Existing export |
| --- | --- |
| frame, header, measure | `PageFrame`, `PageHeader` (`packages/ui/src/dashboard/layout/page-frame.tsx`) |
| panels | `Panel`, `Section` (`layout/panel.tsx`) |
| tabs | `SectionTabs` (`layout/section-tabs.tsx`) |
| list | `DataTable` + `DataTableColumn` (`data/data-table.tsx`); this is the `DataTableShell` contract in doc 17 §2 |
| sort state | `SortState` (`data/data-table-model/data-table-model.ts`) |
| list URL state | `useUrlState`, `param` (`apps/dashboard/src/lib/url-state/use-search-param.ts`, `lib/url-state/search-params/search-params.ts`) |
| search | `SearchInput` (`input/search-input.tsx`) |
| forms | `FormSheet` (`overlay/sheet.tsx`), `Field` (`input/field.tsx`), `TextInput`, `Textarea`, `Select`, `Switch`, `Checkbox` |
| confirmation | `ConfirmDialog` (`overlay/confirm-dialog.tsx`); its `confirmPhrase` is doc 17's `typed` tier, `destructive` is the `consequence` tier |
| row actions | `ActionMenu` (`overlay/dropdown-menu.tsx`) |
| empty / error / not checked | `EmptyState`, `ReadError`, `NotChecked` (`feedback/`) |
| alerts | `InlineAlert` (`feedback/inline-alert.tsx`) |
| status / time | `Badge`, `StatusMark`, `Time` (`data/`) |
| side-by-side | `SplitPane` (`layout/split-pane.tsx`) |
| code / copy | `CodeBlock`, `CopyButton` (`data/`) |
| disclosure | `Disclosure` (`misc/disclosure.tsx`) |
| keyboard hints | `Kbd` (`misc/kbd.tsx`) |
| capability | `useAccessCapabilities()` (`apps/dashboard/src/domains/access/hooks.ts`); the server is the authority |
| toasts | `notify`, `toast`, `errorMessage` (`packages/ui/src/dashboard/feedback/toast/toast.ts`) |
| navigation | `AppLink` (`apps/dashboard/src/lib/nav/app-link.tsx`) |

Existing screen patterns to copy rather than invent:

- list + filter + `DataTable` + bulk actions:
  `apps/dashboard/src/app/(app)/services/page.tsx`;
- list/detail with provider tabs:
  `apps/dashboard/src/domains/network/domains/domains-view.tsx`;
- network vocabulary and tones:
  `apps/dashboard/src/domains/network/core/words.ts`;
- queries and mutation toasts:
  `apps/dashboard/src/domains/network/hooks.ts`;
- trace steps:
  `apps/dashboard/src/domains/tree/network/network.ts` (`decisionTrail`).

### 8.4 What must be added

| New piece | Why it cannot be reused |
| --- | --- |
| **ordered entry list** (`entry-list.tsx`) | `DataTable` sorts rows; it cannot express an authoritative order or a drag boundary. No DnD dependency exists. Implement pointer drag + roving tabindex + Move up/down in the row menu; do not add a library for this. |
| **phase-grouped kind picker** | `Select` has no groups, search, per-option reason, or disabled-with-explanation. Use `CommandPalette`-like filtering or a combobox; group headings are `role="group"`. |
| **schema form renderer** (`kind-form.tsx`) | `FormSpec`/`useFormState` are hand-authored specs; the registry schema is data. Map the subset in §2.6, with a JSON fallback. |
| **trace list** (`chain-trace.tsx`) | `decisionTrail` is a policy model, not a component. Add the ingress step type and one renderer reused by service/route/publish. |
| **document diff** (`document-diff.tsx`) | No diff panel exists; `lineDiff` in `domains/service-config/model.ts` is a YAML line diff for a manifest, not a grouped Traefik document. Use `IngressChangeSet`, not a new algorithm. |
| **warning acknowledgement** (`warning-ack.tsx`) | `Checkbox` exists; the ack-hash and per-warning grouping are new. |
| **request simulator** (`request-simulator.tsx`) | No screen calls `ingressExplain`; the route inspector needs one form and one result. |
| **route/chain pane** | `SplitPane` exists; the URL selection does not. Add a small local query param (`?pane=route:<id>` or `?chain=<id>`) through `useUrlState`; do not fork the URL grammar with local state. |
| **group Network summary** | The existing group `network` tab (`apps/dashboard/src/domains/tree/components/groups-projects/group-view.tsx`) shows exposure/ports findings; it has no chain or route summary. Add one block that links to the service and fleet editors. |
| **chain option source** | `routing.chains` needs `{ kind: 'chains' }` in the `OptionSource` union (`apps/dashboard/src/domains/tree/schema/types.ts`) and an evaluation branch in `apps/dashboard/src/domains/tree/schema/availability.ts`; the existing multiselect has no chain source. |
| **network vocabulary** | Extend `domains/network/core/words.ts` with middleware, chain, route, lane, publish, refused; do not create a second words file. |

### 8.5 What must not be added

- A second diff engine. The ingress returns `IngressChangeSet`; the console
  renders it.
- A client-side phase sort that reorders an operator's chain. Phase is a warning
  input, not the order.
- A generic JSON editor as the primary kind form.
- An optimistic publish. The button reflects the per-tenant result.
- A role check. Use the capability catalogue.
- A "Configured elsewhere" panel with no producer.

---

## 9. Accessibility and copy

### 9.1 Reordering

- The list is `role="list"` / `role="listitem"` with an explicit position in the
  row text: `1. ipAllowList`, `2. headers`. The position is also in the
  accessible name of the move controls: "Move Security headers up".
- Every row exposes **Move up** and **Move down** in its `ActionMenu`. They are
  the keyboard path and the test path. They are `aria-disabled` at a boundary,
  with the reason in the item text ("Enforced above; change it at northwind").
- A focused row responds to `Alt+↑` / `Alt+↓`. The shortcut is in the row's
  `aria-describedby` and the page keymap. Do not use `aria-grabbed` (deprecated).
- After a move, focus stays on the row and a polite live region announces:
  "Rate limit moved to position 2 of 4." The response direction is not announced
  on every move; it is a one-time paragraph in the trace.
- Drag is pointer-only enhancement. Touch uses the handle or the menu; the menu
  is never hidden on small screens.
- The inherited prefix is not draggable and not a drop target. Its lock is
  conveyed by text ("Enforced by northwind"), not only an icon.

### 9.2 Picker and forms

- The kind picker is a searchable combobox. Group headings are real headings;
  options expose `aria-disabled` and a reason as description text, not `title`
  only. An unavailable kind is a real disabled control (`disabled` on a button
  or option), so a screen reader and `assertDisabled` agree on its state.
- `Field` owns `htmlFor`, hint, required-in-text, `aria-invalid` and
  `aria-describedby`. A generated field keeps those; the JSON fallback gets the
  same error plumbing.
- The save bar is one region. `FormSheet` keeps Cancel first and blocks every
  close path while pending (doc 17 §4).
- The request simulator labels Host, Path, Method and Headers; the result is a
  heading plus an ordered list, not a table of unlabeled cells.

### 9.3 Diff and trace

- Trace is an `<ol>`; each item includes position, kind, phase and outcome as
  text. The response-reverse note is a paragraph after the list.
- Diff uses `<ins>`/`<del>` and a `+`/`−` glyph plus the words "added" and
  "removed"; color is never the only signal. A "show unchanged" toggle is a
  `Switch` with a visible label.
- The document diff's counts are a heading (`3 routers changed`), and each
  group is a `<section>` with its own heading. No nested scroll traps.
- A skipped trace step is exposed to assistive tech as "skipped: disabled here",
  not hidden.

### 9.4 Copy for destructive and security-relevant edits

| Action | Title | Consequence | Confirm label | Tier |
| --- | --- | --- | --- | --- |
| remove entry | "Remove rate limit from `payments-hardening`?" | "It stops applying to the 4 routes that use this chain. Requests keep reaching the backend without a limit." | "Remove rate limit" | consequence |
| detach chain from route | "Detach `payments-hardening` from `shop`?" | "Its 4 entries stop applying to this route. The route still deploys." | "Detach chain" | consequence |
| disable an auth entry or chain | "Turn off sign-in on `shop`?" | "Basic sign-in will not run for any request to this route. The backend remains reachable without it. Type the chain name to confirm." | "Turn off sign-in" | typed |
| disable an allow-list | "Turn off the address allow-list?" | "Every address that can reach the host will be admitted. Type `payments-hardening` to confirm." | "Turn off allow-list" | typed |
| delete a definition in use | "Delete `ops-basic-auth`?" | "It is used by 2 chains and 7 routes. Deleting it removes it from all of them and blocks their next publish." | "Delete definition" | typed (`ops-basic-auth`) |
| force-delete a definition | "Deactivate `ops-basic-auth` and detach it?" | "2 chains lose the entry; 7 routes stop applying it at the next publish. The last good configuration keeps serving until then." | "Deactivate and detach" | typed |
| publish | "Publish 5 changes to the ingress?" | "3 routes change across 2 projects. 1 warning was acknowledged. Nothing is deployed." | "Publish to ingress" | consequence |
| roll back | "Republish snapshot `4f2a9c1e`?" | "This replaces the document published at 14:20 by ada with the one from 12:04. 4 routes change. It does not revert the settings." | "Republish snapshot" | typed (short hash) |
| acknowledge a warning | checkbox label | "I understand retries may replay a POST body." | — | checkbox |

Rules, in every tier: Cancel is first and takes focus; Esc, overlay and X cancel;
pending blocks every close path; a failed `onConfirm` keeps the dialog open with
`role="alert"`; the confirm label names the object and the verb. Never "OK",
"Continue" or "Yes".

Security-relevant copy states the blast radius and what keeps serving:

- "This removes the sign-in check from `shop` for every request."
- "The last good configuration keeps serving until a later publish succeeds."
- "This needs HTTPS, and no lane serves HTTPS."
- "The public lane is a tunnel; the ingress sees the connector, not the client."

### 9.5 Vocabulary

| Use | Do not use |
| --- | --- |
| middleware definition, or "middleware" once the definition is named | "plugin" (except the extension seam's provider, which is an **extension**) |
| chain | "middleware list", "stack" |
| route | "rule" (the rule is the rendered matcher string) |
| entry | "item", "step" in the editor (a step is a trace row) |
| lane | "network", "mode" |
| enforced / inherited / set here | "global", "local" (those name scopes, not precedence) |
| publish, snapshot, roll back | "save", "deploy", "undo" |
| saved, serving, unpublished | "live" unless an ingress has confirmed it |
| extension | "plugin", "marketplace" |

---

## 10. Acceptance scenarios in the QA browser harness

The harness is `qa/run.mjs` with cases in `qa/cases/*.mjs` (format in
`qa/README.md`). Add `qa/cases/network.mjs` (planned; `qa/cases/` holds only the
demo-domain cases today) exporting `NETWORK_CASES` and import
it in `qa/cases.mjs`, beside `FINTECH_CASES` and the others. Run one case with:

```sh
node qa/run.mjs --case=NET-01
```

The harness has no drag-and-drop and no JSON assertion. That is not a reason to
weaken the scenarios: it forces the UI to expose keyboard reorder and
human-readable positions, summaries and outcomes, which is the accessibility
contract in §9. The steps below use the visible names from §2–§5.

Fixture assumptions:

- a service exists and `{{serviceId}}` is captured by an earlier case;
- the root group has an enforced chain containing `ipAllowList`, so the
  inherited prefix is real;
- the stack's public lane is off or has no TLS lane, so `redirectScheme` to
  HTTPS is refused (§4.4);
- a prior snapshot exists to roll back to.

```js
export const NETWORK_CASES = [
    {
        id: 'NET-01',
        area: 'create',
        title: 'Create a service chain with a headers entry and a rate limit',
        preconditions: 'A service exists; the actor can write ingress settings.',
        steps: [
            ['goto', '/services/{{serviceId}}/networking'],
            ['click', 'Add middleware'],
            ['click', 'Security headers'],
            ['click', 'Add to chain'],
            ['click', 'Add middleware'],
            ['click', 'Rate limit'],
            ['fill', 'Average requests per second', '100'],
            ['fill', 'Burst', '200'],
            ['click', 'Add to chain'],
            ['click', 'Save chain'],
            ['assertText', 'Unpublished changes'],
            ['assertText', '100 r/s, burst 200'],
            ['capturePath', 'chainId', '/networking/chains/([^/]+)$'],
        ],
    },
    {
        id: 'NET-02',
        area: 'update',
        title: 'Reorder an own entry while the inherited prefix stays locked',
        preconditions: 'NET-01 created the chain; the root enforces one entry.',
        steps: [
            ['goto', '/services/{{serviceId}}/networking/chains/{{chainId}}'],
            ['assertText', 'Enforced by the root'],
            ['assertNoText', 'Remove ipAllowList'],
            ['click', 'Move Rate limit up'],
            ['assertText', '1. Security headers'],
            ['assertText', '2. Rate limit'],
            ['assertText', 'Unpublished changes'],
            ['click', 'Save chain'],
            ['assertText', 'Unpublished changes'],
        ],
    },
    {
        id: 'NET-03',
        area: 'create',
        title: 'Attach the chain to a new operator route',
        preconditions: 'NET-01 created the chain.',
        steps: [
            ['goto', '/services/{{serviceId}}/networking'],
            ['click', 'Add route'],
            ['fill', 'Hosts', 'shop-{{run}}.example.com'],
            ['fill', 'Path prefix', '/v1'],
            ['fill', 'Port', '8080'],
            ['click', 'Attach chain'],
            ['click', 'payments-hardening'],
            ['click', 'Save route'],
            ['assertText', 'shop-{{run}}.example.com'],
            ['assertText', '/v1'],
            ['assertText', 'payments-hardening'],
        ],
    },
    {
        id: 'NET-04',
        area: 'update',
        title: 'Review the rendered Traefik diff before publishing',
        preconditions: 'NET-01 and NET-03 left unpublished changes.',
        steps: [
            ['goto', '/network/publish'],
            ['assertText', 'Unpublished changes'],
            ['click', 'Review changes'],
            ['assertText', 'Routers'],
            ['assertText', 'Middlewares'],
            ['assertText', 'rateLimit'],
            ['assertText', 'Added'],
        ],
    },
    {
        id: 'NET-05',
        area: 'update',
        title: 'Publish the candidate and see the snapshot hash',
        preconditions: 'NET-04 showed a valid diff with no problems.',
        steps: [
            ['goto', '/network/publish'],
            ['click', 'Publish to ingress'],
            ['assertText', 'Published'],
            ['assertText', 'No unpublished changes'],
            ['assertText', 'Snapshot'],
        ],
    },
    {
        id: 'NET-06',
        area: 'update',
        title: 'Roll back to the previous snapshot as a forward publish',
        preconditions: 'At least two snapshots exist after NET-05.',
        steps: [
            ['goto', '/network/publish'],
            ['click', 'History'],
            ['click', 'Roll back'],
            ['assertText', 'Republish snapshot'],
            ['click', 'Republish snapshot'],
            ['assertText', 'Republished'],
            ['assertText', 'new snapshot'],
        ],
    },
    {
        id: 'NET-07',
        area: 'update',
        title: 'Refuse an HTTPS-only kind on a stack with no TLS lane',
        preconditions: 'The public lane is off, or the edge terminates TLS without a trusted forwarded scheme.',
        steps: [
            ['goto', '/services/{{serviceId}}/networking'],
            ['click', 'Add middleware'],
            ['assertDisabled', 'Redirect to HTTPS'],
            ['assertText', 'This needs HTTPS, and no lane serves HTTPS.'],
            ['click', 'Cancel'],
        ],
    },
    {
        id: 'NET-08',
        area: 'create',
        title: 'Trace a request through the route and its chain',
        preconditions: 'NET-03 created the route; the chain has at least two entries.',
        steps: [
            ['goto', '/network/routes'],
            ['click', 'shop-{{run}}.example.com'],
            ['click', 'Test with a request'],
            ['fill', 'Path', '/v1/orders'],
            ['choose', 'Method', 'GET'],
            ['click', 'Send request'],
            ['assertText', 'Matched route'],
            ['assertText', 'Priority'],
            ['assertText', 'stripPrefix'],
            ['assertText', 'rateLimit'],
            ['assertText', 'backend'],
        ],
    },
]
```

What each scenario proves, beyond "the page loads":

| Case | Contract |
| --- | --- |
| NET-01 | the kind picker, generated form, append-only add and "saved is not published" badge |
| NET-02 | inherited entries are locked and cannot be removed; keyboard/menu reorder changes position; the save is explicit |
| NET-03 | a chain attaches to a route with a structured matcher and a target |
| NET-04 | the diff is the rendered document, grouped by routers/services/middlewares |
| NET-05 | publish produces a snapshot and clears the unpublished state |
| NET-06 | rollback is a forward publish and says so |
| NET-07 | a capability refusal is visible **before** a form can be filled, with the reason |
| NET-08 | the request trace names the matched route, priority, chain steps and backend |

A case that cannot pass because the public lane is on should be re-run in a
fixture with the lane off; it must not be weakened to assert a generic error.
The refusal is the product behaviour under test.

---

## 11. Decisions this UX adds to doc 22

These are gaps the console forces; they are small, but they change contracts
and should be accepted in doc 22 before implementation.

| # | Decision | Why |
| --- | --- | --- |
| U1 | `ChainEntry` gains `enabled: boolean` (default true). The compiler omits a disabled entry and the trace reports `skipped (disabled here)`. | "Disable this middleware for this chain" is the common operator action; disabling the definition affects every chain. |
| U2 | A disabled definition referenced by an **enabled** chain is a `problem`, not a silent skip. | Removing an auth check while the router deploys is the failure doc 22 §4.1 exists to prevent. |
| U3 | Same-chain duplicate is a **definition copy**, because `unique(chain_id, definition_id)` and dedupe-by-definition forbid two entries of one definition. | The UI must not offer an operation storage rejects. |
| U4 | Add `RESERVED_HOST_CLAIMED` (parallel to `RESERVED_PATH_CLAIMED`) and `MIDDLEWARE_VERSION_UNSUPPORTED` to the typed error set. | The console needs to distinguish a reserved host from a matcher conflict, and an old kind version from an unknown kind. |
| U5 | A route or snapshot detail is selected in the URL with `?pane=route:<id>` / `?snapshot=<hash>`, using `useUrlState`, not local state. | Doc 17's rule: list/detail selection survives reload and Back. The URL grammar is extended, not forked. |
| U6 | Publish results are per tenant/scope even when the writer swaps one document. | The operator needs "who is serving what", and a refused tenant must not be reported as a failed publish. |
| U7 | `ipAllowList` capability is gated on client-IP trust (`clientIp`, forwarded headers), not on TLS. | The tunnel case is the real refusal; TLS alone does not make an allow-list work. |
| U8 | `ingressExplain` accepts `{ sample, routeId?, view: 'published' \| 'candidate' }` and returns the matched route plus its steps. A route does not have to exist to explain a candidate matcher. | "Test with a request" must work before the first publish and must compare candidate against published. The current `{ routeId, sample }` cannot answer either. |
| U9 | `ingressListKinds` returns per-kind, **per-lane** `availability: { lane, available, reason }`, computed from `CapabilityFacts`. | The console must disable a kind "before a form can be filled"; doc 22 returns `requirements` but not the facts, so a browser-side evaluation would be a second, wrong authority. Lane granularity is required because a route is compiled once per visible lane. |

The console does not add a marketplace, an install path, a second diff engine or
a client-side compiler. Every write it offers is one of the procedures in doc 22
§8.2; every read it shows is one of `ingressListKinds`,
`ingressListMiddlewares`, `ingressListChains`, `ingressListRoutes`,
`ingressGetCompiled`, `ingressPreview`, `ingressExplain`,
`ingressListSnapshots`.
