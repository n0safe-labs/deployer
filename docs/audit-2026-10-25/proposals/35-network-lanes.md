# 35 — Network & lanes redesign

## Verdict

The lane model is the best idea in the console (`packages/contracts/entities/src/entities/ingress/lanes.schema.ts:1-28`) and the worst-served one by its UI: five routes, 4,875 lines, and no page that owns "how is this stack reached, and is that true right now".

The overview and Ingress & edge render the same four facts twice — lanes, exposure, edge, records — so neither is authoritative (N-04; `network-view.tsx:83-136,205` vs `ingress-view.tsx:54-75`). Of the five tabs, two are read-only duplicates (`dns/dns-view.tsx:22-46`, `domains/domains-view.tsx:460`) and one sends the operator to another read-only page to fix a domain (N-14). Meanwhile the one control that looks safe deletes the edge (N-01), and the one probe that could prove a lane works cannot say "I don't know" (N-06).

Target: **two pages, one mental model.** Reachability owns the lanes, the edge and the evidence that each lane works; Mesh owns members and how a node joins. `Network` stops being a five-tab section.

## Target design

**Job:** answer, in one screen, three questions per plane — *what is on, what does it cost, and is it working now* — with a control for every state and no claim the API cannot back.

```
┌ PageFrame ────────────────────────────────────────────────────────────────┐
│ Network · Reachability                         [Check all]  (admin only)  │
│ Three ways in: this machine, the mesh, the internet. 1 of 3 is on.        │
├───────────────────────────────────────────────────────────────────────────┤
│ LANES — the one owner of "how this stack is reached"                      │
│ Lane     State    Serves                     Cost                    Do    │
│ Local    on       *.deployer.localhost       nothing leaves         —     │
│                   loopback :80 · 3 doors                                 │
│ Private  off      —                          mesh members only      [On]  │
│ Public   paused   apps.example.com           provider account + DNS       │
│                   Cloudflare · tunnel 3/3 · cert 64d  [Check] [Resume]    │
│                                                          [Change] [Tear  │
│                                                                    down]  │
├───────────────────────────────────────────────────────────────────────────┤
│ EXPOSURE (derived server-side, never re-derived here)                     │
│ off-machine yes · internet no (paused) · inbound ports no · LAN bind no    │
│ third-party account yes — Cloudflare                                      │
│ Preview: "Resume the public lane: internet yes, inbound ports no."        │
├────────────────────────────────────┬──────────────────────────────────────┤
│ WHAT IS SERVED       [surface: all] │ PORT MAP                             │
│ 12 svc · 4 public · 2 unverified    │ node-a  :80    local + private door  │
│ svc     lanes        cert  domain   │ node-a  udp/51820  mesh              │
│ shop    pub+priv     64d   shop.*   │ edge    outbound tunnel (no bind)    │
│ admin   priv         —     admin.*  │ ⚠ node-b :80 conflict with node-a    │
│ [filter in URL: ?surface=public&q=] │ [how to fix] → node detail           │
├────────────────────────────────────┴──────────────────────────────────────┤
│ LANE RECORDS — read-only; the reconciler writes these, provider owns them  │
│ public  A  apps.example.com → 203.0.113.10   in sync   [Open DNS provider] │
├───────────────────────────────────────────────────────────────────────────┤
│ Mesh: 3 members · 3/3 direct · this node 10.42.0.1     [Members →]         │
└───────────────────────────────────────────────────────────────────────────┘
```

First run (fresh node, no mesh, local only) — a choice, not an empty table:

```
│ How should this stack be reached?                                         │
│ [x] Only this machine    on — nothing leaves the machine                  │
│ [ ] My devices (mesh)    needs a mesh · 0 members now   [Set up mesh →]   │
│ [ ] The internet         needs an edge provider         [Choose edge →]   │
│ [Check local lane]                                                        │
```

**Page inventory**

