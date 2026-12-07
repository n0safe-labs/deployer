# Agent brief — building a dashboard concept on bff

Read this whole file first. It is the contract between the people (and agents) building the
new dashboard in parallel. Then read `apps/dashboard/DESIGN.md` (the design language) and
`docs/architecture/bff-migration.md` (why bff exists and what it must not become).

## The product, in one paragraph

Deployer is a self-hosted deployment platform. The old operator app (`apps/dashboard`) is being
replaced by `apps/dashboard`, which talks ONLY to `apps/api/tier/bff`, a thin edge that owns
browser sessions and **screen-shaped** procedures composed from the microservices
(`svc-identity`, `svc-project`, `svc-runtime`, `svc-fleet`, `svc-health`). The old app is **not in
production**: break anything for the better. It is your **feature specification** (what must a
screen be able to do?), never a template (do not copy its structure or look).

## One concept = one vertical slice

You own ONE concept (a section of the dashboard) end to end:

```
packages/contracts/bff/modules/<concept>.ts          the API the screens call (procedures + schemas)
apps/api/tier/bff/src/modules/<concept>/**           the BFF: module, controllers, services
apps/dashboard/src/app/(app)/<concept>/**               the pages (App Router)
apps/dashboard/src/domains/<concept>/**                 the data hooks the pages use
```

### Files you may create or edit
Only the four paths above (+ new files under them). Create as many files as the concept needs.

### Files you MUST NOT edit (the integrator owns them — ask for changes in your final report)
`packages/contracts/bff/index.ts`, `…/modules/<other concepts>.ts`, `…/modules/board.ts`,
`…/modules/attention.ts`; `apps/api/tier/bff/src/bff.module.ts`, `…/main.ts`,
`…/clients/**`, `…/modules/shared/**`, `…/modules/attention/**`, `…/modules/board/**`,
`…/modules/<other concepts>/**`; `apps/dashboard/src/lib/**`, `…/components/shell/**`,
`…/components/ui/**`, `…/app/layout.tsx`, `…/app/(app)/layout.tsx`, `…/app/(app)/page.tsx`,
every `package.json`, every config file, `packages/ui/**` (owned by the design-system work),
`apps/dashboard/**`, `apps/api/tier/bff/**` (read them, never change them).

**No new dependencies.** Use only what the dashboard and bff already declare (see their
`package.json`). If you truly need one, say so in your report; do not add it.

## What you cannot do, and what to do about it

There is **no `bun`, `node`, `docker` or browser in your sandbox.** You cannot run, type-check or
test. So:

1. Write small, boring, well-trodden code. Copy an existing, compiling pattern from this repo
   before inventing one — the Board is the reference (below).
2. **Verify against source, not memory.** Before you call a service procedure, open its contract
   under `packages/contracts/<service>/…` and copy its exact procedure path and input shape.
   Before you import anything, confirm the file or export exists (`ls`, `grep`).
3. When done, **re-read every file you wrote** top to bottom as the compiler would: imports,
   types, missing `await`/`yield*`, unused variables, wrong relative paths.
4. Keep logic that can be tested **pure** (mappers, classifiers) and give it a `*.spec.ts` using
   `vitest` like the existing specs. You cannot run them; the integrator will.
5. In your final report, list every assumption you could not confirm. Honest "unverified" beats
   confident "done".

## The reference implementation: the Board

Read these before writing anything; mirror their shape.

| Layer | File |
|---|---|
| Contract | `packages/contracts/bff/modules/board.ts` |
| BFF service | `apps/api/tier/bff/src/modules/board/services/board.service.ts` |
| BFF controller | `…/board/controllers/board.controller.ts` |
| BFF module | `…/board/board.module.ts` |
| Source reads | `…/modules/shared/services/screen-read.service.ts`, `…/modules/attention/**` |
| Hook | `apps/dashboard/src/domains/board/hooks.ts` |
| Page | `apps/dashboard/src/app/(app)/page.tsx` |

### Contract rules (`packages/contracts/bff`)

- Build with the repo's builders (`standard.zod(schema, 'name')` from `@deployer/orpc-utils`, then
  `.list()` / `.read()` / `.create()` … `.path('/<concept>/…')` `.input(...)` `.output(...)`
  `.errors((e) => [...standardDomainErrorContracts(e)])` `.build()`). **Never** `oc.route(...)`
  directly (a lint rule forbids it). Look at `bff/modules/attention/index.ts` (queries and POST
  mutations) and at the service contracts for update/delete shapes.
- **Every path starts with your concept** (`/projects/...`, `/releases/...`). The router has no
  prefix, so two concepts sharing a path would silently collide.
- **Every exported symbol must be unique across the whole package** (`index.ts` does
  `export *`). Prefix with your concept: `projectListSchema`, `releaseDetailSchema`. Types too.
  Reuse, do not redefine, what `board.ts` / `attention.ts` already export (`Release`,
  `releaseStatusSchema`, `AttentionItem` …).
