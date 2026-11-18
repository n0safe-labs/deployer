# 15 — Network

Slice 15, wave 3. Scope: `apps/web/src/app/dashboard/network/**`, `_components/*`,
`domains/reachability/**`, the ingress contracts (`reachability/`, `entities/ingress/`),
and every surface reading `getIngress` (`nodes/[nodeId]`, project domains).

## Verdict

The lane model survived wave 2 intact and is still the best idea in the product. What
did not survive is the control surface: the reachability page is now **read-only**.
`useUpdateIngress`, `pausePublicLane`, `resumePublicLane` and `useTeardownPublicEdge`
exist (`apps/web/src/domains/reachability/hooks.ts:95-130`) and have **zero call sites**
in `apps/web/src`. The contract's state machine — `serve | pause | resume` plus a typed
`teardownPublicEdge`, no `null` (`reachability/contracts.ts:223-254`, `:412-444`) — is
unreachable from the UI, so after install a lane cannot be turned on, off or paused from
the console at all. N-01 is fixed in the API and unfixed in the product.

Two divergences make the page lie: `enabledLaneKeys` (`_components/network-copy.tsx:47-54`)
counts `public` as on when `lanes.public !== null`, so a **paused** lane renders with its
hostname while exposure says internet `no` — the entity already exports the correct
readers, `publicLaneServing` (`lanes.schema.ts:157`) and `enabledLanes` (`:168`). And
`ExposureCard` is boolean by construction (`_components/exposure-card.tsx:32-58`,
contract `reachability/contracts.ts:150-157`), so *paused*, *never configured* and *edge
down* all collapse to "No" — the card cannot answer "what does this cost me?".

Weight: 1,123 lines, 17 files, two routes; wave 1 measured 4,875. The cut worked, so the
rework is about giving the page hands.

## 1. Modern direction

**Idea: the lane register.** Reachability is a register, not a gallery. Three hairline
rows — one per lane, least-exposed first — with the action for each state living on the
row it changes. No cards for facts that fit on a line.

- **Colour.** Exactly the five `--status-*` tones (`components/dashboard/status.tsx:33-58`):
  a lane is `live` / `pending` / `neutral` / `danger`. No second status table, no raw
  palette (`join-paths-card.tsx:45` is the last offender and it is deleted). Exposure
  uses one dot per fact, not a Yes/No column.
- **Type & density.** Lane name 13px medium; state as `StatusDot` + word; hostnames,
  ports, status codes, latency and cert days in `--font-mono tabular-nums`; the cost is
  the only prose, 13px/1.5 muted, capped at two lines. 44px row closed, ~96px expanded,
  11px uppercase section labels, `border-t border-border/60` instead of card borders.
- **Motion.** 120ms crossfade on the state word and dot, no row reflow; a completed check
  writes `200 · 84 ms` into the row; the 15s `useIngress` poll never swaps in a skeleton.
- **Layout.** `xl:grid-cols-12`: register 8, exposure ledger 4, stacked below. The ledger
  is three lines — *off this machine · yes*, *internet · no (paused)*, *third-party
  account · Cloudflare* — with one preview sentence beneath it.
- **Mobile (≤ md, 375px).** Three stacked lane cards (name + state, one cost line, actions
  in a footer); records become one card per record set, served routes one card per service.
  Nothing scrolls horizontally; no action needs more than the lane card it sits in.

## 2. Page organisation

Two routes, because there are two jobs: *how does traffic arrive* and *where do names
point*. A tab is a route; DNS is not folded into `?tab=` while it still holds the writer.

```
/network            Reachability — lane register, exposure ledger, edge detail,
                    served routes, port map. Owns lane state. One line for mesh
                    and one for records, each linking to its owner.
/network/dns        Lane records (read-only, reconciler-owned) + provider accounts.
                    Tab: records (now) | providers (slice 16 → ?tab=providers).
```

| Current | Target | Action |
|---|---|---|
| `network/page.tsx` + `network-view.tsx` (201) | `/network` Reachability | rewrite as register; owns lane mutations |
| `network/dns/*` (`dns-view.tsx:22-82`) | `/network/dns` | keep; becomes a tab; provider accounts arrive here in slice 16 |
| `_components/exposure-card.tsx` (112) | — | **delete** → `ExposureLedger` + `ExposurePreview` inline |
| `_components/join-paths-card.tsx` (81) | join dialog (`nodes/_components/add-node-dialog.tsx`) | **move**, slice 14 owns it |
| mesh card (`network-view.tsx:134-175`) | `/nodes?tab=membership` | **delete**; keep `Mesh: 3 · 3/3 direct →` one-liner |
| DNS card (`network-view.tsx:176-195`) | `/network/dns` | **delete**; one-line status + link |
| `network-copy.tsx` (165) | keep | fix `enabledLaneKeys`; delete `KindBadge`, `Age`, `LinkPathLegend` (all unused) |
| `node-network-card.tsx` (96) | node overview | keep; add the node's door + port |
| `dns-records-table.tsx` (78) | `/network/dns` | keep; add "expected" cell for `manual` |
| `copy-button.tsx` (64) | shared UI | move to `packages/ui` (slice 04); 2 external imports |
| `network-nav.tsx` (24) | keep | two items; label the section, no third nav list |

