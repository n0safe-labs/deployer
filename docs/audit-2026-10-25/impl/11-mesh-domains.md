# 11 — Mesh & Domains

## Done
- Tri-state reachability: `dnsMatch === null` and probe failures now render “Not checked — …” (outline badge), never red “Unreachable”; `aria-live="polite"` kept on every result — `domains/_components/{use-domain-reachability.ts,domain-status.tsx,domain-types.ts}` — `reachable` is only `true/false` when the probe decided, with `unknownReason` carrying the cause.
- Re-probe once when `publicIp` transitions `null → value` — `use-domain-reachability.ts` — `lastPublicIp` ref clears the `requested` set once on the transition, so results do not stay “no public address yet”.
- DNS-check dialog uses the same unknown semantics instead of “Not resolving” — `domains/_components/dialogs.tsx` — summary/variant branch on `dnsMatch === null`.
- N-05 add dialog no longer freezes its target project — `domains/domains-view.tsx` — `key={addProjectId}` remounts `AddDomainDialog` when the project filter changes.
- N-14 next step names the real writer and the expected address — `domains/_components/domain-status.tsx`, `domains-view.tsx`, `domains-table.tsx` — “Point its A/AAAA or CNAME record at <public IP> in your DNS host — the Cloudflare account’s Records tab…”, plus an honest unknown-state sentence.
- Removed the TLS “Not reported” column — `domains/_components/domains-table.tsx` — one existing card note already says certificate state and redirects are not in the API.
- Write controls gated by `useProjectCan` — `domains/domains-view.tsx` (Add), `domains/_components/domains-table.tsx` (Verify = `domain:verify`, Remove = `domain:write`) — Add has a visible reason line and title; row buttons carry `title`/`aria-label` with the denial reason.
- Mesh already gates its only write control (`Revoke` hidden unless `useCanManageNetwork`) — no change needed — `network/mesh/mesh-view.tsx`.

## Skipped
- N-12 batched inventory/reachability (one BFF read, lazy probes) — needs API/contract work; out of wave 1. Row-level project gating adds cached per-project role reads until that lands.
- Moving domains out of `network/` to `/dashboard/domains` — route cut deferred by IMPL-RULES; no routes touched.
- No edit control exists on the inventory table, so there was nothing to gate for “edit”.

## Risks
- Verify/Remove gating calls `useProjectCan` per row component (`useProject` + collaborators, deduped per project); a reviewer should confirm request count stays acceptable until N-12’s BFF endpoint exists.
- “Add domain” when the filter is “All projects” is gated on the first project (the dialog’s default target); a user who can write another project must select it first.
- Unknown-state copy is split between the badge (“Not checked — no public address yet / the probe could not decide / the check could not run”) and the next-step sentence; verify the wording still reads correctly in both places.
