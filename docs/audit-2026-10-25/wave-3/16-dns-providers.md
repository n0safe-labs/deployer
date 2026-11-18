# 16 — DNS & providers rework

Scope: `/dashboard/network/dns`, `/dashboard/admin/providers/**`, project
settings, service `configuration/network`, `projects/_components/domains|service-domains`.
Baseline: `REDESIGN.md`, wave-1 `05`, wave-2 `36`; evidence inline by file.

## 1. Modern direction

**Job.** Answer three questions without changing surfaces: what the platform
writes by itself, what I must write for a custom name, and which credential may
write it.

**The idea: a DNS ledger, not a card gallery.** A zone is a list of records; the
page should look like one. The record table is the spine: hairline rows, no card
per record, no hero header per zone. Accounts and zones are navigation, not
content. One evidence sentence sits above the table (`14 records · 2 managed by
the lane reconciler · last converged 4 min ago`), never a stat wall.

- **Type and density.** 13px/1.45 body; 11px uppercase tracking 0.08em for
  eyebrows and column headers; 12px mono for names, values, tokens, TTL. Record
  type is a 44px mono column, not a coloured badge. 34px rows, 25 per page, TTL
  right-aligned with tabular numerals; the zone roster is 240px and only appears
  above 1280px.
- **Colour.** Semantic only: `live` (in sync), `pending` (manual/awaiting),
  `failed`, muted `unchecked`. `proxied` is one `edge` marker in the info tone;
  provider branding appears once, next to the account name.
- **Layout and motion.** `/network/dns` is an account strip plus the read-only
  lane ledger. An account opens a two-pane desk: zones left, records right.
  Editing happens **in the row** (expand → fields → Save/Cancel, 160ms ease-out);
  a modal is kept only for delete. Below 1024px the desk is read-only with a
  stated reason. One write, one toast with a `View zone` link; a converging lane
  row fades its 1px left rule instead of spinning.
- **Copy.** One vocabulary from `network-copy.tsx`: lane, manual, converged,
  preferred account. "Manual" is never an error; it is an operator step with the
  exact record in the same row.

**Ownership model — one writer per fact.**

| Fact | Owner | Writer | Lives at |
|---|---|---|---|
| Provider credential, scopes, live state | provider account | operator | `/network/dns` (DNS/edge) · `/settings/integrations` (Git) |
| Arbitrary zone records (MX, SRV, CAA…) | the DNS zone | operator | `/network/dns/[providerId]?zone=` |
| Lane records `*.<public/private domain>` | ingress reconciler | automatic, every 10 min | `/network/dns`, read-only |
| Project default provider/zone/auto-provision | project settings | operator | `/projects/[id]/settings` (DNS) |
| Domain attach, verification, release | the project domain row | operator, or provider "Apply" | `/projects/[id]/domains` |
| Domain → service binding (subdomain, path, TLS on) | service domain mapping | operator | service `configuration/network` |
| Certificate | edge provider or node ACME | system | domain detail, read-only |

`Network › DNS` never edits lane records; service configuration never renders a
zone browser — it binds a verified domain and links to the page that owns it.

## 2. Page organisation

| Current | Target | Action |
|---|---|---|
| `/dashboard/network/dns` | `/network/dns` | keep; becomes DNS overview: accounts strip + lane ledger |
| `/dashboard/admin/providers` (hub) | `/settings/integrations` | move; Git/registry only; one hub, not two |
| `/admin/providers/dns` (group page) | `/network/dns` | **delete** page; 308; hub had no unique job |
| `/admin/providers/dns/cloudflare` | `/network/dns` | **delete** page; the account list is the overview |
| `/admin/providers/dns/cloudflare/[providerId]` | `/network/dns/[providerId]?tab=records\|tunnels\|usage` | move; tabs move from `useState` to URL |
| `/admin/providers/dns/{route53,google-dns}` | — | **delete** pages; disabled rows in the overview with the API's reason |
| `/admin/providers/code` (group page) | — | **delete**; no inbound link, duplicates the hub's group heading |
| `/admin/providers/code/github` · `gitlab` | `/settings/integrations/{github,gitlab}` | move; keep the connect/verify surface |
| `/admin/providers/code/docker-hub` | — | **delete** page; disabled row |
| `/admin/providers/code/github/{callback,install-callback}` | unchanged | keep; registered OAuth URLs, no chrome, no nav |
| — | `/projects/[id]/settings` → DNS section | **new**; surfaces `project.network` (contract exists, zero callers) |
| — | `/projects/[id]/domains` | **new**; attach, bulk add, verification state, release |
| — | `/projects/[id]/domains/[domainId]` | **new**; one domain: ownership record, routing, bindings, TLS, danger |
| service `configuration/network` provider + zone + record browser | service `configuration/network` bindings only | **delete** the inline zone editor |

