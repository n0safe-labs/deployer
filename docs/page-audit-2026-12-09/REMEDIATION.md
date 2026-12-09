# Page audit remediation ledger

Updated 2026-12-09 after the B01–B07 feature wave. The audits themselves are
read-only and live beside this file (`P01`–`P13`). This ledger tracks what has
actually been fixed, what a feature bundle covered, and what is still a page
defect. It is the scheduling input for the remediation bundles, not a claim
that every enhancement is done.

## Fixed or covered

| Area | Finding                                                                                                    | Status  | Evidence                                                                   |
| ---- | ---------------------------------------------------------------------------------------------------------- | ------- | -------------------------------------------------------------------------- |
| P01  | Home approvals linked to the real approval; platform-health claims made honest                             | fixed   | `3d352ab00`                                                                |
| P02  | Role PATCH injected create defaults (`rank: 0`, `scope: global`, `description: null`) on a label-only edit | fixed   | `46b1321a0` + parse test                                                   |
| P02  | Access review was a client-only mock with a fake completion                                                | fixed   | B07 `85a60ad2d` (persisted campaigns, real revokes)                        |
| P03  | Audit “Verify chain” claimed the selected window and “no row changed”                                      | fixed   | `46b1321a0` (now says newest 5,000, older/checkpoints unchecked)           |
| P04  | Volume removal scoped by identity; fleet safety/UX corrections                                             | fixed   | `75428a3db`                                                                |
| P05  | Route/middleware publish was a dead end; UI promised live effects                                          | covered | B03 `cfd4a04c3`, `f3e13a093` (compiled diff → snapshot → publish/rollback) |
| P06  | Release dead letters and unguarded actions                                                                 | fixed   | `cd740acbb`; B02 `c0359e236`                                               |
| P07  | Bulk/row redeploy omitted `environmentId` and always failed                                                | fixed   | B02 `c0359e236` (contract + BFF + UI)                                      |
| P08  | Service sleep could succeed without a target; service-ops truthfulness                                     | fixed   | `828c42519`, `c9c4f516f`                                                   |
| P09  | Alert evaluation ran only when `/settings/alerts` was opened                                               | fixed   | B04 `5308388a6` (lease-guarded evaluator) + `5a9dcc083` (heartbeat UI)     |
| P09  | Organization MFA-policy write had no in-service authorization                                              | fixed   | B01 `c51bf390d` (`isPlatformAdministrator` re-check)                       |
| P10  | GitHub manifest `state` was generated but never stored/checked                                             | fixed   | `cd2eb745c`                                                                |
| P10  | Secret-provider `keys`/`status` needed only authentication                                                 | fixed   | `cd2eb745c` (role guards)                                                  |
| P11  | On-call polling, disabled schedules, group rename, template upgrade copy                                   | fixed   | `63e4c55e8`, `1388584c0`, `66870ac89`                                      |
| P12  | Setup had two claim authorities; open redirect in post-setup redirect                                      | fixed   | `720f35e25`, `fc7816507`                                                   |
| P12  | CLI device flow was unclaimable/unreachable                                                                | fixed   | `0d2a64e71`                                                                |
| P13  | Runtime log read skipped project access (cross-project read)                                               | fixed   | `c8f415ffe`                                                                |

## Remaining P0s

| Area | Finding                                                                                                    | Where                                                                                                      | Needed                                                                                                                                                                 |
| ---- | ---------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| P03  | `/requests` has no source on a platform-managed ingress                                                    | `packages/platform-supervisors/src/traefik/traefik-supervisor.ts` (args)                                   | Add JSON access logs + explicit captured headers; the page stays “not configured” until then                                                                           |
| P03  | `/requests` live tail drops late-arriving rows                                                             | `apps/api/tier/runtime/src/modules/requests/services/requests-read.service.ts`                             | Never advance the cursor on an empty batch; anchor to `latestOccurredAt()`; regression test                                                                            |
| P03  | Request body redaction is incomplete                                                                       | `apps/api/tier/runtime/src/modules/requests/requests.capture.ts`                                           | Redact known secret shapes before persistence                                                                                                                          |
| P05  | Middleware reads echo `secret: true` config in clear text                                                  | `apps/api/tier/fleet/src/modules/ingress/services/ingress.service.ts`, contract `ingressKindSchema.secret` | Mask secret fields on read/preview and keep a “unchanged” sentinel on edit                                                                                             |
| P07  | Service overview “Right now” shows the newest attempt as live health                                       | `apps/dashboard/src/app/(app)/services/[serviceId]/page.tsx`                                               | Three facts: running release, last attempt, probe health                                                                                                               |
| P09  | Impersonated sessions were read-only only on oRPC; Better Auth credential endpoints bypassed the downgrade | `packages/auth/src/server/impersonation-write-guard.ts`                                                    | **Server fixed** `163013dd4` (email/password/2FA/passkey/API-key/device writes refused unless the step-up flag is set). UI banner + “Stop impersonating” remain in R3. |
| P09  | Account deletion cascades owned groups/projects/environments while the dialog says otherwise               | `apps/dashboard/src/app/(app)/settings/account/_components/data-panel.tsx`; identity delete                | Export the real data; preflight owned resources and require transfer/refusal; state real consequences                                                                  |
| P10  | Generated/rotated webhook secrets are never shown                                                          | `packages/contracts/runtime/modules/webhooks.ts`; runtime service; `/settings/webhooks`                    | Return the secret once on create/rotate; show it once; remove “runtime secret store” copy                                                                              |
| P10  | Public status page reads every open incident globally                                                      | `apps/api/tier/bff/src/modules/status-page/services/status-page.service.ts`                                | Scope to the published tree/owner/organization; one projection for preview and public; await publish                                                                   |

