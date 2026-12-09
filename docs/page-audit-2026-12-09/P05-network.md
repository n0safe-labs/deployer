# P05 — Network

**Baseline:** `rewrite-v3`, `HEAD = 6f3cab88b` (audited with `git show HEAD:<path>`).
**Scope:** the 12 dashboard routes under `apps/dashboard/src/app/(app)/network`.
**Method:** page → domain hook → `packages/contracts/bff` → BFF controller/service →
tier service (fleet/runtime/reachability) → provider adapter → schema/DB. A control
that only flips a DB flag, writes the client tree, or has no runtime consumer is
called out as such.
**In-flight work:** the working tree was concurrently being changed while this audit
ran. Those edits are excluded from the findings and listed separately in §8.

> Two of the twelve routes are not pages. `/network/dns` and `/network/tunnels` are
> one-line redirects to `/network/providers`; they are audited as tombstones, not
> as screens.

## 1. Per-page verdicts

| Route | Verdict | Priority | Evidence (HEAD) | Concrete change |
|---|---|---|---|---|
| `/network` | ENHANCE | P1 | `network/page.tsx:38-39,64,87-93`; `lane-panels.tsx:218-272`; `lane-records.tsx:39,108-159`; `network-mappers.ts:54-66,136-147` | Real lanes/doors/mesh/DNS summary, but: the “no node opens a port” claim is false for the `direct` inbound edge (`edge/providers/direct.edge-provider.ts:32-52`); the local lane says “Serving” even when the mesh agent did not answer; and the built `LaneRecordsPanel` (adoption/reconcile) is mounted nowhere. Fix the copy, gate “Serving” on door/mesh evidence, mount record adoption, and add an “ingress apply” card. |
| `/network/routes` | REBUILD | **P0** | `routes/page.tsx:618` (“Publish this route” is the `enabled` switch), `:344-355` (update payload), `:784` (delete copy promises immediate traffic loss); `contracts/bff/modules/ingress.ts:687-692`; `fleet/.../ingress.module.ts:11-16`; `traefik/controllers/traefik-ingress-config.controller.ts:75` | At HEAD, either wire a real publish pipeline (compiled diff → snapshot → ingress poll, with rollback) or remove the screen; an in-flight workstream is adding exactly that publish path and publish UI (§8), so re-audit before scheduling. Meanwhile rename the switch to “Enabled”, rewrite the delete copy until it is true, add links to the service, and fix the UDP protocol switch (`:307-356`), which keeps `protocol: http` while wiping the HTTP matcher. |
| `/network/middlewares` | REBUILD | **P0** | `middlewares/page.tsx:79` (copy promises publish), `:577-607` (preview only), `:424-455` (failed values read becomes “No deltas”), `:462-466`/`:559-561` (value delete unconfirmed); no `ingress.publish`/`compiled`/`snapshots`/`rollback` consumer under `apps/dashboard/src`; raw UUID fields `:336-356`, `:482-493`; chain delete `chains-panel.tsx:366-375`; secret echo `fleet/.../ingress.service.ts:182,209` vs `contracts/bff/modules/ingress.ts:24-25` | Same publish bar as routes. Redact `secret: true` kinds on read and preview (basicAuth/digestAuth currently render clear text). Replace group/service UUID inputs with pickers. Confirm value deletes and render a failed values read as an error, not “No deltas”. Confirm and reference-check chain deletes (routes store chain ids in JSONB; a dangling id makes the next publish refuse). Make scope immutable or actually update it. |
| `/network/dns` | REMOVE | P3 | `dns/page.tsx:1-8` (`redirect(PROVIDERS_HREF)`); `dns/error.tsx`/`loading.tsx` | Delete the tombstone route and its unreachable loading/error files; express the redirect in `next.config` redirects (or keep one documented tombstone). It is already not in the section tabs (`network/layout.tsx:21-26`). A cross-account zone index is now missing (see §3). |
| `/network/certificates` | ENHANCE | P2 | `certificates/page.tsx:45-50` (read-only by design), `:91-140` (refresh), `:124`/`:178-190` (denied), `:306-316` (per-row “Retry probe”), `:355-380` (not-checked); `certificate-inventory.service.ts:115-131` (refresh swallows failures); `contracts/bff/modules/network.ts:466-471` | Honest read-only inventory from a real TLS probe. Fix the per-row “Retry probe”, which runs a fleet-wide `refreshCertificates({})` and can report success while the sweep failed (`inventory.refresh` catches and logs only); surface `generatedAt`/last-checked as “as of”; add links to domain/route/zone. |
| `/network/tunnels` | REMOVE | P3 | `tunnels/page.tsx:1-8` (`redirect(PROVIDERS_HREF)`); `tunnels/error.tsx`/`loading.tsx` | Same as DNS: delete the route and unreachable boundary files, keep a config redirect. Provider tunnels are the real surface; a cross-account tunnel index is missing (see §3). |
| `/network/providers` | ENHANCE | **P1** | `providers/page.tsx:43-239`; `provider-model.ts:33-97`; `dns-providers.tsx:48-53`, `:162-166`, `:328-345`; `provider-card.tsx:21-43`; `network-read.service.ts:106,119` | Real list with attention filter, usage, token-checked time, and an add flow that verifies the token before storing. But every list read re-verifies every account’s token live (`network-read.service.ts:106,119`) under a 2 s BFF screen budget, so at scale the list can blank as “not checked”; the Add/Edit/Remove actions are rendered for roles the fleet will refuse; there is no search or `denied` state; and “Needs attention” ignores zone/lane findings. Add search/sort, role gating, a denied state, and a cached/last-known token state with an explicit re-check. |
| `/network/providers/[providerId]` | ENHANCE | **P1** | `providers/[providerId]/layout.tsx:151-216`; `provider-overview.tsx:436-446,576-684,698-699`; `dns-providers.tsx:504-582`; `use-provider-health.ts:46-67`; `network-mappers.ts:449` | Real header, capability-gated tabs, verify/replace-token/remove-with-confirm, live capability checks. But the “Manage DNS records” switch is cosmetic (tabs use the hardcoded `zoneBrowsable || dnsManagement`, `provider-model.ts:138`; writes never check `dnsManagement`); turning off `tunnelManagement` is unguarded while the public lane may run on its tunnel; the usage block skeleton-spins forever if the tree never becomes ready; and the page has no stale/denied banner. Enforce the flags, confirm dependency-affecting switches, and show a settled/unknown usage state. |
| `/network/providers/[providerId]/domains` | ENHANCE | P2 | `domains/network/domains/domains-view.tsx:41-94`, `:469-507`; `use-domains.ts` | Real cross-group domain coverage plus “create zone + delegate” and “use this account for group” confirmations. It blanks the whole view when zones or the tree fail (`:57-89`) and is really a provider-independent coverage view; promote it to `/network/domains` or rename “Coverage”, render rows with “state unknown” instead of nothing, and add route/service/certificate links. |
| `/network/providers/[providerId]/tunnels` | ENHANCE | **P1** | `domains/network/tunnels.tsx:25-115`; `tunnel-card.tsx:81-88`; `remove-tunnel-dialog.tsx:45-57,218-225`; `network-write.service.ts:626-631`; `network.errors.ts:26-33`; `create-tunnel-sheet.tsx:47-52` | Real Cloudflare tunnel list/create/remove, but the Delete button is always drawn for the stack’s public-edge tunnel even though the server always refuses it with `NetworkTunnelInUseError`; the dialog still promises the lane goes down. Disable Delete for `usedByStack` with the reason; pass the contract’s optional `hostname` when creating (currently never sent); drop the hardcoded “Cloudflare” copy; add hostname→DNS/route links. |
| `/network/providers/[providerId]/zones` | ENHANCE | **P1** | `providers/[providerId]/zones/page.tsx:12-15`; `zones/zones-table.tsx:49-211`; `cloudflare-dns-provider.service.ts:88-96` | Real zone table with search, usage and name servers, but the fleet calls `client.zones.list()` once with no `per_page`/pagination, so accounts with more zones than Cloudflare’s default page silently miss zones (no total in the contract either). Page/loop the zone list and add a total. |
| `/network/providers/[providerId]/zones/[zoneId]` | ENHANCE | **P1** | `zones/zone-detail.tsx:19-81`; `zones/records-panel.tsx:51-72`, `:594-669`; `zones/import-sheet.tsx:53-58`, `:114-178`; `cloudflare-dns-provider.service.ts:54,345-383`; `record-sheet.tsx:220-240`; `import-plan.ts:297` | Records CRUD/import/export/bulk proxy are real, but: the record stream stops at `MAX_RECORDS=5000` and reports `total = collected.length`, so the UI marks a capped read complete and import/export undercount; the pre-create conflict check is type-filtered, so cross-type (CNAME) conflicts can never fire; import Replace defaults proxied=false/TTL=auto and has no summary confirm; no apex/wildcard warning. Fix those, then add post-write verification and route/domain links. |