**Why domains are a project route, not a settings card.** A domain is a resource
with state (unchecked → pending → verified/failed), an owner record and a release
consequence, not a preference: a 48-hour wait in an accordion is never revisited.

**Why one integration hub, not two.** The lifecycle is identical for Git and DNS:
verify, rotate, change scopes, disconnect. Two hubs means two implementations.
`/settings/integrations` keeps build-input accounts; `/network/dns` owns DNS
accounts because zones, lanes and tunnels are network facts. Both import the
same status card and `ReplaceTokenDialog`.

**URL state.** `?tab=`, `?zone=`, `?type=`, `?q=`, `?page=` on the account page;
`?status=`, `?project=` on the domain list. `Tabs defaultValue="records"`
(`cloudflare-account-view.tsx:102`) is why a copied link loses the view.

## 3. Destructive actions

1. **Delete the dead domain suite.** `projects/_components/domains/` (five source
   files and two tests) has no importer in `apps/web`; its hooks
   (`useAddProjectDomain`, `useVerifyProjectDomain`, `useRemoveProjectDomain`)
   have no UI caller either. Consequence: project domains **cannot currently be
   attached or verified from the console**. The new routes replace the files.
2. **Delete the inline zone editor in service configuration.**
   `service-network/DnsRecordsCard.tsx` and `ProvisionRecordDialog.tsx` let one
   service browse a whole zone and create records: a project-wide fact behind a
   service URL, and a fifth record writer. Replace with the project DNS default
   and a link to the zone workbench. Prerequisite: ship the project DNS section
   first, or the only provider/zone picker disappears.
3. **Delete tunnel writes from the provider page.** `tunnel-dialogs.tsx` plus
   `cloudflareCreateTunnel`, `cloudflareDeleteTunnel`, `cloudflareGetTunnelToken`
   on the web surface. The stack's tunnel belongs to ingress (slice 15), and the
   run token must not be on the wire (NET-002). Replace with a read-only list
   naming which routes use each tunnel, linking to `/network`.
4. **Delete the duplicate provider and group pages** listed in §2, with one-hop
   308s ordered specific → general, keeping `RequirePlatformRole` on the new
   routes so the move does not widen write access.
5. **Delete the split between the `add` and `configure` dialogs.** One
   `ProviderForm` serves both. The add dialog hardcodes
   `{ dnsManagement: true, tunnelManagement: false }` (`cloudflare-add-dialog.tsx:58`)
   while the help promises a choice, so a tunnel-only token is stored with DNS on.
6. **Delete the TLS column before adding it back truthfully.** `sslProvider` is
   `letsencrypt | custom | none`, but `provisionTlsCertificate` only inserts a DB
   row and `custom` has no upload path. The replacement is a read-only sentence.
7. **Collapse verification to one method.** `verificationMethodSchema` still
   allows `cname_record` while the verifier checks TXT only, so such a domain can
   never verify. Keep TXT, migrate the enum, never render a method picker.

## 4. New features & actions

