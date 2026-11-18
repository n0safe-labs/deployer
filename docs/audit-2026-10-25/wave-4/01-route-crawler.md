# 01 — Route crawler: every declared route vs every link target

Reads wave-3 `REWORK.md` §2.2 / §4 and `DELETE.md` §1 as settled. This slice does
not re-propose the page map; it counts what the map resolves to in this tree.

## 1. Scope & method

| Thing | Count | Evidence |
|---|---|---|
| Addressable page routes | **64** (63 `page.tsx` + 1 `page.ts`); 51 under `/dashboard` | `find`; `(internal)/…/healthCheck/page.ts` |
| `route.ts` handlers | 3 (health, ping, `.well-known/agent-configuration`) | `find -name route.ts` |
| `route.info.ts` | **68** = 64 pages + 2 API + 2 layout-only (`auth`, `dashboard/admin`) | per-dir cross-check |
| Generated builders | **66** = 64 `makeRoute` + 2 `makeGetRoute` | `routes/index.ts:78-615` |
| Rail rows / links | **23 rows, 8 sub-rows = 31 links** | `components/dashboard/navigation.ts:133-398` |
| Legacy redirect rules | **29** = 16 exact + 13 patterns | `WithLegacyRedirects.ts:12-75` |
| Routes declaring search params | 12 | 12 × `search: z.object` |

Enumerated the tree exhaustively, then followed every producer of a link. Every page
has a `route.info.ts` (0 of 64 missing). Palette ≡ rail (`command-palette.tsx:61`).
`From` below: `R` rail, `L` in-page link, `D` redirect only, `N` nothing.

## 2. Current state

### 2.1 The tree by gate

| Group | Pages | Session gate | Role gate |
|---|---|---|---|
| `/dashboard/**` | 51 | `WithAuth` (`WithAuth.ts:172-190`) | nav hides admin rows; no server gate |
| `/dashboard/admin/**` | 12 | `WithAuth` | `RequirePlatformRole` (`admin/layout.tsx:43`) — **unreachable**, D1 |
| `/auth/*` | 5 | public | — (3 are cut targets) |
| `/device`, `/manage/web-app` (2, `WithAuth`) · `/invite`, `/setup`, `/dev/components`, `(internal)` ×2, `/` (6, public) | 8 | mixed | `/` redirects (`page.tsx:12`) |

### 2.2 Redirect map — one hop, except where it is not

| Source | Target | Problem |
|---|---|---|
| `/dashboard/admin/**` | `/dashboard/settings` | 12 live pages shadowed (D1) |
| `…/configuration/preview` | `…/configuration` | then `redirect()` → `…/general`: **2 hops** (`:64-67` + `configuration/page.tsx:19-23`) |
| `/dashboard/cluster`, `/network/mesh`, `/nodes/capacity` | `/nodes?tab=membership` or `/nodes` | tab not implemented (`nodes/route.info.ts:10`) or dropped (`:17`) |
| `/projects/[id]/{dependencies,domains}` | `/services?view=graph`, `/settings` | both query keys undeclared and unread (`:36-47`) |

### 2.3 Orphans and dead ends