## 2. What is actually live

| Capability | Live? | Where it ends |
|---|---|---|
| Lane overview, serve/pause/resume/teardown, console visibility | **Yes** | `network.hooks.ts:30-35`, `:193-215` → `network-read/write` → fleet `reachabilityContract`; teardown confirmed at `lane-register.tsx:401-417`. |
| Hostname check / lane check / public IP | **Yes** | `network.checkHostname/checkLane/publicIp` → fleet reachability probes. |
| Provider connect / verify / replace token / remove | **Yes** | `dns-providers.tsx:162-166` verifies before persisting; fleet `cloudflare-app.service.ts:410-476`; credentials are an `encryptedText` column (`packages/nest/schema/src/global/fleet/dns-providers.ts:60-82`). Remove refuses only when the stack public edge uses the account (`cloudflare-app.service.ts:605-627`). |
| Provider health / token state | **Live for Cloudflare; synthesized for others** | `useVerifyDnsProvider` → fleet `checkState`; UI keeps `tokenState`/`error` (`network.ts:253-268`). For non-Cloudflare rows `liveStateOf` returns `status:'ok'`, `tokenValid: isActive`, `checkedAt: now` without any upstream call (`cloudflare-app.service.ts:256-267`). |
| Provider usage counts | **Client-derived; can hang** | `use-provider-usage.ts:20-37` computes from the dashboard tree, not from an API count; `null` until the tree is ready. There is no quota/traffic API, and the detail usage block renders a skeleton forever if the tree never settles (`provider-overview.tsx:698-699`). |
| DNS zones / records read/write | **Yes (Cloudflare path), with caps** | `network-read.service.ts:228-236`, `network-write.service.ts:504-553` call `cloudflareProviderContract`; fleet adapter `providers/dns/cloudflare/**`. Record writes hit the provider API, not a local mock. The zone list is one unpaginated `zones.list()` call and the record stream stops at 5000 while reporting `total = collected.length` (`cloudflare-dns-provider.service.ts:88-96,345-383`). |
| DNS record conflict check | **Yes, but type-blind across types** | `record-sheet.tsx:220-240` → `network.dnsRecordCheck` → fleet `checkRecord` (`network-read.service.ts:328-336`); the sheet always passes `recordType`, and the provider filters by it, so the CNAME/other-type branches in `zone-model.ts:372-393` cannot fire. It also runs **before** create only. |
| DNS zone create + delegate (domains tab) | **Yes** | `domains-view.tsx:469-482` → `network.prepareDomain` → fleet `cloudflare.prepareDomain`. |
| Certificate inventory / refresh | **Yes, but refresh failures are swallowed** | `certificates/page.tsx:91-140` → `network.certificates/refreshCertificates` → fleet `listCertificates`/`refreshCertificates` → TLS probe (`domain/certificates/tls-certificate.probe.ts`). `CertificateInventoryService.refresh` catches every failure and returns `void` (`certificate-inventory.service.ts:115-131`), so the BFF can answer with stale rows while the UI toasts success. Read-only: no issue/renew/upload contract exists. |
| Tunnels list / create / remove | **Yes (Cloudflare), one dead control** | `tunnels.tsx:25-115` → `network.tunnels/createTunnel/removeTunnel` → `cloudflareProviderContract`; removal refuses the stack’s public-edge tunnel (`network-write.service.ts:599-633`), yet the card always offers Delete and the dialog promises the lane goes down (`tunnel-card.tsx:81-88`, `remove-tunnel-dialog.tsx:45-57,218-225`). The contract’s optional `hostname`/`dnsRecord` is never used by the sheet. |
| Ingress middleware definitions, chains, route rows, preview | **Data + compile only; secrets echoed** | `ingress.service.ts` (fleet) validates and compiles; `usePreviewIngress` returns a real compile. The fleet copies `config` verbatim (`ingress.service.ts:182,209`) even for `secret: true` kinds, contradicting `contracts/bff/modules/ingress.ts:24-25`, and the form/preview render it in clear text. |
| Ingress **publish / snapshot / rollback** | **Not reachable from the UI at HEAD; no runtime consumer** | Contract exists (`ingress.ts:687-692`, `:698-712`) and fleet implements it (`fleet/.../ingress.service.ts:1392-1547`), but at HEAD no dashboard hook calls publish/compiled/snapshots/rollback, and no service outside fleet reads `ingress_config_snapshots`. An in-flight workstream changes this (§8). |
| Ingress `visibility` / TLS mode / chain scope | **Stored, not compiled** | `visibility` is written (`routes/page.tsx:338,353`) but absent from `RouteView`/`compileIngress` (`packages/capabilities/src/ingress.ts:39-67`); `acme`/`edge` TLS map to a bare `tls:{}` with no resolver (`:413-425`); chain scope is never checked against the route’s service/group (`:173-200`). |
| “Publish this route” | **Only sets `enabled`** | `routes/page.tsx:618` is a `Switch` bound to `enabled`; the update body sends `enabled` (`:344-355`). The label overstates what happens. |
| Middleware chain → Traefik | **No** | No consumer of `ingress_config_snapshots` outside the fleet repository (`findActiveSnapshot` only at `ingress.service.ts:1375,1516`; table ownership says fleet is the only reader, `packages/nest/schema/src/ownership/table-ownership.ts:361-363`). The polled endpoint builds an ad-hoc lane config instead: `traefik-ingress-config.controller.ts:75` → `traefik-ingress-config.service.ts:242-259,319-523`, which reads `PlatformRoutesSource` and lanes, never `ingress_routes`/`middleware_*`. |