| # | Capability | Value | Surface | Data / API need | Effort | Depends |
|---|---|---|---|---|---|---|
| 1 | **Zone record workbench** | Do real DNS work without leaving the console; edit is `PATCH`, not delete-then-create (already shipped in contracts) | Account page `?tab=records` | exists: `listRecords`, `createRecord`, `updateRecord`, `deleteRecord` | M (UI) | route move |
| 2 | **Replace token** | Recover an expired credential without tearing the edge down; verify-before-write already guarantees the old token survives a rejection | DNS account header; Git provider page | DNS `replaceToken` exists (`shared/contracts.ts`), hook exists and is **unused**; GitHub `appUpdate` exists; GitLab has list/create/delete only | S/M | GitLab update contract |
| 3 | **Scopes at connect time** | A token is stored for the jobs it can do; no DNS-on/tunnel-off default | Connect sheet | `features` already in create/update input | S | — |
| 4 | **Adopt an existing record** | Attaching a domain that already points somewhere asks Keep / Replace instead of silently overwriting | Domain attach | `listRecords?name=` + `checkRecord` exist; Keep is UI-only | M | #1 |
| 5 | **Truthful verification state** | `unchecked → pending → verified/failed` with the exact TXT, Copy, Check now, last attempt and next auto-retry | Domain list + detail | `verifyProjectDomain` exists; derive unchecked from `lastVerificationAttempt === null`; expose attempt time | S | domain routes |
| 6 | **Bulk domain add** | Migrate 20 names in one paste, with a per-item result and retry of failures | Domain list `?add=bulk` | `domain.addMany` (per-item `{domain, ok, id, error}`, not fail-fast); until then sequential calls with an honest result table | M | — |
| 7 | **Account usage / impact** | Know what breaks before rotating or disconnecting; name the projects, services and edge resources | Account `?tab=usage`; danger zone | `GET /dns/providers/{id}/usage` → `{ edge, projects[], services[], tunnels[] }` | S | — |
| 8 | **Certificate read** | Answer "who terminates TLS and until when" instead of a fake column; tunnel certs are Cloudflare's, `direct` is per-node ACME | Domain detail › TLS | `domain.tls { terminator, issuer, expiresAt, status }`; no wildcard/DNS-01 | L | API |

Deliberately absent: DNS-01 wildcards, certificate upload, zone import files, a
per-provider record editor. Slice 15 owns the edge's TLS plan.

## 5. Implementation plan

1. **Routes, redirects, deletions.** Move DNS under `/network/dns` and Git under
   `/settings/integrations`; delete group/unavailable pages; keep both GitHub
   callbacks; add `network/dns/[providerId]?tab=`. Files: `routes/index.ts`,
   `navigation.ts`, `network-nav.tsx`, provider route folders. Done when no
   removed URL 404s and the rail has one Integrations and one DNS entry.
2. **Credential lifecycle.** Extract `ProviderCredentialHeader` (state sentence,
   scope chips, Verify, Replace token, Disable) and `ReplaceTokenDialog`; wire
   the unused `useReplaceDNSProviderToken`; block Disconnect by name once usage
   lands. Done when rotating a rejected token leaves the old one working.
3. **Zone workbench.** Row expansion editor, delete confirm naming `type name`,
   filters/paging in URL, zone roster; delete `tunnel-dialogs.tsx` and the
   create/delete/token hooks. Done when MX shows no Edit, TXT never sends
   `proxied`, and Back restores zone/filter/page.
4. **Project DNS + domains.** Add the settings DNS card over `useProjectNetwork`
   (hooks exist, zero consumers); build `/projects/[id]/domains` and
   `[domainId]`; delete the orphaned suite and the service zone editor. Then
   adopt-existing, bulk add, usage, TLS read in that order; GitLab's update
   contract before its Rotate button appears. Done when attach → verify → bind →
   release works end to end.

## 6. Acceptance criteria

1. Exactly four record writers exist — zone workbench, domain attach (Keep), lane
   reconciler, initial `project.network` provisioning — and `Network › DNS` has
   none of them.
2. Every account row renders a state from a live check or the literal
   "Configured"; no never-checked credential reads "Connected", and the DNS and
   Git hubs do not both claim the same account.
3. Rotating a token with the edge attached either succeeds in place or leaves the
   old token working; the failure message says the old one is still in use.
4. A new domain can be attached, show its TXT record, verify without a reload, and
   remove with the affected services named; a `cname_record` domain cannot be
   created.
5. Editing a zone cannot change a record's type or touch MX/SRV/CAA, and a failed
   update leaves the record exactly as it was.
6. Copying the account URL reproduces tab, zone, filter and page; no DNS authoring
   below 1024px.

## Cross-slice notes

- Slice 15 owns lane states, teardown and the edge TLS plan; this slice only
  renders `synced|manual|error` and links to it.
- Slice 07 owns the row-expansion form contract; slice 24 owns the service
  configuration page that loses its zone editor.
- Pending verifications surface in the command center's attention queue (slice
  12); no second cross-project domains page.