| Current | Target | Action |
|---|---|---|
| `network/page.tsx` + `network-view.tsx` (281) | `/dashboard/network` — Reachability | rewrite |
| `network/ingress/*` (`ingress-view.tsx:120`) | — | delete; 308 → `/dashboard/network` |
| `network/mesh/*` (`mesh-view.tsx:246`) | `/dashboard/network/mesh` — Mesh | keep, slim |
| `network/dns/*` (`dns-view.tsx:47`, `dns-records-table.tsx:76`) | section on Reachability | delete route |
| `network/domains/*` (1,813 lines) | `/dashboard/domains` (slice 36) | move |
| 4 × `layout.tsx` + `route.info.ts` | one layout, two routes | delete 3 |

**Component inventory**: reuse `LANE_COPY`/`EdgeHealthBadge`/`KindBadge`/`Mono`/`Age` (`network-copy.tsx:20-157`), `MeshMembersTable` (`:275`), `CopyButton`; extract `LaneMatrix`, `ExposureSummary`, `LaneCheck`, `PortMap`, `ServedRoutes`; rewrite `ExposureCard` (`exposure-card.tsx:24-50`); delete `ConsoleVisibilityCard` (`lane-cards.tsx:246-296`), `JoinPathsCard` render on the overview (`network-view.tsx:278`), `NodeNetworkConfig` from ingress (`ingress-view.tsx:68`), `DoorsTable` as a standalone card (`doors-table.tsx:70`). `network-nav.tsx:29-42` collapses to two rail entries.

**One owner per fact**

| Fact | Owner | Everyone else |
|---|---|---|
| lane state, wildcard, cost | Reachability lane matrix | one-line summary on Mesh |
| exposure answers | Reachability (API-derived) | not rendered elsewhere |
| edge provider, tunnel health, cert | Reachability public lane | provider page links to the lane |
| lane DNS records | Reachability record section | Cloudflare records tab is the writer |
| custom domains, their DNS/TLS | project domains (slice 36) | Reachability links only |
| members, links, join paths | Mesh | Reachability shows count + link |
| node address / bind conflicts | node detail (`node-network-card.tsx:28-99`) | port map links to it |

Mobile (≤ md): lane matrix → three stacked cards (state, one cost line, controls); served-routes table → one card per service; port map → definition list. No control needs more than the lane card. URL state: `?lane=public` expands a lane, `?surface=&q=` filters served routes; dialogs stay transient.

## "Public lane off" without destroying the edge (named contract change)

Current: `public: null` is documented as "turn off **and tear the previous edge down**" (`contracts.ts:219-231`, implemented `ingress-edge.service.ts:381`) while the UI sells it as the safe option (`public-edge-panel.tsx:212-219`). One click is irreversible (N-01).

Change, in order:

1. `publicLaneSchema` gains `enabled: z.boolean().default(true)`; `lanes.public = null` means **never configured**.
2. `updateIngressInputSchema.public` becomes `{ action: 'serve', provider, domain, acknowledgedInboundPorts, options } | { action: 'pause' } | { action: 'resume' }` — **`null` is removed**, so `updateIngress` can no longer delete anything.
3. `teardownPublicEdge` (`contracts.ts:414-422`) stays the only destructive call; `pause` keeps the provider's tunnel and connector, drops the Traefik router and the lane's DNS records, `resume` re-converges them.
4. `ingressExposure()` (`lanes.schema.ts:185-199`) and `enabledLanes()` (`:142-149`) read `enabled`, not presence. `publicEdgeViewSchema.active` gains `serving: boolean`.
5. Until this lands: one button ("Tear down"), routed through the dialog, and the sentence at `public-edge-panel.tsx:216-219` is deleted. No "Turn off" is rendered against the old contract.

## Destructive actions

