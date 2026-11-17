# 36 — DNS, domains & providers redesign

## Verdict
The product has no answer to "who owns this record". Four screens can write or
claim to write DNS: `Network › DNS` (read-only, auto-reconciled), `Network ›
Domains` (verify + probe), the Cloudflare Records tab (full CRUD), and the
add-domain dialog (auto TXT). A fifth owner exists only in the API:
`project.network.dnsProviderId/zoneId/autoProvisionRecords` has no web caller
(`useProjectNetwork` is exported and unused, `domains/project/hooks.ts:122-133`),
while the service form says "set them on the project"
(`projects/_components/service-network/DnsRecordsCard.tsx:97`).

Credentials repeat it: every provider surface can create and delete, none can
replace (N-10, systemic #2), and the hub counts never-checked Git credentials as
"Connected" (N-09). Target: three record classes with one writer each, one
provider lifecycle shared by Git and DNS, and one domain detail page that owns
attach, verify, route and release.

## Target design
**Job.** Answer three questions without leaving the page that can change the
answer: what does ingress write automatically, what must the operator write for
a custom domain, and which account may write it.

### Ownership model (one writer per fact)
| Record | Owner | Writer | Surface |
|---|---|---|---|
| Lane: `*.<public domain>` (CNAME/A), `*.<private domain>` (A) | ingress reconciler | automatic on lane change + every 10 min (`lane-dns-plan.ts`) | `Network › DNS`, read-only |
| Verification `_deployer-verify.<domain>` TXT/CNAME | the domain row | operator, or connected provider on attach | `Network › Domains › [domainId]` |
| Routing domain → this stack (A/CNAME) | domain → service binding | provider "Apply", else operator | `Network › Domains › [domainId]` |
| Arbitrary zone records (MX, SRV, CAA) | the DNS provider zone | operator | `Network › Providers › [id] › Zones` |
| Provider/zone choice for a project | `project.network` | project settings | `Project › Settings › Network` (to surface) |

`Network › DNS` never gains an edit button; N-14's instruction becomes a link to
the domain detail. Cloudflare Records keeps CRUD only for records no Deployer
screen owns; the service form loses its provider/zone override.

**Should the hub merge into Network?** Split by job, not vendor. DNS/edge
accounts move to `Network › Providers` because every Network surface already
names them (N-14, N-17) and they gate the edge. Git credentials stay in
`Settings › Integrations`: build inputs, not network facts, and their URLs are
pinned by registered callbacks (`admin/layout.tsx:20-24`).

### Route tree
```
/dashboard/network
├── dns                     keep — "Lane records", read-only, no new owner
├── domains                 keep — inventory; filter is ?project=<id>
│   ├── new                 NEW — replaces AddDomainDialog + 2 tab forms
│   └── [domainId]          NEW — replaces Setup + DNS-check dialogs
├── providers               NEW — DNS/edge accounts, moved from admin
│   └── [providerId]        overview | zones (?zone=) | tunnels | usage
├── ingress                 slice 35
└── mesh
/dashboard/admin/providers  Git only — URL pinned by callbacks
├── (hub)                   rename "Git providers"; Docker Hub row disabled
└── code/github|gitlab      keep connect page; add apps/[appId] detail
```

`/dashboard/admin/providers/dns/**` is deleted with 308 redirects to
`/dashboard/network/providers/**`; `code/github/callback` cannot move.

### Provider hub and detail
Hub: one card per account (type, state, last check, what it enables); Route 53
and Google DNS are disabled rows with a reason. Mobile: stacked cards, CTA footer.

```
‹ Providers / prod-zone
prod-zone                    ● Connected   [Verify now] [Replace token]
Cloudflare · 2 zones · 1 tunnel · checked 4 min ago · used by the public edge
[Overview] [Zones] [Tunnels] [Usage]        ← links, not useState tabs
──────────────────────────────────────────────────────────────────────
Capabilities  DNS on · Tunnels on                      [Change scopes]
Usage         Public edge: cloudflare-tunnel · 2 projects · 5 services
Danger zone   [Disconnect] — blocked while the edge runs here
```

One lifecycle, five states, same vocabulary for Git and DNS:

| State | Evidence | Actions |
|---|---|---|
| Never verified | row active, `state` null/`unknown` | Verify, Replace token, Disconnect |
| Connected | `state.status === 'ok'` | Verify, Rotate, Change scopes, Disconnect* |
| Rejected / expired | `state.status === 'error'` | **Replace token** (primary), Verify, Disconnect* |
| Disabled | `isActive === false` | Enable, Disconnect |
| In use | edge resources reference it (`isEdgeAccount`) | Switch edge; Disconnect blocked with the API's own text |

\* unless a project or service still references it — `usage` names which.

### Domain detail — `network/domains/[domainId]`
```
‹ Domains / app.example.com                 pending · project Acme
[Ownership] record to create · Copy · [Verify]       one instructions source
[Routing]   app.example.com → 203.0.113.10  [Apply via Cloudflare] [Copy]
            or "create this at your DNS host" when no account owns the zone
[Bindings]  web (https://app.example.com) → service config
[TLS]       not exposed by the API yet — one sentence, no column, no badge
[Danger]    Remove — "unlinks 2 services" (affectedServices), typed confirm
```

Create is a page, not a dialog: project + domain + method + zone/account +
auto-create is more than a modal holds. Remove already returns `affectedServices`
(`packages/contracts/project/modules/domain/project/remove.ts:14-18`) and the
dialog ignores it (`network/domains/_components/dialogs.tsx:39-44`).

### Page / component inventory
| Current | Target | Disposition |
|---|---|---|
| `network/dns/dns-view.tsx` | same route, "Lane records" | keep; add owning-account link |
| `network/domains/domains-view.tsx` | inventory | keep; `?project=` replaces `useState` |
| `domains/_components/add-domain-dialog.tsx:47-49`, both tab forms | `domains/new` → one `DomainCreateForm` | **delete** (N-05, N-11) |
| `domains/_components/dialogs.tsx` (Setup + DNS check) | domain detail sections | **delete** |
| `admin/providers/dns/**`, `code/page.tsx` | `network/providers` | **delete** duplicate/orphan hubs (N-17) |
| Route53, Google DNS, Docker Hub pages + `unavailable-integration.tsx` | disabled hub rows | **delete pages**, keep `unavailableStatus` |
| `cloudflare/[providerId]/_components/tunnel-dialogs.tsx` | — | **delete**; tunnels read-only |
| `provider-status.ts` | add `configured` key | reuse; worst-account roll-up stays |
| `remove-account-dialog.tsx`, `network-copy.tsx`, `copy-button.tsx`, `secret-input.tsx`, `status-line.tsx` | — | reuse |
| extract | `ProviderDetailHeader`, `ProviderUsage`, create-only `RecordDialog` | new shared |

PPR: new routes get a static eyebrow/title (`Domains › Domain`, `Providers ›
Account`) with the data-derived name in the content — N-08 at the source.
Accessibility: tabs are `<nav aria-label>` links; badge text carries meaning;
confirmations name object and consequence; create/rotate are real `<form>`s
with inline `role="alert"` (P16).

## Destructive actions
1. **Delete `admin/providers/dns/**` and the group pages `code/page.tsx`,
   `dns/page.tsx`.** Two hubs list the same integrations; `providers/code` has no
   inbound link (N-17). Prerequisite: redirects plus
   `RequirePlatformRole(['admin','superAdmin'])` on the new provider layout —
   moving the route must not widen write access.
2. **Delete the three domain dialogs** (`add-domain-dialog.tsx`, `dialogs.tsx`,
   both tab forms). `target` is frozen at mount, so the dialog attaches to the
   project selected at first render (N-05); the DNS-check result is real data
   trapped in modal state (N-06). Replace with `domains/new`,
   `domains/[domainId]`, filter in the URL.
3. **Delete the project Domains tab** (`projects/[projectId]/domains`;
   `project-section-nav.tsx:59`). It duplicates `Network › Domains` with no
   permission gate (P03). Replace with `/network/domains?project=<id>`; binding
   stays on the service Network page (`ServiceDomainConfig.tsx:60`).
4. **Delete the service provider/zone override.** Provider, zone, recordType,
   recordContent and proxied duplicate `project.network`; keep `visibility`,
   `tls`, `autoProvision`. Prerequisite: surface `project.network` in project
   settings (contract exists, no web caller). Count existing overrides first.
5. **Delete Cloudflare tunnel create/delete and the run-token read.** Two
   surfaces create tunnels; the stack's belongs to ingress (N-17), and
   `getTunnelToken` still returns a live credential (web hook exported but
   unused; `networking.md` §3.1/§3.4). Replace with a read-only list linking to
   Ingress.
6. **Delete the "TLS certificate" column** (`domains-table.tsx:73,132-140`) and
   the Route53/Google options (`provider-domain-form.tsx:38-42`). "Not reported"
   in every row is a fake column; neither type can store credentials (N-11).

## New features & actions
| # | Capability | Value | Surface | Data / API need | Effort | Depends |
|---|---|---|---|---|---|---|
| 1 | **Replace token** | Recover an expired Cloudflare token without tearing the edge down (N-10) | Provider detail › Overview | `POST /dns/providers/{id}/token`: validate, swap atomically, keep the old token on failure; `PUT /gitlab/apps/{id}` with `accessToken`; GitHub `githubAppUpdate` already takes `clientSecret/privateKey/webhookSecret` — UI only | M | — |
| 2 | **Verify now**, every provider | "Connected" means a live check said so (N-09) | Hub row + detail | `checkState` exists for DNS; add GitLab check; GitHub `self-check` exists | S | #1 for the error state |
| 3 | **Who uses this account** | Disconnect without guessing; name when rotation needs an edge restart | Detail › Usage | `GET /dns/providers/{id}/usage` → `{ edge, projects[], services[] }` | S | — |
| 4 | **Adopt an existing record** | Attaching a domain that already points somewhere does not silently overwrite it | `domains/new`, detail | `listRecords?name=` + `checkRecord` exist; Keep needs no API, Replace needs #5 | M | #5 |
| 5 | **Update a DNS record** | Edit stops being delete-then-create (N-02, N-03) | Provider › Zones | `PATCH .../records/{id}` with the record's real type; server rejects non-editable types | M | — |
| 6 | **Bulk domain add** | Migrate 20 domains without 20 dialogs | `/network/domains/new?bulk=1` | `domain.addMany` → per-item `{domain, ok, id, error}`; until then sequential calls with an honest result list | M | — |
| 7 | **DNS check with unknown** | A delegated domain stops reading "Unreachable" with no public address (N-06) | Detail + inventory row | tri-state on `dnsMatch: null`; re-run once on `publicIp` null → value (`use-domain-reachability.ts:71-77`) | S | — |
| 8 | **Certificate view** | Answer "is TLS valid, until when" (today: "Not reported") | Detail › TLS | `domain.tls { status, issuer, expiresAt }` or an edge-certificates read; `direct` writes per-node `acme.json`, tunnel certs are Cloudflare's | L | API |

## API / contract changes (named)
- **Lane off, keep edge** — `packages/contracts/fleet/modules/reachability/contracts.ts:218-228`:
  `public` is `object | null` and `null` means tear down. Add
  `public: { enabled: false }` (object form keeps resources) or a `detach` flag.
  Until then: one "Tear down" button, confirm dialog, and the misleading sentence
  at `network/_components/public-edge-panel.tsx:216-219` deleted (N-01).
- **Replace token** — `.../providers/dns/shared/contracts.ts:61-65`: the update
  schema has no `apiToken`; add `replaceToken` to `dnsProviderAppContract`
  (`:124-130`). GitLab has no update at all (`code/gitlab/contracts.ts:44-49`).
- **Update record** — `.../dns/cloudflare/contracts.ts:207-231`: add
  `updateRecord`. `createRecord` already limits types to `A/AAAA/CNAME/TXT`
  (`:144-150`), which is why the dialog's fallback to `A`
  (`record-dialog.tsx:41-46`) is destructive. Until it lands, hide Edit.
- **Bulk add** — `.../project/modules/domain/project/add.ts`: add `addMany`;
  per-domain result, not fail-fast.
- **Domain routing plan + TLS** — `.../domain/schemas.ts:64-96`: add `tls` and
  the expected routing record to the domain read; until then the detail page
  shows the ingress address and says the certificate is not exposed.
- **Remove `getTunnelToken` from the web surface** — `.../cloudflare/contracts.ts:284-295`;
  NET-002 already says no run token on the wire.
- **Project network** — render `projectGetNetwork`/`projectUpdateNetwork` in
  project settings, or delete the contract. A fifth DNS owner with no UI is
  worse than either.

## Implementation plan
1. **Ownership, routes, deletes.** Add `network/providers` + redirects; delete
   the two group pages and three unavailable pages; move the domain filter to
   `?project=`; keep `RequirePlatformRole` on the provider layout. Done when
   `/admin/providers` lists only Git providers and no DNS URL 404s.
2. **Provider lifecycle.** Split status into `verified`/`configured`/`unknown`
   (N-09); add Replace token + Verify now; point the `fix` CTA at the rotate form
   (`cloudflare-account-card.tsx:116-154` currently lands on Settings, which has
   no token field).
3. **Domain detail.** Create `domains/new` and `domains/[domainId]`; move Setup
   and DNS check out of dialogs; show `affectedServices` in the release confirm;
   tri-state reachability with the `publicIp` re-run.
4. **Records safety.** Disable Edit until `updateRecord` lands; then restrict to
   editable types, force `proxied:false` for TXT (N-07), pass the real type.
5. **Edge boundary.** Lane-off API + one teardown button; tunnels read-only;
   delete tunnel dialogs and the token read.
6. **Capabilities.** Bulk add, adopt-existing, usage, certificate view (API
   first, UI second).

## Acceptance criteria
1. Four record write sites exist, each in its owner surface (provider zones,
   domain attach, lane reconciler); none in `Network › DNS`.
2. Every provider row shows a state from a live check or the literal
   "Configured"; no never-checked credential renders "Connected", and the hub
   strip adds up.
3. Rotating a token with the edge attached either succeeds in place or leaves
   the old token working — never "deleted, replacement rejected".
4. A domain with `dnsMatch === null` reads "Not checked — no public address
   yet", and becomes "Reachable" without a reload once the address lands.
5. Removing a domain with bindings names the services and requires typed
   confirmation; every removed route has a redirect and no dead nav item.
6. Editing an MX/SRV/CAA record is impossible; A/CNAME creation still works, and TXT never sends `proxied`.

## Open questions
- Does rotating the edge account's token require a connector restart? If yes,
  rotate must schedule it and say so, or it is a lie where it matters most.
- Is `Network › DNS` a permanent audit page, or should lane records move into
  Ingress (slice 35) and the route disappear? Keeping it costs a nav item.
- Should the cross-project inventory be allowed to **add** domains, or stay a
  roll-up that links into a project? Bulk add only makes sense in the inventory.
- Who may rotate the edge token — any admin, or only whoever can change the
  edge? The API gates provider writes by role, not edge ownership.