### Provider kinds actually implemented

| Kind | Connect | DNS browse/write | Tunnels | Evidence |
|---|---|---|---|---|
| Cloudflare | **Yes**, token verified live before store | **Yes** (zones/records via SDK) | **Yes** | `cloudflare-app.service.ts:425-441`; `network-read.service.ts:228-238`; `cloudflare.controller.ts:334-389` |
| Route 53 | Adapter accepts AK/SK but only presence-checks; **no BFF fields**, so unreachable from the dashboard | Adapter real (SigV4) and used by lane reconciliation, **not browsable via BFF/UI** (`zoneBrowsable` hardcoded false) | No | `cloudflare-app.service.ts:411-449`; `network.ts:650-655`; `dns-provider-registry.service.ts:35-38`; `route53-dns-provider.service.ts:1-49`; `edge-dns.service.ts:79-90`; `network-mappers.ts:449` |
| Gandi / Google Cloud DNS | No | No | No | `provider-model.ts:64-81`; absent from the registry |
| Edge: direct (inbound) | Built-in | n/a | n/a | `edge/providers/direct.edge-provider.ts:32-52` |
| Edge: Cloudflare tunnel | Plugin | n/a | Yes | `providers/edge/cloudflare-tunnel/cloudflare-tunnel.edge-provider.ts:54-77` |