**One owner per fact.** Lane state, edge, exposure, served routes → Reachability. Records
and provider credentials → `/network/dns`. Members, links, join paths → Nodes. Node doors
and conflicts → node detail. Custom domains → project settings (21).

## 3. Destructive actions

| # | Delete | Why | Replaced by |
|---|---|---|---|
| 1 | `ExposureCard` | boolean Yes/No cannot express paused/never/unknown; one card for three lines; "internet yes" already told in the lane row | `ExposureLedger` + one preview sentence |
| 2 | Mesh card on `/network` | stack-wide mesh summary duplicates the membership surface; wave 2 already deleted `/network/mesh` | one line → `/nodes?tab=membership` |
| 3 | DNS card on `/network` | its whole content is a count plus a link to `/network/dns` | one line in the page's status sentence |
| 4 | `JoinPathsCard` on `/network` | "how a stranger joins" is not a reachability fact; the add-node dialog already issues the token and prints `deployer join <origin>` | join dialog / membership tab (slice 14) |
| 5 | `enabledLaneKeys` re-implementation | wrong for paused; duplicates `enabledLanes`/`publicLaneServing` | import from `contracts-entities` |
| 6 | `KindBadge`, `Age`, `LinkPathLegend` | dead exports after the mesh route was cut | `StatusBadge`, `RelativeTime` |
| 7 | Both "Turn off"-era sentences in DNS/records copy | the pause path exists in the contract now; copy implying a soft off that deletes is gone from the UI but not from records help | state what pause keeps |
| 8 | `NetworkSkeleton`'s "vitals strip" shape (`ingress-query-state.tsx:13-25`) | the page no longer has a strip; skeleton must match the register | `PageFrame shape="table"` + 4 rows |

Not proposed for deletion: `WithIngress`, `node-network-card`, `dns-records-table`.

## 4. New features & actions

| # | Capability | Value | Surface | Data / API need | Effort | Depends |
|---|---|---|---|---|---|---|
| 1 | **Lane actions** — serve · pause · resume · change · teardown; private switch + domain + LAN-bind + entry port + console visibility | the page can finally do its job; pause is the reversible "not right now" | register row, `⋯` menu, confirm dialog for teardown only | none — hooks and contract exist, unused | M | none |
| 2 | **Exposure preview before apply** | "Resume: internet yes, inbound ports no" before committing; no surprise cost | expanded row / dialog body | `ingressExposure(hypotheticalLanes, descriptor)` — already exported (`lanes.schema.ts:207`) | S | #1 |
| 3 | **Tri-state lane check** — `reachable · unreachable · unknown`, with vantage and time | kills the false "unreachable" when there is nothing to probe; N-06 | row `[Check]`, result in the row, one `aria-live` region | phase A: existing `check` + `unknown` on null URL/throw. Phase B: `checkLane { lane }` resolves the URL server-side, returns `outcome`, `vantage`, `checkedAt` | M | contract (phase B) |
| 4 | **Connector health** | "is the edge actually attached" vs "is the tunnel configured" | expanded public row | promote `edgeStatus.facts` strings to `connector { state, connections, expected, checkedAt, lastError }`; provider already returns connections (`cloudflare-tunnel.service.ts:653-700`); `expected: null` when unknown | S | contract |
| 5 | **Certificate status** | the difference between "tunnel up" and "browser trusts it" | expanded row + records section | **fold into `checkLane`**: issuer, `notAfter`, host match from the same TLS socket. No `certificates` endpoint and no "Renew" button | S | #3 |
| 6 | **Per-service lanes** ("Served") | which services are public/private, which host is unverified and therefore not routed | section under the register; filter `?surface=&q=` | `reachabilityRoutes`: extend `SupervisedRoute` (`platform-routes-source.service.ts:79-97`, already joins projects/services/deployments) with `projectId`, `serviceId`, `verified`, then serialize the existing `LaneRoute` (`lane-traefik-config.ts:44-58`). Absent until real | L | contract read |
| 7 | **First-run chooser** | a fresh node gets a decision, not three "off" rows | register in `unconfigured` mode | none — writes `updateIngress`; disabled options state the missing prerequisite (mesh / registered edge) | S | #1 |
| 8 | **Port map** | a duplicate `:80` is visible before it breaks a door | bottom section, links to node detail | `mesh.doors` + `entryPort` already in `getIngress`; inbound edges need `descriptor.inboundPorts` or the row says "ports not reported" | S | contract (inbound) |