- End the file with a router: `export const <concept>Contract = oc.router({ … })` — the slot file
  already exports an empty one; replace it.
- Outputs are **what the screen renders**, not a service's entity. Join, flatten, name things in the
  operator's words, and include everything the screen needs so it never makes a second call to fill a
  row. Dates are ISO strings.
- Any block that comes from a source that can fail carries its own failure: return `notChecked`
  (an enum array naming the unread sources) and leave that block empty. **A list that could not be
  read and an empty list are different facts. Never default to `0` or `[]` to hide a failure.**

### BFF rules (`apps/api/tier/bff/src/modules/<concept>`)

- Follow `board/`: a `Context.Service` per reader with `static readonly live`, a thin controller,
  and a module built with `createModuleContext({ controllers, providers }, …extra)`.
- Compose services through the typed clients:
  - `IdentityReadsPort`, `ProjectReadsPort`, `RuntimeReadsPort` (`clients/service-clients.ports.ts`):
    `yield* ProjectReadsPort` then `projects.effect.<namespace>.<procedure>({ query | params | body })`.
  - For fleet and health, or when a port is missing: declare your own tag
    `Context.Service<T, Pick<ServiceClientRegistry, 'effectFor'>>`, bind it in your module with
    `{ provide: Tag, useExisting: ServiceClientRegistry }`, and call
    `clients.effectFor('fleet', someNamespaceContract).procedure(...)` exactly like
    `modules/attention/services/attention.service.ts`.
  - Bind one **namespace** contract per call, not a service's combined contract (the combined one
    is ambiguous: see the comment in `clients/project/project.client.ts`).
- Wrap every source in `optional(sections, name, effect)` (from `modules/shared/services/screen-read.service.ts`)
  so one dead service degrades the screen instead of failing it, and map failures into `notChecked`.
- **Every procedure declares access** (the gate is `enforce`; an undeclared one answers 500):
  - composed reads and mutations where the owning service enforces what this caller may do:
    `.use(requireAuth()).use(accessDelegated('<which service decides, and that credentials are forwarded>'))`;
  - something that is strictly the caller's own record (their sessions, their notifications):
    `.use(requireAuth()).use(accessSelf(REASON, ({ context }) => context.auth.user.id))`;
  - never `accessDeferred` (it demands a `Resource.require` you will not write).
- The caller's id is `context.auth.requireAuth().user.id` — never taken from the input.
- `@Implement(bffContract.<concept>.<procedure>)` on a method named for the procedure; the
  decorator names the procedure and nothing else (the URL is written once, in the contract).
- Mutations: the service that owns the data validates and enforces. The BFF forwards, reshapes the
  answer, and returns what the screen needs to update itself. Do not re-implement business rules.
- Register each controller and provider in YOUR `<concept>.module.ts` (the slot file exists with
  empty arrays). Declare the readers you consume in your own module, the way `BoardModule` does.

### Dashboard rules (`apps/dashboard`)

- Pages are App Router files under `app/(app)/<concept>/`. Client components say `'use client'`.
- Data goes through `domains/<concept>/hooks.ts`: `useQuery({ ...orpc.<concept>.<proc>.queryOptions({ input }) })`
  and `useMutation({ ...orpc.<concept>.<proc>.mutationOptions(), onSuccess: invalidate })`. Look at
  `apps/dashboard/src/domains/*/hooks.ts` for how mutations and invalidations were done before.
- Use ONLY the design-system primitives from `@deployer/ui/dashboard` (see
  `packages/ui/src/dashboard/README.md` for the list) and Tailwind classes from the tokens in
  `app/globals.css`. Do not hand-roll a table, dialog, form field or toast: if a primitive is
  missing or wrong, say so in your report.
- Every page has: one `h1` (via the page header primitive), a **loading** state shaped like the real
  content, an **empty** state that says what would be here and the next action, a **read-error**
  state with a retry that says what could not be read, and a **not checked** state for partial
  failures. Refetches keep the rows on screen.
- Lists keep filters, sort and page in the URL (`useSearchParams`), so a link reproduces the view.
- Destructive actions name their object and consequence and are confirmed (the dialog primitive);
  the cancel button says "Cancel". Buttons say what they do ("Roll back to v2.13.2"), and the toast
  after says the same verb ("Rolled back").
- A control the person is not allowed to use is hidden or disabled **with a reason**, never shown and
  then refused. The server is still the authority; the UI just does not lie.
- Keyboard first, visible focus, `aria-label` on icon-only buttons, status by word AND shape (never
  colour alone), works at 375px (tables scroll inside their own region, never the page), respects
  `prefers-reduced-motion`.
- Sub-navigation inside your section (tabs between its pages) is yours; use the route-tabs primitive.

## Writing (copy is design)

Sentence case everywhere. No ALL-CAPS labels, no tracked eyebrows, no "WORD — fragment" labels, no
decorative middle-dot meta strings, no arrow glyphs appended to links. Write from the operator's
point of view, in plain words ("Add a domain", not "Create domain entity"). Active voice. Errors say
what broke and what to try and never apologise. Empty states are invitations to act. One verb per
action, the same in the button, the dialog and the toast.