Four independent provider lists can drift: the dashboard catalogue
(`provider-model.ts:33-82`), the fleet registry (`dns-provider-registry.service.ts:35-38`),
the create allowlist (`cloudflare-app.service.ts:411-418`), and the BFF input schema
(`network.ts:650-655`). `listProviderTypes` exists but is exposed nowhere
(`dns-provider-registry.service.ts:64,121`).

## 3. Remove / merge

- **REMOVE `/network/dns` and `/network/tunnels`** as routes. They already redirect to
  `/network/providers`; the zones/domains/tunnels tabs on provider detail are the
  canonical screens. Keep a documented redirect, delete the empty route dirs.
- **MERGE Routes + Middleware into one “Ingress” workspace.** They share the same
  publish lifecycle, the same environment/scope model, and the same empty state
  (“nothing is applied”). One publish bar, one snapshot history, one diff view. Two
  separate nav entries imply two independent systems; today neither applies.
- **KEEP the provider child pages** (`domains`, `tunnels`, `zones`, zone detail).
  They are capability-gated in the provider layout (`layout.tsx:203-216`) and are not
  duplicates of a top-level page once DNS/Tunnels are removed.
- **KEEP Certificates** as a separate read-only inventory; it is not provider- or
  route-scoped and its honesty (denied/notChecked) is the model the rest should follow.
- **PRUNE the dead provider catalogue.** `provider-model.ts:55-80` lists Route 53,
  Gandi and Google Cloud DNS as “not available yet”; the fleet only implements
  Cloudflare and Route 53 (`dns-provider-registry.service.ts:35-38`), and the
  dashboard only offers Cloudflare (`provider-model.ts:94-97`). Either surface
  Route 53 properly or drop it from the list.
- **REPLACE the two lost global indexes.** Removing `/network/dns` and
  `/network/tunnels` also removed the only cross-account views. Add a “Zones” index
  (all accounts, search, linked records) and a “Tunnels” index (all accounts, stack
  marker) inside Providers, or as secondary tabs on the Providers page — not as
  top-level routes that duplicate provider navigation.
- **DECIDE one “Routes” surface.** `/network/routes` (operator `ingress_routes`) and
  the group Network tab’s “Public routes” (`tree/components/network/routing-panel.tsx:128-145`)
  both read as route management, but only the latter reflects what the deployed
  ingress publishes. Cross-link them and label which one is applied, or merge the
  operator route model into the real `PlatformRoutesSource`.
- **FIX the platform-health “Ingress” link.** It points to `/network/routes`
  (`platform-metrics/platform-health.model.ts:174-180`), a page with no ingress
  health, so an alert lands on a dead editor instead of a diagnosis.

## 4. Top 12 issues

1. **P0 — Ingress configuration is a dead end at HEAD.** The dashboard never calls
   `ingress.publish`; the fleet module itself says it owns no route/lane document
   (`ingress.module.ts:11-16`); the Traefik poll endpoint serves an ad-hoc
   lane/deployment build, not the published snapshot
   (`traefik-ingress-config.controller.ts:75` → `traefik-ingress-config.service.ts:242-268`);
   and no service outside the fleet repository reads `ingress_config_snapshots`.
   Every route/chain edit changes the database and nothing else. **An in-flight
   workstream is implementing this path (§8); cross-reference, do not duplicate.**
2. **P0 — The UI claims live effects that do not exist.** “Publish this route” is an
   `enabled` boolean (`routes/page.tsx:618`, `:344-355`); the delete dialog says “The
   host stops reaching its service immediately” (`:784`); and the middleware page
   says “before anything is published” (`middlewares/page.tsx:79`) with no publish
   control anywhere. There is no draft/live distinction and no “apply” state.
3. **P1 — Credential handling is unsafe at two points.** (a) The contract says a
   `secret: true` middleware config must not be returned (`ingress.ts:24-25`), but
   the fleet copies `config` verbatim (`fleet/.../ingress.service.ts:182,209`) for
   `basicAuth`/`digestAuth` (`packages/capabilities/src/middleware.ts:441-452,487-500`),
   and the form/preview render it in clear text (`middlewares/page.tsx:375-379,654-658`).
   (b) `replaceToken` verifies against Cloudflare and then writes `{apiToken}`
   regardless of `providerType` (`cloudflare-app.service.ts:552-595`), destroying a
   Route 53 row’s AK/SK; the button is shown for every kind (`layout.tsx:145-151`).
4. **P1 — The ingress editors have data-integrity bugs.** Choosing UDP on an HTTP
   route clears path/methods/headers but the update omits `protocol`, so the server
   keeps `protocol: http` and stores the wiped matcher (`routes/page.tsx:307-319,356`;
   `fleet/.../ingress.service.ts:1315-1343`). Deleting a chain has no confirm and no
   reference check (`chains-panel.tsx:366-375`; `fleet/.../ingress.service.ts:1071-1083`);
   routes store chain ids in JSONB with no FK (`schema:233`), so the next publish
   refuses every affected route with `unknown-chain`.
5. **P1 — The DNS inventory caps lie about completeness.** The fleet calls
   `client.zones.list()` once with no `per_page`/loop (`cloudflare-dns-provider.service.ts:88-96`),
   so zones beyond Cloudflare’s default page disappear (deep links then say “Missing”,
   `zone-detail.tsx:60-68`, and lane reconciliation can miss the zone). Separately,
   the record stream stops at `MAX_RECORDS = 5000` but returns
   `total = collected.length` (`:54,345-383`), so `useAllZoneRecords` marks a
   truncated zone `complete: true` (`use-zones.ts:115-117`) and import/export
   operate on a partial list.