| # | Delete | Why / evidence | Prerequisite |
|---|---|---|---|
| 1 | `/network/ingress` route | duplicates overview's lanes+exposure+edge (N-04); two ExposureCards (`network-view.tsx:205`, `ingress-view.tsx:74`) | new Reachability page |
| 2 | `network-view.tsx` dashboard-shape (StatStrip `:83-136`, JoinPaths `:278`) | top KPI strip is banned in `apps/web/AGENTS.md`; `StatStripItem` paints a solid tone behind the number (F1); join paths already on Mesh (`mesh-view.tsx:186`) | lane matrix |
| 3 | `/network/dns` route + `dns-records-table.tsx` as a page | read-only duplicate of facts the reconciler owns; N-14 sends operators here to do work that cannot be done (systemic #3) | records section on Reachability |
| 4 | `/network/domains` route and its 8 components | cross-project fan-out (N-12), stale project target (N-05), unmounted write gating (P03), one probe per row on mount (P17), 8-column table on mobile (R2) | slice 36 `/dashboard/domains` + per-project link |
| 5 | `ExposureCard` boolean "yes" rows (`:70-89`), raw `text-amber-600` (`:74`) | internet-reachable rendered as a green success (N-04); raw palette (N-15) | `ExposureSummary` |
| 6 | `ConsoleVisibilityCard` | stack-wide fact duplicated in the lanes summary; its `Select` has no label (slice 05 Access; `lane-cards.tsx:267-288`) | console row in lane matrix, labelled |
| 7 | `NodeNetworkConfig` on ingress (`ingress-view.tsx:68`) | node-level fact on a stack-level page; node detail already renders it | node detail |
| 8 | `JoinPathsCard` on overview (`network-view.tsx:278`) | identical card on Mesh (`mesh-view.tsx:186`) | Mesh |
| 9 | 5 nav items (`network-nav.tsx:29-42`, `navigation.ts:139-231`) | "Network > Network" and four network glyphs (N5); rail and section nav are two hand-written lists (N6) | two rail entries |
| 10 | `network.states.test.tsx` cases for DNS/domains/overview | tests for removed routes keep dead states alive (S-02) | new tests |

Do not delete `WithIngress` (`ingress-query-state.tsx:30-56`); it is the one honest loading/error boundary in the slice. Fix its error path to pass `details` (S-16).

## New features & actions

| # | Capability | Value | Surface | Data / API need | Effort | Depends on |
|---|---|---|---|---|---|---|
| 1 | **Reachability check, tri-state** — per lane and per domain: `reachable · unreachable · unknown`, with vantage ("probed from this node") | ends the false "Unreachable" when nothing could be probed (N-06) | lane matrix, `[Check]`; `aria-live` result | existing `check`/`checkDomain`; failed call ⇒ `unknown`, never `false`. Later `checkLane` adds `outcome` + `vantage` to `reachabilityCheckResultSchema` | M | none (phase 1), contract (phase 3) |
| 2 | **Exposure preview before apply** | "Resume: internet yes, inbound ports no" before the operator commits; no surprise cost | lane matrix + edge editor | client-side from `edgeProviderDescriptor` flags already in `edge.providers`; nothing new | S | lane state |
| 3 | **Per-service lanes** ("What is served") | which services are public/private, which domains are unverified and therefore not routed (`networking.md:76`) | Reachability section + service detail link | new `reachabilityRoutes` read: `{serviceId, project, host, visibility, lanes, verified, cert}`; until then the section is **absent**, not faked | L | contract |
| 4 | **Certificate status per lane** | expiry, issuer, SAN match, challenge; the difference between "tunnel up" and "browser trusts it" | lane row expand + records section | new `certificates` in `getIngress` (or `GET /reachability/certificates`); no "Renew" button unless ACME exposes one | M | API read |
| 5 | **Tunnel health block** | connector replicas, last error, last reconnect — answers "is the edge actually attached" | public lane row | promote `edgeStatus.facts` strings to typed `connector: { state, connected, expected, lastError, lastHandshakeAt }`; keep `facts` for provider-specific extras | S | contract |
| 6 | **Port map with conflicts** | what binds where, per node; a duplicate `:80` is visible before it breaks a door | Reachability + link to node | derived from `mesh.doors` + `entryPort`; inbound edges need `edgeProviderDescriptor.inboundPorts: number[]`, otherwise the row says "ports not reported" | S | contract for inbound |
| 7 | **First-run lane chooser** | turns an empty page into the three real choices, writing `updateIngress` | Reachability empty state | none | S | phase 1 |
| 8 | **Pause / Resume** | a reversible "stop serving" that keeps the tunnel (fixes N-01 structurally) | public lane row | contract change above | M | phase 2 |

## Implementation plan

**Phase 1 — one page, truth only (no API).**
Merge `/network` + `/network/ingress` into `network/page.tsx` + `network/reachability-view.tsx`; delete the overview StatStrip and the second ExposureCard; single "Tear down" with the dialog; delete the misleading sentence; move join paths to Mesh; add the first-run chooser. Files: `network/{page,layout}.tsx`, `_components/{lane-matrix,exposure-summary}.tsx`, `public-edge-panel.tsx`, `mesh-view.tsx`, `network-nav.tsx`. Acceptance: one `LANE_COPY` render site, one destructive control, no page claims exposure.

**Phase 2 — lane state machine (contract + API).** `lanes.schema.ts` (`enabled`, exposure, `enabledLanes`), `reachability/contracts.ts` (union, remove `null`), `ingress-edge.service.ts` (`pause`/`resume` keep provider), `public-edge-panel.tsx` (three actions). Acceptance: contract test — `pause` leaves the tunnel id and connector service intact, `teardown` removes both; `public: null` is a type error.

**Phase 3 — evidence.** `checkLane` + `outcome`/`vantage`; typed `connector`; `certificates`; `inboundPorts`; `PortMap`. Acceptance: every state in the matrix has a control that leaves it; "unknown" is reachable without an exception toast.

**Phase 4 — served routes + deletions.** `reachabilityRoutes`; ServedRoutes section; move Domains to slice 36; delete `/network/dns`, `/network/domains`, three layouts and their tests; 308 redirects in `next.config.ts`. Acceptance: `grep -r "network/dns\|network/domains"` returns only redirects.

## Acceptance criteria

1. `/dashboard/network` is the only surface that renders lane state, exposure, edge health and lane records; `/network/ingress` and `/network/dns` return 308 to it.
2. The UI cannot send `public: null`; exactly one control is destructive, its dialog names the tunnel and the DNS records, and the words "keep the edge for later" no longer exist (N-01).
3. A configured-but-not-serving public lane renders `paused` with `internet: no`, and has both **Resume** and **Tear down**; a fresh install renders the chooser, not an empty table.
4. A failed or impossible probe renders `unknown — not checked` with the reason, never `Unreachable`; a successful HTTP 200 renders the status code and latency (N-06).
5. Mobile 375px: lanes are cards, no horizontal scroll on served routes or ports; every switch/select has a programmatic label and its cost text via `aria-describedby`.
6. Each page's PPR frame carries its real eyebrow, title and description; the in-page skeleton matches the lane matrix height (S-02).

## Open questions

- On `pause`, should the lane's DNS records be removed (proposed: yes, re-converged on resume) or left pointing at a tunnel that no longer routes? Leaving them is a false green in every external checker.
- `.internal` has no resolver in the product (`networking.md:63`), so "private lane on" is only true from nodes. Does phase 1 label it "on nodes only", or does a resolver ship with the lane?
- `check` is an SSRF surface today (`networking.md:109`). Should lane checks be admin-only and host-locked to the lane domain, or dropped from the UI until the API restricts them?
- Does the API expose ACME/Traefik certificate state at all? If not, capability 4 is absent (no dead card) rather than a placeholder.
- Does the Domains inventory land at `/dashboard/domains` (slice 36) or stay inside projects, with Reachability linking to both?
