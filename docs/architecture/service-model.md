# The service model: source, build, image, run

This replaces "a service is a git repository or a container image". Written 2026-11-25, revised
2026-11-26. Nothing here has been run against a backend; it is the model the dashboard writes and the
backend has to grow into. Where a service sits in the tree, how environments and settings work, and
the product-level description are in `deployer-model.html`; the graph is in `infrastructure-graph.md`.

## Where a service sits

There are two things you create: a **group** and a **service**. Groups nest (up to 8 levels); a
service is a leaf in exactly one group and holds components. Environments are not nodes: groups
declare them (name, kind, promotion order, overrides), a service opts in, and each pair is an
**instance** (`northwind/storefront/shop@production`); a service with none has one shared instance
(replacing the "global service"). Settings sections flow down the tree with override, merge, default
and enforce modes, and every effective value shows its provenance. Port exposure is a distance up the
tree (process, service, group, ancestor, public), which replaces project/global plus grants; the
internal name is the service's path reversed. A group can carry a **blueprint** (what a new service
there starts with) and can be a **boundary** (network edge). Today's dashboard has one level of
groups (it calls them projects); everything above that is planned.

## The chain

```
PROVIDER (where it comes from + where in it + what starts a release)
   -> BUILDER (builder + its settings)      only when the provider yields code
   -> IMAGE (stored by the platform, or pulled as it is)
   -> RUNNER (how the image is executed: kind, command, health, volumes, limits, stop, security)
```

A component declares all three. The **primitive** says what it IS; the **runner**
(`source/runner.ts`) says HOW it runs: long-running service, function, scheduled run, one-off
job, one per node, or static file server. The kind decides which runner fields exist (a function
has no restart policy or volume, a scheduled run no health probe, a static server no command).

Each link is its own declaration (`apps/dashboard/src/domains/source/model.ts`):

- **Provider** says where the thing is: GitHub, GitLab, Bitbucket, Gitea or Forgejo, any git URL,
  Docker Hub, GHCR, GitLab registry, Quay, ECR, Google Artifact Registry, Azure CR, a private
  registry, an uploaded archive, an archive URL, a template, or the image another service builds.
- **Source** adds the connected account, the location (`owner/repo`, an image name), the reference
  (branch, tag, commit, tag, tag pattern, digest), the folder for a monorepo, watch paths,
  submodules, the architecture, and the **trigger** (push, tag, new image, upstream release, manual).
- **Builder** is only asked when the provider yields code: detect, Dockerfile, Nixpacks, buildpacks,
  static site. It owns its own fields (Dockerfile path and target stage; install and build
  commands; builder image; output folder) and where it runs (shared or dedicated builder).
  An image provider has no builder: the section says why and disappears from the pipeline.

Moving a repository from GitHub to GitLab keeps the builder. Changing the builder never touches
the provider.

## How this maps to the backend's "runners"

The runtime service already has runner modules (`tier/runtime/src/modules/runners`: dockerfile,
nixpacks, railpack, buildpack, static, compose, docker-compose, swarm) and a configuration
`runnerType` of docker, buildpack, static or custom. Those mix two things this model keeps apart:

| Backend runner module | Builder here | Engine here |
|---|---|---|
| dockerfile, nixpacks, railpack, buildpack, static | the same names | decided by the engine |
| docker | (image as it is: no builder) | one Docker host |
| swarm | (any) | Swarm |
| compose, docker-compose | Docker Compose (via the importer, which splits it) | Docker or Swarm per component |

The execution mode (service, function, schedule, job, daemon, static server) has no backend
counterpart yet; today a service is always a long-running one, and cron and jobs are separate
entities. Adding it is part of the backend work in the list below.

## What a service declares

Besides its components, a service declares a **tier** (critical, standard, best effort) and an
**owner**, stored as labels (planned: inherited from a group and overridable), and the add-service
form ends with the whole service rendered as one manifest (`topology/manifest.ts`): per component its
provider, release trigger, builder, runner, copies, ports, volumes and wires, then what the service
exposes and what it depends on. The form is a launcher (Application, several things together,
template, compose file, database engines, more types), then a name, then provider/builder/runner on
the service page; the detailed route is components, wiring, manifest. Component settings can be
edited afterwards on the Components tab (source and build, runner, placement and rollout).

## Service, component, primitive

A **service** is a named unit. It holds one or more **components**; each component is one
**primitive** (web app, API, static site, function, worker, scheduled task, job, database, cache,
queue, object storage, search, tool, proxy, gateway) and has its own source, build, copies,
placement, rollout and ports. "A web app and its database" is one service with two components,
the web app from GitHub and the database from Docker Hub. Components of one service reach each
other by name without a grant (`ComponentLink`); a binding is only for another service.

Each primitive asks different questions (`primitive-profile.ts`): a database leads with engine,
storage and backups; a scheduled task leads with the schedule (read back in words) and the
command; a web app leads with repository and builder, then port and health path. A port inside a
stack defaults to "this service", never public, except web-facing primitives.

## Dynamic build values

A build argument, a build secret name and a runner command may name a value with the
`${{ namespace.key }}` syntax (`source/variables.ts`):

- `deployment.*` — build id, release id, commit and short commit, branch, tag, ref/refType,
  version, environment, trigger, actor, timestamp, attempt