6. **P1 — Provider capability and health state is not truthful.** “Turning something
   off … stops writes” is false for DNS: `dnsManagement` is not checked by any
   zone/record operation (`cloudflare-dns-provider.service.ts:238-257,385-407`), and
   the tab remains because `zoneBrowsable` is hardcoded for Cloudflare
   (`network-mappers.ts:449`; `provider-model.ts:138`). Non-Cloudflare accounts get
   synthetic health — `status:'ok'`, `tokenValid: isActive`, `checkedAt: now` with no
   upstream call (`cloudflare-app.service.ts:256-267`) — and Route 53 is unreachable
   from the BFF yet advertised as a future kind.
7. **P1 — Tunnel Delete is a dead control for the stack tunnel.** The card always
   renders Delete (`tunnel-card.tsx:81-88`) and the dialog promises the public lane
   goes down (`remove-tunnel-dialog.tsx:45-57,218-225`), but the BFF always refuses
   deleting the tunnel that carries the stack edge (`network-write.service.ts:626-631`;
   `network.errors.ts:26-33`). Disable it for `usedByStack` and say why.
8. **P1 — Scoped middleware/chains use raw UUID text inputs.** Group and service
   scope ask for a `uuid` string (`middlewares/page.tsx:336-356`, `:482-493`;
   `chains-panel.tsx:225-242`). An operator cannot use this without copying ids from
   another screen. Use the tree picker already used by the route editor
   (`routes/page.tsx:274-279`).
9. **P1 — The overview overstates exposure and availability.** “No node opens a port”
   is false for the registered `direct` inbound edge
   (`edge/providers/direct.edge-provider.ts:32-52`; the serve form itself can select
   inbound, `serve-sheet.tsx:602-624`), and the local lane renders “Serving” without
   door evidence when the mesh agent did not answer
   (`network-mappers.ts:54-66,136-147`; `page.tsx:64`).
10. **P1 — Lane DNS adoption/reconciliation is built but unreachable.** The built
    `LaneRecordsPanel` (`lane-records.tsx:39,108-159`) is imported nowhere; the page
    renders only the one-line `DnsSummary`, which links to the provider list rather
    than a zone (`page.tsx:15-25,87-93`; `lane-panels.tsx:275-287`). Manual records
    cannot be adopted from the screen that says they need adoption.
11. **P1 — Route options that are stored but never compiled.** `visibility`
    (`routes/page.tsx:338,353`) is absent from the compiler input
    (`packages/capabilities/src/ingress.ts:39-67`); `acme`/`edge` TLS renders a bare
    `tls:{}` with no `certResolver` (`:413-425`); and a chain scoped to another
    service/group is accepted because only existence is checked
    (`fleet/.../ingress.service.ts:229-246`; `capabilities/ingress.ts:173-200`).
    These controls look authoritative and do nothing.
12. **P2 — Provider lifecycle safety and ownership are incomplete.** Disabling
    `tunnelManagement` is unguarded while the public lane may run on the account
    (`dns-providers.tsx:504-582` vs `cloudflare-app.service.ts:504-541`); delete is
    guarded only for the public-lane account, not group `domains.dnsProvider` values
    or non-lane tunnels (`cloudflare-app.service.ts:605-630`;
    `edge-provider.registry.ts:187-197`); the UI has no role gate, so fleet 403s are
    shown as “could not be read” with live Edit/Remove buttons
    (`providers/page.tsx:129-137`; `nav.ts:364-382`); and no audit row records
    connect/replace/remove (`network.controller.ts:432-485`). The list also
    live-verifies every token on every read under a 2 s screen budget
    (`network-read.service.ts:106,119`).

Also below the top 12: the DNS pre-check is type-filtered so cross-type CNAME conflicts
cannot fire (`record-sheet.tsx:224-226`; `cloudflare.controller.ts:188-192`); the BFF
hardcodes the Cloudflare contract for zones/records/domain/tunnels
(`network-read.service.ts:211-236,272-274,328-330`); DNS writes return no post-write
verification state (`network.ts:327-337`); certificate refresh catches and logs every
sweep failure then returns stale rows (`certificate-inventory.service.ts:115-131` →
`reachability.controller.ts:205-219`); import Replace sends `proxied: false`/TTL auto
when the line is silent (`import-plan.ts:297`; `import-parse.ts:96-104`); routes and
middleware have no search/filter or service links (`routes/page.tsx:95-160`), a failed
chain read on Routes renders as “No chains yet” (`routes/page.tsx:195,584-587`), and
a 409 has no recovery path; the overview has no “unpublished routes/last publish”
status (`lane-panels.tsx:275-325`); the records table reads the whole zone before
rendering (`use-zones.ts:91-135`); provider “company default” is fire-and-forget and
can point at an unusable account (`provider-overview.tsx:282-290,385-427`;
`tree/store.ts:356-387`); the usage block skeleton-spins forever when the tree never
settles (`use-provider-usage.ts:20-32`; `provider-overview.tsx:698-699`); the Domains
tab blanks when zones or the tree fail (`domains-view.tsx:57-89`); the add flow
advertises tunnels but creates `tunnelManagement:false` (`cloudflare-app.service.ts:466-470`);
the duplicate-name hint is false (`dns-providers.tsx:68-70`); providers lack an explicit
`denied` state (`network.ts:271-272` vs `466-471`); the scope chip says “All nodes” on
a node-scoped page (`page.tsx:40`); export “This view” only exports the current page
(`records-panel.tsx:144-150,263`); and loading states are plain text on
routes/middleware (`routes/page.tsx:122-125`).