## Behaviour parity: how to use the old app

For your concept, read `apps/dashboard/src/app/dashboard/<…>` and the matching `apps/dashboard/src/domains/<…>`
to learn **what a person can do there** (every list, filter, action, form field, edge case, and the
service procedures behind them). Your screens must be able to do all of it — better organised, with
fewer pages, and with the true-state rules above. If the old app had a duplicated or confusing way
of doing something, pick the clearer one and drop the other.

## Done means

- The slot files are filled; nothing outside your four paths changed.
- Every procedure you declared has an `@Implement` in a controller registered in your module (a
  spec in `src/orpc/http-surface.spec.ts` fails if not), and declares access.
- Every route has all four states, keyboard and 375px behaviour.
- You re-read your own code as a compiler would.

## Final report (your last message — keep it factual and short)

1. Files created, grouped by the four paths.
2. The procedures (method + path) and the screens (route) you added.
3. What you could not verify, and every assumption about a service contract.
4. What the integrator must do: contract/module wiring (there should be none), a missing primitive,
   a needed dependency, a decision you want a human to make.

---

## The concept map (who owns what)

Eight concepts, each a vertical slice. "Old app" paths are under `apps/dashboard/src/app/dashboard/` and
`apps/dashboard/src/domains/` (the behaviour spec). "Contracts" are under `packages/contracts/`.

| Concept | Dashboard routes it owns | Old app (spec) | Service contracts it composes |
|---|---|---|---|
| **projects** | `/projects`, `/projects/[projectId]`, `/projects/[projectId]/services/[serviceId]/**` (service releases tab links to Releases), project create/edit, service create/edit, domains, environment variables & config, project members | `projects/`, `services/`, `domains/{project,service,domain}` | `project/` (project, service, domain, manifest, config-repo), `runtime/` (databases, service-scoped deployments), `identity/` (collaborators if exposed) |
| **releases** | `/releases`, `/releases/[releaseId]` (+ logs stream), approvals of production releases, retry / cancel / roll back, previews, release insights (the old Analytics) | `deployments/`, `analytics/`, `domains/{deployment,approvals,analytics}` | `runtime/deployment`, `identity/{approval,analytics}`, `fleet/previews` |
| **fleet** | `/fleet`, `/fleet/nodes/[nodeId]`, node admissions, join tokens, mesh membership, the Docker engine: containers, images, volumes/storage, engine logs & activity | `nodes/`, `docker/`, `domains/{fleet,cluster,node,mesh,docker}` | `fleet/{cluster,nodes,mesh}`, `runtime/docker`, `health/` |
| **network** | `/network`, public ingress lanes (edge providers, tunnels), DNS providers / zones / records, reachability checks | `network/`, `domains/{reachability,dns-providers,provider-schema}` | `fleet/{reachability,providers,provider-schema}`, `project/domain` (domain attachment status) |
| **access** | `/access`, `/access/users`, roles & permissions, invitations, API keys, the audit log | `settings/access`, `operations/audit`, `domains/{user,admin,role,roles,invitation,audit}` | `identity/{user,role,invitation,api-key,audit,step-up}` |
| **settings** | `/settings`, `/settings/account` (profile, passkeys, sessions, export & delete), `/settings/node` (this node: managed web, mesh agent, platform), `/settings/secrets` — **everything under `/settings/**` EXCEPT `/settings/integrations/**`** | `settings/{account,node}`, `domains/{account,secrets,managed-web}` | `identity/{user,step-up}`, `fleet/{platform,secret}` |
| **integrations** | `/settings/integrations/**`: Git providers (GitHub apps, GitLab), notification channels & push, webhooks, the delivery log | `settings/` integrations, `operations/delivery`, `domains/{github-apps,gitlab,notifications,push,webhooks}` | `identity/push`, `fleet/providers`, `project/config-repo` |
| **inbox** | `/inbox` (the operations inbox: open / snoozed / dismissed, mark seen, snooze, dismiss), `/inbox/incidents`, `/inbox/incidents/[incidentId]` (ack, note, close, verify recovery), approval decisions | `operations/`, `operations/incidents`, `domains/{attention,approvals}` | the inbox derivation in `bff/src/modules/attention/**` (read-only for you: import it, do not edit it), `identity/approval`, plus an incident read model (port `apps/api/tier/bff/src/modules/incident/**` and its contract `packages/contracts/bff/modules/incident`) |

Notes
- `board` already exists (the home screen). It links into your section; keep the routes above stable so
  those links keep working: `/releases?run=<id>`, `/fleet`, `/network`, `/projects`, `/settings`.
- The header (owned by the design-system work) links to `/inbox`.
- Where two concepts touch (a service's releases tab, a node's containers), the **owning** concept
  serves the data and the other links to it; do not duplicate a procedure.
- The `[section]` placeholder page (`app/(app)/[section]/page.tsx`) is shown for any route that has no
  real page yet; real pages in your folder take precedence automatically.
