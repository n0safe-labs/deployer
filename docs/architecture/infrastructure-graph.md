# The infrastructure graph

Written 2026-11-25, revised 2026-11-26 for the tree of groups and services. Status: the model and
the dashboard screens exist for **one level of groups** (the dashboard still calls them projects);
nested groups, cascading settings, boundaries and blueprints are the target and are not built; the
backend does not yet hold any of it (see "What the backend must provide"). The product-level
description is `deployer-model.html`.

## 1. The principle

**Everything a company runs is a node in one graph, and everything you create is one of two things: a
group or a service.**

```
root group                     the company (several root groups can share one install)
├─ group                       any depth, up to 8 levels; holds groups and services
│  ├─ group …
│  └─ service                  a leaf, in exactly one group; holds components
│     └─ instance              one per environment it runs in: shop@production
│        │                     (a service with no environments has one instance shared by all)
│        ├─ component …        one primitive each
│        └─ preview            a temporary instance cut from this one (never an environment)
└─ _internal                   reserved root group: the platform's own services (hidden)

Declared on groups and drawn as nodes (not created in the tree): environments (a declaration,
not a node), providers (git, DNS, registries, clouds, secret managers), external APIs, domains,
routers, load balancers, boundaries.
```

Four rules follow from it:

1. **Containment is not an edge.** A service *belongs to* a group. A domain *routes to* a service.
   The first is the hierarchy, the second is a connection.
2. **A service is one thing per environment, not one thing per group.** Environments are a
   *dimension*: groups declare them, a service opts in, and each pair is an instance with its own
   replicas, health, version and bindings. The environment is a **lens** over the tree, not a
   container in it. Use separate groups (`prod/shop`, `staging/shop`) only when owner, account or
   regulation differ; you then lose promotion and compare.
3. **The platform is in the graph.** The control-plane services, the edge, the databases and the mesh
   agent are services too, under the reserved root group `_internal`. "What does my API depend on?"
   has one answer whether the dependency is a customer database or the platform's own queue.
4. **Settings flow down.** Every group and service carries the same settings sections; the nearest
   level wins (section 1.1).

The point of one graph is that **boundaries become visible**: a preview that can reach production
data, staging reading production, a service calling across a boundary that does not allow it. Those
crossings are computed from the edges, not drawn by hand.

### 1.1 Settings that flow down (planned)

Sections: environments, domains, providers, source defaults, runner defaults, network, routing and
edge, variables and secrets, placement, releases, access, operations, ownership, blueprint.

| Mode | Meaning |
|---|---|
| override | one value; the nearest level wins |
| merge | maps and lists add up across levels |
| default | a starting value lower levels may replace |
| enforce | set by a level; nothing below may loosen it, lower levels may only tighten |

Within one level a value scoped to an environment kind beats an unscoped one. Every effective value
carries its **provenance** (which level set it) and can be reset to inherited. Moving a service or a
group re-resolves everything under it and shows the diff first. A group can carry a **blueprint**
(what a new service created there starts with); Add service opens pre-filled from it.

### 1.2 Environments as declarations

A group declares environments: name, **kind** (production, staging, development, other), place in
the promotion order, overrides. They are inherited; a subgroup may add one, not rename or remove one
an ancestor enforces. The same name at two levels is one environment; policies and findings key on
the kind, never the name. A service lists the environments it runs in, chosen from those visible from
its ancestors.

## 2. Primitives and composites

A **service** is a composition of **components**; each component is one **primitive**.

| Group | Primitives |
|---|---|
| Serve requests | web app, API, static site, function |
| Run work | worker, scheduled task (cron), one-off job |
| Keep data | database, cache, message queue, object storage, search index |
| Support | tool |
| Edge | proxy, API gateway |

A primitive brings defaults: replicas, how far its ports reach, whether it is stateful (gets a volume
and a stable identity, is never scaled to zero), and the process type it runs as.

A service with one component is the common case. A **composite** service has several (a web app,
its worker, its cache) that are named, deployed and rolled out together but **scale, place and
expose independently**. A component's port can be promoted so the composite exposes it as a whole.

**Compose import** produces either shape:

- **Split** (default): every compose service becomes its own platform service.
- **Group**: several compose services become components of one composite service.
- **Split further**: one compose service becomes several components, one per port (a broker's AMQP
  and management ports) or one per process (a Procfile's web, worker, clock).

The plan states, for every port, how far it is exposed and **why** ("a database is shared with the
group, not the internet; the compose file publishes 5432 to the host, kept only if you opt in").
Nothing is applied until an operator confirms.

## 3. Ports, exposure and detection

A port has a name, a number, a protocol and an **exposure**, narrowest first:

| Exposure | Reached by |
|---|---|
| process | the process that opened it |
| service | every process and component of the same service |
| group | every service of the nearest group |
| ancestor | every service below a named ancestor group, up to the root: a team, a division, the company |
| public | the internet, through a router |

Ancestor exposure replaces "global plus a grant": to share a service with the company, expose its
port up to the root; to share with one division, up to that division.

**Detection** suggests ports; it never decides. Sources, with the confidence the model gives them:
a socket seen listening (0.97), a label (0.95), `PORT` in the environment (0.90), a compose file
(0.90), a Dockerfile `EXPOSE` (0.88), the image's known ports (0.85), a Procfile (0.80), a framework
default (0.60). Several sources agreeing raise confidence; the evidence is shown as a sentence. A
detected port stays an unconfirmed suggestion until an operator accepts it.

## 4. Bindings (naming and linking)

A **binding** connects a consumer to a provider's port under a stable name:

- the **internal name** is the provider's path reversed (`orders.partners.northwind.internal`); an
  **alias** can be added per consumer;
- an **environment variable** injected into the consumer (`DATABASE_URL`);
- the **distance rule**: a binding works when the consumer sits inside the distance the provider's
  port reaches (its group, or an ancestor's subtree). There is no separate grant to hand out;
- **per-environment**: `consumerEnvId` and `providerEnvId`. Left empty, a binding joins the same
  environment on both ends. A **preview** with no copy of a provider uses the one in the
  environment it was cut from (a preview of staging uses staging's database), never silently
  production's.

Pointing a binding at another environment, or across a boundary that does not allow it, is allowed
only with an explicit allow and is flagged as a crossing.

## 5. Tools and "what can run on what"

A **tool** declares where it can run (`runsOn`) and how to recognise a fit:

- `kinds`, `imagePatterns` (globs), `portNumbers`, `portNames`, `protocols`, `labels`, `nameGlobs`;
  every stated clause must match, and an empty selector matches nothing.
- `detect` strategies: from the image, from a socket seen listening, from an environment variable,
  from a label, by probing.
- a **mode**: sidecar (one next to each target), shared (one instance for all targets) or
  standalone.
- where it is **attached**: on a service, or on a group, which applies it to every matching service
  below (Mailpit at the root reaches the whole company).

The matcher returns *why* it matched ("the image is postgres; it listens on 5432"). Strong matches
are attached automatically as **detected** tools, still disabled until enabled; weak ones are
suggestions.

## 6. Routing: how a request travels

```
client → DNS → entrypoint → TLS → router → middleware… → load balancer → service → replica
```

- **Entrypoint**: a listening port and protocol, optionally terminating TLS.
- **Router**: hosts (wildcards), path prefix, methods, headers; chooses by explicit priority, then by
  the longest rule (Traefik's default). Middlewares apply in order and **order matters**.
- **Middleware**: redirect to HTTPS, strip prefix, basic auth, IP allow-list, rate limit, headers,
  compression, CORS. A middleware can end the request (308, 401, 403).
- **Load balancer**: round robin, least connections, client-address hash, weighted, random; health
  checks, sticky sessions, retries, timeouts, circuit breaker; weights double as canary splits.

The dashboard can **trace** a request through this configuration without sending one (like GCP's
connectivity tests): every hop says what happened and why, a failure names the hop, and the routers
that were considered say why each did or did not match. The same declaration generates Traefik v3
dynamic configuration.

## 7. Network policy and boundaries

A group can be marked a **boundary** (planned; today each project has one network). A boundary has a
range, a DNS suffix, a **default stance** (`allow-inside` or `deny-all`), optional **mutual TLS**,
**egress** control and **policies** (allow or deny, from, to, ports). A group that is not a boundary
inherits the nearest one above it. Evaluation order, like a firewall: an explicit **deny** wins; then
the exposure rules; then an explicit **allow**; then a **binding**; then the nearest boundary's
default stance. By default production reaches production and staging reaches staging; anything across
environments is a crossing and needs an explicit allow. A tester shows the verdict and the reason for
any pair of services.

## 8. The Kubernetes mapping

| Kubernetes | Deployer |
|---|---|
| Namespace, or a folder of namespaces | group (any depth) |
| Namespace per stage / overlays | environment (a dimension: one instance per service) |
| Preview namespace per pull request | a preview: a temporary instance of a service, wired to what it uses |
| Deployment | service with `replicated` placement |
| DaemonSet | `global` placement (one per matching node) |
| StatefulSet | `stateful` placement (stable identity, own volume) |
| Job / CronJob | job / scheduled task primitives |
| Pod with sidecars | composite service, or a sidecar tool |
| Service (ClusterIP) | binding + internal DNS name (the path reversed) |
| Ingress / IngressRoute | router |
| Service mesh traffic split | load balancer weights, canary rollout |
| NetworkPolicy | boundary + network policy + default stance |
| Node selector / affinity / topology spread | placement policy |
| PodDisruptionBudget | `minAvailable` |
| PriorityClass | placement priority |
| HPA | autoscaling policy (min, max, target CPU) |
| ResourceQuota / LimitRange, admission policy | limits and enforced settings set on a group |
| RBAC | roles inherited down the tree, limited by environment kind |
| Cluster-scoped / shared resources | a service exposed up to an ancestor, or with no environments |

## 9. The `_internal` group

The platform's own services, seen the way a customer's are: processes, ports, links, logs, health.

- Real where the engine knows: names, images, state, ports, CPU, memory, restarts come from the
  containers; a service is every container with the same cleaned name (`compose-svc-fleet-dev` →
  `svc-fleet`), a replicated service shows its replicas as processes.
- Links come from the platform's own deployment definitions and are labelled so; the engine does not
  report connections.
- **Read-only by design**: nothing here offers delete or redeploy.
- **Hidden**: not in the groups list, the rail or the palette. Reached with `g _`, a direct URL, a
  link from Infrastructure, or by typing `_internal` in the groups search.

## 10. Looking at a whole company

A company's graph has thousands of nodes. The view **starts closed**: the root group's children.
The person opens what they care about.

- **Expansion**: opening a group shows its groups and services; opening a service shows its instances,
  and an instance its components, as deep as wanted.
- **Edge lifting**: an edge whose end is hidden is drawn to the nearest visible ancestor and merged:
  ten services in a closed group calling one database become one edge, "10 links".
  Opening the group un-merges them. Filters use the same rule, so a hidden kind never leaves a
  dangling line.
- **Environment lens**: filter or colour the whole tree by environment or kind (see only production).
- **Filters**: environment kinds, previews, platform, external, **only crossings**, search (opens the
  ancestors of every match).
- **Blast radius**: what stops working if a node, or a whole group, goes down; and what a node
  needs, however far down. "Depends on" has a single stated direction per edge kind.
- **Findings**: computed, severity-worded: a preview reaching production, production depending on a
  non-production service, staging reading production, a call across a boundary that does not allow it, a domain that
  points nowhere or is unverified, a preview past its time, a failing service with dependents, a
  production service that is stopped but still routed, an orphaned tool, an undeployed service.
- **Events**: releases, incidents, scale, config, previews, access: attached to the node they
  happened to and rolled up into closed containers.
- Always a **keyboard-accessible tree** alongside the canvas.

## 11. What the backend must provide

None of the above is stored by the backend today: the dashboard derives it from the real services,
environments and domains (one level of groups) and keeps the rest in the browser, per top-level
group. To make it real:

### 11.1 Entities (persisted, versioned, audited)

- `group` (parent, name, path, depth ≤ 8, reserved flag for `_internal`) and `service` with a
  `group_id`; a path is unique and is the address
- `setting` (node = group or service, section, mode, value, scope: environment kind or name,
  `enforced_by`), with a resolver that returns the effective value **and its provenance**
- `environment_declaration` (group, name, kind, order, overrides) and the service's chosen
  environments; `service_instance` (service × environment: replicas, health, version, status; a
  service with no environments has one shared instance)
- `blueprint` (group → stack, builder, runner, tier, owner)
- `service_component` (service, primitive, source, build, runner, placement, rollout, compose origin)
  and `component_link`
- `process` and `port` (with exposure **up to a distance**: process, service, group or an ancestor
  group id, public; published port, source, confidence, confirmed)
- `binding` (consumer, provider port, alias, env var, consumer env, provider env; no grants)
- `tool_declaration` and `tool_install` (selector, detect strategies, mode, attached on a service or
  a group, targets)
- `router`, `middleware`, `entrypoint`, `load_balancer` (+ targets, health check, sticky, canary)
- `boundary` (a group flag with range, DNS suffix, stance, mTLS, egress) and `network_policy`
- `topology_event` (or reuse the audit and release events with a node reference)
- preview: `baseline_instance`, `expires_at`, `branch`, wiring per dependency

### 11.2 Workers and enforcement

- **Settings resolver**: effective values with provenance for any node and environment; enforce checks
  on every write (nothing below loosens an enforced value); a **move preview** that diffs the
  effective settings before a service or group is re-parented.
- **Port detection service**: parse Dockerfile/compose/Procfile at build; read listening sockets from
  the running container through the node agent; probe; store candidates with evidence.
- **Name resolution**: an internal resolver giving the reversed path per environment, with the
  preview-to-parent fallback; inject binding variables at deploy time; check the distance rule.
- **Network enforcement**: map each boundary to an overlay network (and per environment where
  isolation is wanted), apply policies (deny wins), egress allow-lists, optional mutual TLS with
  automatic certificate issuance and rotation.
- **Proxy configuration**: generate and apply Traefik configuration from routers, middlewares,
  entrypoints and balancers, with a dry-run diff; per-environment and per-preview domains taken from
  the nearest group that sets one (wildcard certificates); weighted services for canary.
- **Rollout controller**: rolling, recreate, blue-green and canary with pauses, health gates and
  automatic rollback; placement (global, stateful, spread, affinity, node selectors,
  `minAvailable`) mapped to the scheduler.
- **Preview lifecycle**: create from a pull request under the group's preview policy, bind to the
  baseline environment's providers, destroy on merge, close or expiry, and prevent a binding from a
  preview to production without an explicit, audited override.
- **Exposure up the tree**: a port exposed to an ancestor is reachable by every service below it;
  no grant objects.
- **Compose import**: server-side parsing with the same plan semantics, landing in the group it was
  opened from and its blueprint, applied atomically with rollback.

### 11.3 Read model for the graph

- A **materialised graph** kept up to date incrementally (not rebuilt per request), filtered by the
  caller's permissions.
- **Server-side expansion**: `graph.children(nodeId)` and `graph.edgesFor(nodeIds)` so a company
  with 10,000 nodes never ships the whole graph; the client lifts and merges edges for what it has.
- **Queries as procedures**: `graph.blastRadius`, `graph.dependencies`, `graph.path`,
  `graph.findings`, `graph.events`.
- A stable **node id scheme** (the dashboard uses `project:` for a top-level group, `env:`,
  `domain:`, `inst:<service>@<env>`, `tool:`, `provider:`, `ext:`, `platform:`; the tree needs
  `group:<path>` and a path-based service id; keep a mapping).

### 11.4 Security

- Every graph read and every topology write needs an access declaration; a user sees only the
  groups they may see. Roles are **inherited down the tree** and **limited by environment kind** (a
  developer may read staging and not production); a lower level may add people but not loosen what
  an ancestor enforces.
- Container files, terminal and remote execution need step-up, a dedicated permission and an audit
  entry per session.
- Findings about production must be visible to the people who can act on them even when the
  underlying group is hidden from them (decide the policy).

## 12. Decisions still to make

- Is a **service instance** a first-class stored thing, or derived from releases? (The model treats
  it as first-class because bindings and health differ per environment.)
- Do **previews** get their own network, or share the baseline's? (The model assumes shared with the
  baseline by default, with a binding fallback, and flags any reach into production.)
- Is **mutual TLS** per boundary, per environment, or per binding?
- Which **graph size** do we commit to (nodes per root group, edges per second of change)? It
  decides whether the graph can be a relational view or needs a graph store.
- Who may **expose a port up to an ancestor**: any service owner, or only the owner of the ancestor
  group? Exposing to the root is the new "global service".
- **Merge semantics** for lists across levels (order, duplicates, removing an inherited item), and how
  `enforce` applies to a merged list.
- What happens to a service's instances when a group removes an environment it declared, or when a
  service is moved to a group that does not declare one of its environments.
- **Depth**: 8 levels is the proposal. The cost of deep trees is resolution time and screen
  readability, not storage.
- How the tree is **stored**: rows in the database as the source of truth with a files-in-git
  projection (one settings file per group, one directory per service), or git as the source of truth.