## 5. Backend / contract gaps

- **Ingress publish has no consumer.** `ingress_config_snapshots` is written
  (`fleet/.../ingress.repository.ts:816-892`) and read only by fleet’s own compiled/
  rollback procedures. No code path serves its `content` to Traefik or merges it into
  `buildDynamicConfig()`. Snapshot history/rollback are therefore inert.
- **`NetworkCreateDnsProviderInput` cannot express Route 53 credentials**
  (`apiToken` + `accountEmail` only, `network.ts:650-655`), while the DB supports
  `accessKeyId`/`secretAccessKey`/`sessionToken` (`dns-providers.ts:56-66`).
- **DNS zone/record procedures are typed against Cloudflare** even though the fleet
  has a provider registry (`dns-provider-registry.service.ts`). A non-Cloudflare
  provider cannot be browsed through the BFF.
- **No propagation/verification result on record writes.** Writes return
  `NetworkDnsRecord` (`network.ts:328-337`); `dnsRecordCheck` is a separate read.
- **No ingress draft/version surface.** `rowVersion` is optimistic concurrency only
  (`ingress.ts:49-50`); there is no “unpublished changes” or “published content”
  field the dashboard can show, which blocks any honest editor state today.
- **Provider delete is guarded only for the stack edge**, not for groups/services
  that point at the account (`cloudflare-app.service.ts:605-627`). The UI warns about
  those dependencies (`dns-providers.tsx:620-640`), but the server permits the delete;
  records already at the provider survive by design.
- **Provider update can silently disable the edge.** `updateApp` accepts
  `isActive: false`/`tunnelManagement: false` with no public-edge check
  (`cloudflare-app.service.ts:504-535`); only delete consults the edge
  (`:605-627`). The settings sheet never reads `useCarriesPublicEdge`
  (`dns-providers.tsx:504-582`), so the switch that stops the public lane is
  unguarded.
- **Reachability/mesh procedures exist but the Network area does not render them.**
  `network.reachability`, `probeReachability`, `setReachabilityConfig` and
  `swarmData` are consumed by `domains/fleet/mesh-hooks.ts` and
  `domains/swarm/swarm-data-hooks.ts`, not by any `/network` page.
- **Route delete returns `{ success: boolean }`** (`ingress.ts:612-616`) with no
  snapshot/impact information, so the UI cannot say whether the deleted route was
  published or affected a lane.
- **Zone list is silently capped and has no total.** `zonesOf` calls
  `client.zones.list()` once and maps `page.result`
  (`cloudflare-dns-provider.service.ts:88-96`); the contract has no `total`
  (`network.ts:276-290`). Accounts with more zones than Cloudflare’s default page
  lose zones, and a deep link to a zone beyond that page renders “Missing”
  (`zone-detail.tsx:60-68`).
- **Record inventory lies about completeness above 5000 records.** The stream stops
  at `MAX_RECORDS = 5000` (`cloudflare-dns-provider.service.ts:54,370-383`) but
  returns `total: collected.length`, so `useAllZoneRecords` treats the read as
  `complete: true` (`use-zones.ts:115-117`). Import duplicate detection, the type
  counts, and “All records” export are all based on this truncated list.
- **Each records page re-streams the whole zone** (`cloudflare-dns-provider.service.ts:345-381`);
  the dashboard loop can issue up to 100 such reads on open (`use-zones.ts:91-135`).
- **The DNS pre-check is type-filtered.** The sheet always sends `recordType`
  (`record-sheet.tsx:224-226`), and the provider applies it as a filter
  (`cloudflare.controller.ts:188-192`), so the cross-type CNAME checks in
  `zone-model.ts:372-393` are unreachable.
- **Import is not transactional and defaults destructive fields on Replace.** Steps
  run one by one and stop at the first error (`import-sheet.tsx:114-178`), and a
  replaced record with no explicit proxy setting is sent `proxied: false` / TTL auto
  (`import-plan.ts:297`; `import-parse.ts:96-104`), which can unproxy an origin.
- **No DNS-write audit row.** Record create/update/delete forward straight to the
  provider (`network-write.service.ts:500-557`) and record no actor, unlike the
  swarm writes (`network.controller.ts:24-47`).
- **Certificate refresh hides failures.** `CertificateInventoryService.refresh`
  catches and logs every sweep error, returning `void`
  (`certificate-inventory.service.ts:115-131`); the reachability controller then
  returns the stale list (`reachability.controller.ts:205-219`), so the UI can toast
  “refreshed” after a failed probe.
- **Zone denial is indistinguishable from outage.** The zones table renders one
  retryable “could not read” state (`zones-table.tsx:163-173`;
  `zones-error.tsx:19-33`), and the fleet gates reads to operators
  (`cloudflare.controller.ts:82`), so a viewer without the role retries forever.
