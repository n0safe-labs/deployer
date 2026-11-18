# C8 — Attention (operations inbox) contract + derivation
Home: **BFF is correct.** The queue joins four services (identity approvals, fleet
admissions, project services + runtime deployments, fleet ingress edge/mesh) and keeps
per-user acknowledgement state. No service owns that join, so a service would have to
call its peers — the cross-service composition the BFF exists to own (`apps/api/AGENTS.md`).

## Created

- `packages/contracts/bff/modules/attention/index.ts` — `attention.{list,seen,snooze,dismiss}`,
  routes `GET /bff/attention`, `POST /bff/attention/{seen,snooze,dismiss}`. Item:
  `{id,fingerprint,kind,severity,title,detail,href,owner,createdAt,seenAt,snoozedUntil}`.
- `apps/api/tier/bff/src/modules/attention/` — `attention.module.ts`,
  `controllers/attention.controller.ts`, `services/attention.service.ts` (fan-out +
  user state, `Context.Service.live`), `services/attention-state.service.ts` (one KV row
  per user), `attention.ports.ts`, `attention.errors.ts`,
  `derive-attention-items.ts` (pure) + `derive-attention-items.spec.ts`.
- `apps/web/src/domains/attention/{endpoints.ts,hooks.ts}` — types/hooks only, no pages.

## Behaviour

- Sources: pending approvals (blocking), pending admissions (action), newest deployment
  per service when failed (blocking), active edge unhealthy (blocking if down/unprovisioned),
  mesh `lastError` / interface down / failed doors (action/blocking).
- Dedupe by `fingerprint`; a resolved source produces no row (no stored rows at all).
- `seen` = one watermark write per user; `seenAt` is set only when `createdAt <= watermark`.
  `snooze`/`dismiss` are per user **and** fingerprint, so a row reopens when its evidence
  changes. Blocking rows: 409 on snooze/dismiss. Snooze caps at 24 h.
- Derivation reports per-source `sections[]`, so a dead runtime does not blank the inbox.

## Edits outside the new modules (integration only)

- `packages/contracts/bff/index.ts` exports the module; `apps/api/tier/bff/src/bff.module.ts`
  imports `AttentionModule`.
- `apps/api/tier/bff/src/orpc/app-contract.ts` and `apps/web/src/lib/orpc/app-contract.ts`
  mount `attention: bffAttentionContract` (both composition roots; without them there is
  no `orpc.attention`).

## Could not do / coordinator must fix

- No DB table: the owned paths exclude `packages/nest/schema` and its migrations, so per-user
  state lives in the `app_config` KV (`attention.user.<id>`) and edge/mesh `createdAt` uses an
  in-process first-seen map (resets on restart). Add `attention_user_state` if that is not enough.
- Rule 5: no build/tsc/tests/`dr:build` run. Please run
  `bun x turbo run lint type-check test --filter=@deployer/bff-contracts --filter=@deployer/bff --filter=@deployer/web`.
- No UI page: `/dashboard/operations` still renders approvals only; wiring `useAttention`
  into the inbox/bell is the follow-up slice (32/46). `docs/ORPC-TYPE-CONTRACTS.md`
  (contract AGENTS step 4) is outside the owned paths — add a C8 entry on merge.
- `proposals/32` names it `bff.attention.*`; the mounted key is `attention` (client
  `orpc.attention.*`) because the URL prefix is already `/bff`.