Skip: a topology graph (no reliable coordinates), lane health alerts, auto-remediation.

## 5. Implementation plan

**Phase 0 — stop lying (no API, one PR).** Delete the mesh card, DNS card and
`JoinPathsCard` from `network-view.tsx`; replace with two lines and links. Delete
`exposure-card.tsx`, `KindBadge`, `Age`, `LinkPathLegend`; point `enabledLaneKeys` at
`enabledLanes`; fix `WithIngress`'s skeleton shape. Files: `network-view.tsx`,
`_components/{exposure,join-paths,network-copy,ingress-query-state}.tsx`, `network.states.test.tsx`.
*Accept:* a paused lane renders `paused` + `internet: no`; `grep -rn "lanes.public !== null"
apps/web/src` returns nothing.

**Phase 1 — the register (no API).** `LaneRegister`/`LaneRow`/`LaneState`/`LaneActions`/
`EdgeDetail`/`ExposureLedger`/`ExposurePreview`/`LaneChooser`; wire `useUpdateIngress`,
`pausePublicLane`, `resumePublicLane`, `useTeardownPublicEdge`; labelled console-visibility
select; `?lane=` expansion. Branch on `edge.active.serving` (`contracts.ts:108-113`), never
presence. *Accept:* every lane state has a control that leaves it; no path sends
`public: null`; preview changes before the mutation fires.

**Phase 2 — evidence (API read).** `checkLane` + `outcome`/`vantage`/`checkedAt`/`tls`;
deprecate the client-supplied URL path for lanes only (SSRF note in `networking.md:109`);
`connector` typed on `edgeStatusSchema`; swap `[Check]` to it. *Accept:* a fresh install
with no public lane shows `not checked — no public lane`; a failed probe is `unknown`,
never `unreachable`.

**Phase 3 — served + ports.** `reachabilityRoutes` from the route source; `ServedRoutes`;
`PortMap` with conflicts; cert column from `checkLane`. *Accept:* no section renders
without its read; unknown `expected` prints a count, not `1/1`.

## 6. Acceptance criteria

1. `/dashboard/network` is the only surface rendering lane state, exposure and edge
   health; `/network/dns` renders records and links, never the other's summary card.
2. The UI cannot emit `public: null`; exactly one control is destructive, its dialog
   names the tunnel id and the DNS records it deletes, and `teardownPublicEdge` is the
   only call behind it.
3. A configured-but-paused lane renders `paused`, exposure `internet: no`, and offers
   **Resume** and **Tear down**; a never-configured stack renders the chooser, not three
   empty rows.
4. Local always on, no toggle; private has switch + domain + LAN-bind; entry port and
   console visibility are editable and labelled (`aria-describedby` carries the cost).
5. A failed or impossible check renders `unknown — not checked` with the reason; only a
   completed probe can render `unreachable`; a 200 renders code and latency.
6. Expanded public row shows provider, connector `connections` (`expected` only when
   known), cert issuer/expiry when available, and last check time; no guessed value.
7. 375px: lanes are cards, no horizontal scroll on records, served routes or ports; every
   switch and select has a programmatic label.
8. `PageFrame` fallback matches the register height (`shape="table"`), and the real
   header renders before data lands.

## Open questions

- On `pause`, do the lane's DNS records go away (proposed: yes, re-converged on resume) or
  stay pointing at a tunnel that no longer routes? Leaving them keeps external checkers green.
- `.internal` has no resolver in the product (`networking.md:63`), so "private lane on" is
  true only from nodes. Label it "on the mesh only", or ship a resolver with the lane.
- Which capability gates serve/teardown? No route guard is visible; the rail shows the
  page to anyone who can read `getIngress`.
- Cert truth: Traefik's ACME store or a TLS probe? Proposed: the probe — it answers what
  a browser sees.

## Cross-slice

- 13/14: mesh, links and join paths move to Nodes; this page keeps counts. The join dialog
  reuses `entryPoints`, including the chooser's "my devices" prerequisite.
- 16: `/network/dns` becomes the DNS tab home (`?tab=providers`); `/dashboard/admin/
  providers/**` deletes there, so the records section's link target changes once.
- 21/38: project domain verification adopts `outcome · vantage · checkedAt`, replacing the
  mount-time probe and red "Unreachable" (`ProjectDomainRow.tsx:51-88`).
- 04: `CopyButton`/`CopyableMono` and the lane-state mapping are shared primitives.
