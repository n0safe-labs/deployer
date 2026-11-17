# 12 — Providers hub

## Done
- Stored credentials are "Configured", never "Connected" — `_lib/provider-status.ts` — a DNS app is `connected` only on `state.status === 'ok'`; a never-checked app and every active Git app now return `configured`.
- Hub counts match the row badges — `page.tsx`, `_components/integration-list.tsx` — `useIntegrationSummary` classifies the same six rows the hub renders into Verified / Configured / Need a look / Not connected, so the strip sums to the row count instead of counting a never-checked credential as connected.
- Verify is real and uses the existing check — `_components/integration-list.tsx` — the Cloudflare row calls `checkState` for each active account, then refetches `list`; no endpoint invented.
- Git/GitLab badges no longer use the green success tone — `code/github/page.tsx:215`, `code/gitlab/gitlab-view.tsx:184` — `status="configured"` (neutral) while the label stays "Configured".
- Row links audited — `_components/integration-list.tsx` — all six `DEFS` route constants resolve to existing `page.tsx` files under `code/` / `dns/`; no link pointed at a missing page, so none removed.
- `_lib/**` edited although not in the owned-path list: N-09 cannot be implemented without `provider-status.ts`; the file is the hub's own library and task 10's note does not claim it.

## Skipped
- Token rotation / "Fix connection" → rotate form (N-10) — needs `POST /dns/providers/{id}/token` (and a GitLab update); no API changes allowed. The `fix` CTA still lands on Settings, which has no token field.
- "Verify" for GitHub/GitLab — no credential-check endpoint exists. GitHub's `selfCheck` only probes public reachability, so it is not reused as a credential check; those rows stay "Configured" with the existing Manage link.
- Dead group links / duplicate index entries (N-17) — `providers/code` has no hub link; its only inbound links are the "Code providers" / "DNS providers" entries in `components/dashboard/navigation.ts`, outside this slice. `dns/page.tsx` is task 10. Routes kept, untouched.
- Tunnel create/delete boundary (N-17) — `dns/**`, task 10.

## Risks
- `useIntegrationSummary` now reports `total: 6`; the Settings card (`settings/settings-view.tsx`, not owned) reads "0 of 6 connected" and does not surface the Configured count.
- Verify loops over every active Cloudflare account; a rejected call toasts while the other results still land. The row badge updates only after the refetch.
- `configured` is not in `STATUS_META`, so it renders the neutral outline/help icon — honest, but not a bespoke "configured" glyph.
- Check: `bun lint --no-script` on the six touched files passed; `provider-status` + `providers.states` tests passed.