Nine routes have no clickable inbound link: `/dashboard/webhooks` (0 refs outside its
dir) · `/dashboard/operations/delivery` (only `notification-inbox.tsx:53`, 0 importers)
· `/dev/components` · `/auth/error` (signin keeps `authError` in state,
`signin/page.tsx:109`) · `/auth/verify` (no producer, no mail transport) ·
`/auth/reset-password` (only as a `redirectTo` value, `forgot-password/page.tsx:41`) ·
`/manage/web-app` · both GitHub callbacks (also 308'd) · the 12 `/admin/**` pages.

Thirteen also have no outbound control (`Link|href|router.push` count `0` per route dir,
tests excluded): `docker/{activity,containers,images,storage}`, `operations/delivery`,
`settings/{node,roles,secrets,users}`, `webhooks`, `dev/components`, `device`, `invite`.
Six sit under a persistent strip (Docker, Settings); true dead ends are `/webhooks`,
`/delivery`, `/dev/components`, `/device` (approval ends in an `Alert`,
`device-view.tsx:207-211`) and `/docker/containers|images`, whose rows open a **modal**
so the object has no address (`containers-view.tsx:279`, `images-view.tsx:357`).

### 2.4 Search-param contract vs runtime

| Route | Declared | Read | Verdict |
|---|---|---|---|
| `/nodes` | `tab: fleet\|membership\|capacity` | nothing (`nodes-view.tsx`; strip has 1 item) | 3 values dead |
| `/projects/[id]/settings` | `section: general\|domains\|danger` | `searchParams: Record<string, never>` (`:38-41`) | 3 values dead |
| `…/[s]/logs` | `replicas, deploymentId, replicaId, source` | nothing (`logs/page.tsx:38-41`) | 4 params dead |
| `/deployments` | `project, service, deploymentId, status, environment` | only `deploymentId` (`:114,190`); filters are localStorage (`:119-127`) | 4 params dead |
| `/operations` | `type: z.string()` | other schema: `state` + `type` enum (`_models/inbox-view.ts:17-20`) | `state` undeclared, `type` loosened |

`/docker/images`, `/docker/storage`, `/auth/signin`, `/setup`, `/environments/compare`
and `(internal)/error/{env,healthCheck}` read what they declare. **37 references from
outside the target page's own directory** point at routes this wave deletes — 34 the
`/admin/**` cluster, the rest the project/settings strips and the auth chain.

## 3. Target specification — the 58 routes, and which ship today

`✓` page at that URL today · `◐` page exists, target anatomy/params missing · `✗` no
page. `Exits` = what you can click to leave. Tabs the map calls routes are rows.

| # | Route | From | Auth | Perm | Data | Exits | Ships |
|---|---|---|---|---|---|---|---|
| 1 | `/` | N | public→signin | — | ✗ | redirect only | ◐ |
| 2 | `/operations` | R | session | — | ✓ | rail, row links | ✓ |
| 3 | `/operations/incidents/[id]` | N | session | — | — | — | ✗ |
| 4 | `/operations/audit` | R | session | `audit:read` | ✓ | rail, actor→node | ✓ |
| 5 | `/operations/delivery` | N | session | `push:stats` | ✓ | **none** | ◐ |
| 6 | `/nodes` (fleet) | R | session | — | ✓ | rail, row→node | ✓ |
| 7 | `/nodes?tab=membership` | D | session | — | ✗ | — | ✗ |
| 8 | `/nodes?tab=capacity` | D | session | — | ✗ | — | ✗ |
| 9 | `/nodes/[nodeId]` | L | session | — | ✓ | back→Nodes, runs | ✓ |
| 10 | `/network` | R | session | — | ✓ | rail, DNS link | ✓ |
| 11 | `/network/dns` | R | session | — | ✓ | rail, provider link | ✓ |
| 12 | `/projects` | R | session | — | ✓ | rail, row→project | ✓ |
| 13 | `/projects/[id]` | L | session | — | ✓ | tab strip, runs | ✓ |
| 14 | `/projects/[id]/environments` | L | session | — | ✓ | strip, row→env | ✓ |
| 15 | `/environments/[envId]` | L | session | — | ✓ | **top-level absent** | ✗ |
| 16 | `/projects/[id]/settings` | L | session | — | ✓ | tab strip | ◐ |
| 17 | `/services` | R | session | — | ✓ | rail, row→service | ✓ |
| 18 | `…/[s]` | L | session | — | ✓ | tab strip, runs | ✓ |
| 19 | `…/[s]/logs` | L | session | — | ✓ | tab strip only | ◐ |
| 20 | `…/configuration/runtime` | L | session | `service:update` | ✓ | config sub-nav | ✗ |
| 21 | `…/configuration/build` | L | session | `service:update` | ✓ | config sub-nav | ✗ |
| 22 | `…/configuration/variables` | L | session | `service:update` | ✓ | config sub-nav | ✗ |
| 23 | `…/configuration/network` | L | session | `service:update` | ✓ | config sub-nav | ✓ |
| 24 | `/deployments` | R | session | — | ✓ | rail, row→run | ◐ |
| 25 | `/deployments/[deploymentId]` | L | session | — | — | — | ✗ |
| 26 | `/analytics` | R | session | — | ✓ | rail, marker→run | ✓ |
| 27 | `/docker` | R | session | — | ✓ | rail, section tabs | ✓ |
| 28 | `/docker/containers` | R | session | `container:exec` | ✓ | modal only, tabs | ✓ |
| 29 | `/docker/containers/[id]` | N | session | `container:exec` | — | — | ✗ |
| 30 | `/docker/images` | R | session | — | ✓ | modal only, tabs | ✓ |
| 31 | `/docker/images/[imageId]` | N | session | — | — | — | ✗ |
| 32 | `/docker/storage` | R | session | — | ✓ | kind toggle, tabs | ✓ |
| 33 | `/docker/logs` | R | session | — | ✓ | tabs only | ◐ |
| 34 | `/docker/activity` | R | session | — | ✓ | detail sheet, tabs | ◐ |
| 35 | `/settings` | R | session | per-area | ✓ | area rows | ✓ |
| 36 | `/settings/account` | R | session | — | ✓ | settings strip | ✓ |
| 37 | `/settings/account/security` | N | session | — | — | — | ✗ |
| 38 | `/settings/account/sessions` | N | session | — | — | — | ✗ |
| 39 | `/settings/access` | R | session | `settings:manage` | ✗ | — | ✗ |
| 40 | `/settings/access/[userId]` | N | session | `settings:manage` | — | — | ✗ |
| 41 | `/settings/access/roles` | R | session | `role:read` | ✓ | settings strip | ◐ |
| 42 | `/settings/access/roles/[roleId]` | N | session | `role:read` | — | — | ✗ |
| 43 | `/settings/access/roles/new` | N | session | `role:create` | — | — | ✗ |
| 44 | `/settings/node` | R | session | `settings:manage` | ✓ | **none** | ✓ |
| 45 | `/settings/secrets` | R | session | `platform.secret:read` | ✓ | **none** | ✓ |
| 46 | `/settings/integrations` | R | session | — | ✗ | — | ✗ |
| 47 | `/auth/signin` | D | public | — | ✓ | forgot-password | ✓ |
| 48 | `/auth/challenge` | N | public | — | — | — | ✗ |
| 49 | `/auth/reset` | L | public | — | ✓ | back→signin | ✗ |
| 50 | `/auth/verify` | N | public | — | ✓ | back→signin | ✓ |
| 51 | `/invite` | L | public | — | ✓ | → `/dashboard` on accept | ✓ |
| 52 | `/device` | N | session | — | ✓ | **none after approve** | ✓ |
| 53 | `/manage/web-app` | N | session | — | ✓ | sign-in link | ✓ |
| 54 | `/setup` (web) | D | public | — | ✓ | — | ✓ |
| 55 | `setup.<host>` | D | public | — | ✓ | apps/setup views | ✓ |
| 56 | `/new` | N | session | — | — | — | ✗ |
| 57 | `not-found` | — | public | — | — | signin, `/` | ✓ |
| 58 | `/operations?admission=` | L | session | — | ✓ | sheet close | ✗ |

**27 ship, 8 ship with the contract missing (◐), 23 do not exist.** The 22 page files
behind the 11 deleted paths all still exist and are still linked: project `services`,
project `team`, environments `compare`, `settings/users`, `settings/roles`, 12 ×
`admin/**`, `webhooks`, `auth/error`, `auth/forgot-password`, `auth/reset-password`,
`setup`.

## 4. Defect ledger

1. **The Integrations rail group is a 308 into Settings.** `WithLegacyRedirects.ts:25,73-74`
   redirects every `/dashboard/admin/**` URL while `navigation.ts:339-380` links it:
   12 pages, 34 external refs, **0 reachable**. Provider setup cannot be opened.
2. **The middleware admin gate targets a path with no page.** `WithAuth.ts:40` matches
   `^/settings/users`; the page is `/dashboard/settings/users` (`:172-190`). A typed URL
   reaches it, then every control inside fails.
3. **`?tab=membership` is advertised three times, implemented zero times** —
   `nodes/route.info.ts:10`, two redirects (`:13,15`), no reader (`nodes-view.tsx`), a
   one-item strip (`nodes-nav.tsx:9-19`). Cluster/Mesh bookmarks land on Fleet.
4. **Deployments filters are localStorage, not URL** (`deployments-view.tsx:119-127`);
   only `deploymentId` is read (`:190`). Eight call sites pass `project`/`service`
   (`project-section-nav.tsx:81`, `service-section-nav.tsx:87`,
   `service-overview-view.tsx:400,439`, `changed-feed.tsx:76-78`,
   `overview-view.tsx:223`, `environment-view.tsx:489`) and are dropped: "Deployments
   for this service" shows every service's runs.
5. **Three routes disagree with their own search contract**: `/operations` declares
   `type: z.string()` but parses `INBOX_QUERY_SCHEMA` (`_models/inbox-view.ts:17-20`,
   which also requires `state`); project settings declares `?section=` but types
   `Record<string, never>` (`settings/page.tsx:38-41`); service logs declares four params
   and reads none (`logs/page.tsx:38-41`).
6. **Two-hop redirect** `configuration/preview` → `configuration` → `general`
   (`:64-67`, `configuration/page.tsx:19`): two history entries, double navigation.
7. **The Settings hub links to itself** (`use-settings-areas.ts:128-135` gives
   `maintenance` the route `AuthDashboardSettings`): a dead click on a hub.
8. **Two complete routes are unlinked**: `/dashboard/webhooks` (real prefetch) and
   `/dashboard/operations/delivery` (only referrer `notification-inbox.tsx:53` has 0
   importers). Shipped work no user can reach.
9. **Denial is an `Alert`, not a page state** (`secrets-view.tsx:107-116`; same in
   `audit-view.tsx`, `delivery-view.tsx`) — `REWORK.md` §5's ban, verbatim.
10. **Breadcrumbs keep nine dead segments** (`breadcrumbs-model.ts:17-55`: `cluster,
    mesh, ingress, capacity, diagnostics, shell, volumes, networks, domains`), and the
    root is `'Dashboard'` while the rail says "Command center" (`:20-23`).
11. **Two stale exits**: `not-found.tsx:22-30` offers "Sign in" to a signed-in user and
    `Home` (`routes/index.ts:78`) → `/` → `/dashboard`; the invite URL is concatenated
    twice (`invite-user-dialog.tsx:122`, `pending-invitations-card.tsx:33`).

## 5. New features & actions

1. **Route-ledger CI test** — builder → `page.*`, not redirect-shadowed, has a producer. S.
2. **One schema per route's URL** — inbox + deployment filters into `route.info.ts`. S.
3. **Row-addressable Docker objects** — `[id]`/`[imageId]` routes replace the two row-modals. M.
4. **Settings href guard** — drop an area whose `route()` is the current path. XS.

## 6. Acceptance criteria + cross-slice notes

- Counts hold: 64 pages, 66 builders, 68 `route.info.ts`, 29 rules; no rule shadows another.
- 14 dead search params → 0; `/admin/**` routable or deleted, its 34 refs removed — never both.
- Zero references to deleted paths from `navigation.ts`, `use-settings-areas.ts`,
  `project-section-nav.tsx`, `environments-view.tsx`, `signin/page.tsx`.
- Every `Ships = ✓` row has one exit that is not the rail. Today 13 fail.
- Cross-slice: D4 is the route half of slice 22 (filters); D8 belongs to 02/03; D9 and D11
  are `DELETE.md` §6 items (close them in 08, not here); D10 is a naming job for slice 30.
  D1 blocks slice 14 and the provider flows in 06: nothing under `/admin` can be reviewed
  until the 308 or the pages go.