- `provider.*` — provider kind, owner, repo, URL, host, account, resolved ref/SHA, root folder
- `service.*` / `runner.*` — service and component names, group, domain, first port, runner kind,
  engine, command, replicas, copy index
- `env.NAME` and `secrets.NAME` — the service's own open-ended families

The value is resolved before the build or run, never by a shell; an unknown variable is a
validation error. The create form previews a resolved value with explicit sample values (the real
build id and commit do not exist yet) and marks it as an example. Build secrets are a separate
list: they are exposed to the build by name, never passed as build arguments.

## Release rules, windows and the compose review gate

`source/rules.ts` is the release policy. Modes: manual, push, tag, image, rules, webhook, schedule.
In rules mode the first enabled matching rule decides deploy / preview / skip; **no match uses the
policy fallback (skip by default)**, not an implicit deploy. A rule can match an event
(push, pull request, tag, release, image, webhook, schedule, manual), a branch or tag glob, a PR
base branch, labels and drafts, changed paths with include/exclude/requireAll, and can name the
webhook it listens for. It chooses the action, environment, strategy, cache bypass, approval and
script. Preview is only valid for a pull request with an environment; blue-green and canary are
refused on a stateful component; environments are validated against the ones the service is placed
in. Policies also declare concurrency, approval count, deploy scripts, schedule catch-up and
release windows (recurring freezes that block or queue a release).

A service imported from a compose file records its **compose source** (`topology/compose-source.ts`):
provider, repository, branch, path, a normalised snapshot and a structural fingerprint. A later
check reads the file again and computes a diff (services, images, build context, ports, environment
values as hashes, volumes, networks, path). While a difference is pending, the service page and the
release sheet block the release until a reviewer records the review; accepting moves the baseline
and the reviewer updates the components deliberately.

## Creation readiness and the generated address

The Add-service sheet asks the group what the new service still needs (`domains/tree/readiness.ts`).
A public port used to require a domain before the service could be created at all, which made a
first service impossible on a platform whose public lane already serves a wildcard. The public lane's
hostname (`*.apps.example.com` → `apps.example.com`) is now handed to the readiness context
(`useSchemaContext` → `platformHost`): a service without its own domain is created with a generated
address under that host, and the missing domain is reported as an advisory. Adding a domain later
replaces the generated name; it does not change the service's identity.

## Promotion

`releases.promote` (`POST /releases/run/{id}/promote`) replays the sealed artifact of a successful
release into another environment of the same service. The runtime creates the new deployment row
with the source's image and digest and queues a `rollback` job whose context names the source
deployment, so nothing is rebuilt and the target runs exactly the artifact the source validated. A
production target with `requireApprovalForProduction` creates the row `awaiting_approval` and holds
the job until someone approves, like a triggered production release. The dashboard's "Promote to…"
calls it and opens the new release.

## What the platform API holds today

The project API stores one source per service: a git repository or an image. The dashboard writes
everything richer to the project topology (`ComponentDecl.source`, `.build`, `.runner`, `.config`,
`ServiceTopology.componentLinks`, `labels` for tier and owner), saved per top-level group in the
browser (`topology/persist.ts`) so it survives a reload but is not shared between people. GitHub, GitLab, Bitbucket and git-URL map to a git repository,
every registry maps to an image. An archive, a template or "another service" creates a
placeholder row (`<name>:pending`) and the topology keeps the truth. The form says so.

## What the backend has to build

0. The tree: `group`, `service.group_id`, settings with a resolver and provenance, environment
   declarations, instances, blueprints, boundaries, ancestor exposure (entities and workers in
   `infrastructure-graph.md`, section 11).
1. A `source` object per component on the service entity, replacing `source: git | image`; the
   same for `build`. Migrate existing rows to GitHub/GitLab/registry providers by host.
2. Providers: Bitbucket, Gitea/Forgejo and generic git credentials (deploy keys); ECR, Artifact
   Registry and Azure CR authentication (short-lived tokens, refreshed); archive storage and
   verification; template resolution; "another service's image" as a release dependency.
3. Triggers: tag patterns, registry digest watching (poll plus webhook), upstream release.
4. Builder detection (the "Detect" choice) with the decision recorded on the build; Nixpacks and
   buildpacks workers; dedicated builder pools.
5. Releases per component with an order for a composite service (job before web, data before
   everything), and one rollback for the whole service.
6. Component-level placement, ports and links in the scheduler, not only in the topology store.
7. Runner execution modes and engine (docker, swarm) per component, and the tier and owner labels.

## Review of the old way of doing things

- One form asked every question for every primitive; a cron and a database got the same fields.
- A service could only be one primitive, so a stack was several unrelated services.
- "Source" meant repository or image; providers, accounts and refs did not exist, and the builder
  lived in a different page from the thing it builds.
- Ports were all public or all private; there was no way to say what a stack shows outside.

Done in the dashboard since the first version: the Build tab shows the chain per component and can
change the source; the service overview lists every component and its runner; the release sheet
shows the ordered plan for a stack; the compose importer records a source per component; Railpack is
a builder; a runner declares its engine.

Still open: the previews screens still read the first component only; the Runtime tab keeps its own
copies, limits and restart settings instead of reading the component's runner; nested groups and
everything under "Where a service sits" are not built.