## Remaining P1 page areas

- **P02 Access:** step-up parity for API-key mint/rotate/revoke; server-capped and
  redacted auth-audit export; real denied state for non-administrators; split
  role assignments out of the catalogue; searchable person picker; invitation
  delivery/duplicate/expiry facts; key scope/last-used/successor columns.
- **P03 Audit/inbox/requests:** expose verification anchors (or keep the narrowed
  copy); enrich `projectId`/`serviceId` audit filters; inbox approvals and quiet
  state; incident 2,000-row truncation, service/time filters, owner, lifecycle,
  close actor/reason; postmortem link (B09 adds the document).
- **P05 Network:** replace middleware group/service UUID inputs with pickers;
  confirm value deletes and treat a failed values read as an error; reference-
  check chain deletes; remove the DNS/tunnels tombstone routes in favour of
  config redirects; enforce provider capability flags; paginate Cloudflare
  zones; report the 5,000-record cap and fix cross-type conflict checks.
- **P07 Services:** environment picker in both redeploy entry points (verify the
  B02 UI); remove the 1+N project fan-out and silent 100-item caps; replace the
  browser-local component topology with a server fact or label it as a hint.
- **P09 Settings:** preferences have no consumer (density/motion/time/landing);
  align the settings overview, tab strip and command menu; deduplicate the
  alerts incident table with `/inbox/incidents`.
- **P10 Integrations:** webhook delivery replay, ledger paging/search and
  response bodies; status-page publish audit and slug reservation; log drains
  must carry runtime/service logs or narrow the copy; registries need an
  Enabled switch and reference-guarded delete; node settings must report
  region/zone/version as node-reported or persist them; build-server probe
  budget and credential preflight.
- **P12 Auth/onboarding:** server-render the sign-in form and branch on
  429/403/network instead of “wrong password”; GitHub install-callback nonce and
  `setup_action` handling; invite/device/upgrade/status-page residuals.
- **P13 Data/logs/metrics:** re-audit `/databases`, `/backups`, `/logs`,
  `/metrics` after B04/B06/B07 (branches, buckets, tracing, retention) and fix
  only what is still dead or misleading.

## Suggested remediation bundles

Run these before B10 (i18n rewrites every dashboard file):

1. **R1 — access + audit/inbox/requests (P02, P03).** Owns `domains/access*`,
   `app/(app)/access/**`, `app/(app)/audit/**`, `app/(app)/inbox/**`,
   `app/(app)/requests/**`, BFF access/platform-audit/inbox/requests, identity
   audit export, runtime requests, traefik access-log args.
2. **R2 — network + services (P05, P07).** Owns `app/(app)/network/**`,
   `app/(app)/services/**`, `domains/network/**`, `domains/services*`, fleet
   ingress, BFF ingress/services, project service reads.
3. **R3 — settings + auth (P09, P10, P12).** Owns `app/(app)/settings/**`
   except usage/metering, `domains/settings/**`, webhooks runtime contract,
   status page, `packages/auth` hooks, sign-in/setup pages.
4. **R4 — data/logs/metrics (P13).** Re-audit after B04/B06/B07; own
   `app/(app)/databases/**`, `app/(app)/backups/**`, `app/(app)/logs/**`,
   `app/(app)/metrics/**` and the matching BFF/runtime reads.

P0s land first. A page marked `REMOVE` has its route, nav entry and backend
surface removed together. Do not add client-only success paths or fake data to
close a finding.