- **Ingress config blobs are untyped JSON.** `configSchema`/`config`/compiled
  `content` are `Record<string, unknown>` (`ingress.ts:27,47,550`); the dashboard
  cannot validate or diff them without the server’s schema.
- **Publish cannot act on an empty ingress.** Zero enabled routes is an error
  (`fleet/.../ingress.service.ts:1397-1406`), so an operator can never publish the
  removal of the last route.
- **Publish/rollback have no actor and lossy provenance.** Publish input has no
  `actor` (`ingress.ts:292-300`) yet the service reads it (`fleet/.../ingress.service.ts:1532`);
  rollback ignores `reason`, mutates the historical row’s `source`, and never sets
  `restoredFrom` (`:1563-1590`; `ingress.repository.ts:868-908`).
- **Snapshot listing returns the oldest N, then sorts.** `limit` is applied before
  the descending sort (`ingress.repository.ts:742-757`; `fleet/.../ingress.service.ts:1549-1558`),
  so “recent snapshots” are wrong once history exceeds the limit.
- **Secret redaction is promised but not implemented.** `secret: true` definitions
  are returned verbatim (`contracts:24-25` vs `fleet/.../ingress.service.ts:182,209`).
- **Middleware values `envKind` is free text in the UI/contract but the DB allows
  only four values or null** (`middlewares/page.tsx:501-513`; `ingress.ts:104`;
  `packages/nest/schema/src/global/traefik/ingress.ts:134-137`), so `prod` fails at
  the DB instead of the field.
- **Chain references are not foreign keys and are not reference-checked on delete**
  (`packages/nest/schema/src/global/traefik/ingress.ts:233`;
  `fleet/.../ingress.service.ts:1071-1083`), and `assertRouteChains` checks existence
  only, not scope (`:229-246`).
- **Route hosts are interpolated into Traefik rules without escaping or reserved-host
  checks** (`packages/capabilities/src/ingress.ts:132-149`); the contract only bounds
  host length (`ingress.ts:420-434`).
- **`kindVersion` and `requirements.tls/traefikMin` are declared but unused**:
  `validateMiddleware` is called without `facts` (`fleet/.../ingress.service.ts:69-83,860-863`;
  `packages/capabilities/src/middleware.ts:641-663`), so TLS requirements never block
  a publish.
- **Several contract procedures have no dashboard consumer**: `ingress.get`,
  `chains.get`, `routes.get`, `compiled`, `publish`, `snapshots`, `rollback`
  (`ingress.ts:698-712`; `domains/ingress/hooks.ts:23-234`).
- **`dnsManagement` is not enforced.** Zone/record operations never check it
  (`cloudflare-dns-provider.service.ts:238-257,385-407`); only
  `findFirstActiveProvider` reads it. The settings copy claims “stops writes”
  (`dns-providers.tsx:528`), and the tab remains because `zoneBrowsable` is hardcoded
  for Cloudflare (`network-mappers.ts:449`; `provider-model.ts:138`).
- **Non-Cloudflare provider health is synthetic.** `liveStateOf` returns
  `status:'ok'`, `tokenValid: isActive`, `checkedAt: now` with no upstream call
  (`cloudflare-app.service.ts:256-267`), and the UI renders “Token accepted, checked
  <now>” (`provider-card.tsx:22-43`).
- **`replaceToken` is provider-type agnostic.** It verifies the new value against
  Cloudflare and writes `{apiToken}` regardless of the row’s type
  (`cloudflare-app.service.ts:552-595`), so a Route 53 row would lose its AK/SK.
  The button is offered for every kind (`layout.tsx:145-151`).
- **Provider delete is guarded only for the public-lane account**, not group
  `domains.dnsProvider` values or non-lane tunnels
  (`cloudflare-app.service.ts:605-630`; `edge-provider.registry.ts:187-197`).
  The dialog knows tunnel counts but does not pass them (`dns-providers.tsx:591-632`).
- **Provider update can silently disable the edge.** `updateApp` accepts
  `isActive: false`/`tunnelManagement: false` with no public-edge check
  (`cloudflare-app.service.ts:504-541`); only delete consults the edge (`:605-630`).
- **No provider lifecycle audit.** Connect/replace/remove forward through the BFF with
  no audit row (`network.controller.ts:432-485`), unlike the swarm writes (`:330-351`).
- **Every provider list read re-verifies every token live.** `network-read.service.ts:106,119`
  calls `checkState` per account; the BFF screen budget is 2 s
  (`apps/api/tier/bff/src/modules/shared/services/screen-read.service.ts:35`), so a
  slow provider blanks the list as “not checked”.
- **Duplicate provider names are not prevented.** The UI hint says otherwise
  (`dns-providers.tsx:68-70`); there is no unique index
  (`migrations/global/20260805093904_0014_brown_shriek/migration.sql:1-12`) and
  `createApp` never checks (`cloudflare-app.service.ts:392-501`).
- **The default account can be unusable.** “Company default” only consults the tree
  write validator (`provider-overview.tsx:282-290`; `tree/settings.ts:212-277`), not
  `usable(provider)`/status, and the success toast precedes the save
  (`tree/store.ts:356-387`).

## 6. What should work differently (target IA)

```
/network                 Overview: lanes + "ingress needs publish" + provider health + certs expiring
/network/ingress         Routes | Middleware | Snapshots   (one workspace, one publish bar)
/network/providers       Accounts (search, capability badges, cached health + re-check)
  …/[id]                 Overview | Zones | Tunnels        (tabs from server capabilities)
  …/[id]/zones           Zone table → records
/network/domains         Cross-provider coverage (promote the current per-provider Domains tab)
/network/certificates    Read-only inventory (link to domain/route)
```

- One **Publish** action per environment with: compiled diff, typed validation
  errors, snapshot/rollback, and a “last applied at/hash” badge in the header and on
  the overview.
- Provider **sync status** from the server: a capabilities array plus a cached
  last-known token/zone/tunnel state, with an explicit “re-check now”, so the list
  does not fan out N live token verifications on every read.
- **Role gating in the UI** for create/edit/remove/token operations, and a real
  `denied` state (not “could not be read”) when the fleet refuses.
- **Cross-links everywhere**: route → service; route → domain → provider zone →
  record; certificate → domain → route; tunnel hostname → DNS record.
- Keep the existing honesty patterns: `notChecked` sources, `denied`, confirmation
  phrases, per-record import progress, and “not available yet” gaps. They are the
  strongest part of this area.

## 7. Unverified

- Whether an out-of-repo consumer reads `ingress_config_snapshots`/compiled content.
  No reader exists in this repository, but the table-ownership note claims Traefik
  polls it (`table-ownership.ts:361-363`).
- Cloudflare’s default `zones.list()` page size (the code passes no `per_page`); the
  truncation severity depends on that API default.
- Whether any deployment still holds non-Cloudflare provider rows (the UI makes them
  unaddable, but Route 53 rows could exist from another surface; the
  `replaceToken`/synthetic-health bugs are latent until one does).
- Real-world latency of N live `tokens.verify` calls against the 2 s BFF screen
  budget (`screen-read.service.ts:35`).
- Whether oRPC re-serializes fleet `FleetInvalid`/403 with its public message through
  the BFF (codes align, but the read path only folds failures into `notChecked`).
- Double-submit protection of `FormSheet` (duplicate provider creation) and mobile
  overflow of the three provider header actions.
- Whether `useParams` returns already-decoded segments (double-decode risk in
  `useProviderRouteId`).
- Whether DNS providers poll propagation server-side after a write (no evidence in
  the BFF or fleet write path).
- Server-side guard for deleting a middleware definition or chain that a route uses
  (typed-error tests not inspected).
- Real-browser mobile/keyboard behaviour of the tables, tabs and sheets (read-only
  audit; not exercised).
- Whether Route 53 is intentionally product-hidden or an unfinished surface.
- Whether a feature workstream (B01–B10) already owns the ingress publish UI; the
  working tree shows one actively implementing it (§8), but the owning workstream is
  not identified here.
- Provider usage completeness when the tree is partially readable; the hook returns
  `null` until ready, but does not say which groups were unread.
- Whether alert links emitted as `/dashboard/network/certificates`
  (`certificate-inventory.service.ts:200`) are rewritten to `/network/certificates`
  by the console shell.
- Whether the BFF service-client preserves fleet 409/400 domain errors as typed
  statuses (the route/middleware editors have no 409 recovery path either way).
- Whether `http://<serviceName>:<port>` from the ingress compiler resolves on the
  platform overlay (no runtime check).
- The Traefik poll interval for the file/HTTP provider (supervisor config gives the
  path, not the interval).
- Whether any compose/operator-owned Traefik reads the ingress DB tables through a
  path outside `apps/api` (grep found none; infra/scripts not exhaustively read).

## 8. In-flight changes observed (not part of this audit)

The working tree at report time contained an active implementation of the missing
publish path. These files are **not** in the `6f3cab88b` baseline and were not
audited; they are recorded so the consolidation does not schedule duplicate work:

- New: `apps/api/shared/src/core/modules/traefik/services/published-ingress.ts`,
  `published-ingress-store.service.ts`, `published-ingress.spec.ts` — pure per-lane
  merge of published documents behind the static platform routes, with reserved-host
  drops and a priority ceiling.
- New: `packages/nest/schema/src/global/traefik/published-ingress.ts` and migration
  `20261210091000_0126_ingress_lane_publications` — `ingress_lane_publications`,
  one active document per `(environment, lane)`, separate from the audit-trail
  `ingress_config_snapshots`.
- Modified: `apps/api/shared/src/core/modules/traefik/services/traefik-ingress-config.service.ts`
  (loads and merges the published lanes), `apps/api/tier/fleet/src/modules/ingress/{services/ingress.service.ts,repositories/ingress.repository.ts}`
  (publish now compiles per lane), `packages/capabilities/src/ingress.ts` and its
  spec, `apps/dashboard/src/domains/ingress/hooks.ts`,
  `apps/dashboard/src/app/(app)/network/routes/page.tsx` (a Publish dialog,
  snapshots, active hash, and “Not published” state), plus a new
  `apps/api/tier/fleet/src/modules/ingress/services/ingress-publish.spec.ts`.

Consequence for this report: issues **1 and 2** are being addressed by that
workstream (and the routes page verdict changes once it lands); cross-reference it,
do not schedule duplicate work. The middleware page still has no publish control in
the working tree (only the routes page was modified), and the secret-redaction,
chain-delete, UDP, zone/record-cap and provider findings are independent of this
change. Re-audit the merged result before closing P0.
