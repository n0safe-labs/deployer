# 28 — Mesh pulse presence truth

## Done
- Missing heartbeat is `unknown`, never `live` — `mesh-pulse-model.ts` — no path returns `live` without a parsed `lastSeenAt`/`lastHeartbeatAt`.
- One stale threshold — `mesh-pulse-model.ts` — `NODE_STALE_MS = 5 * 60 * 1000` is the only value compared; `NODE_STALE_AFTER_MS` is a deprecated alias so existing imports keep working.
- Scheduling split from presence — `mesh-pulse-model.ts` — `NodeHealth.scheduling: 'schedulable' | 'drained' | 'paused'`; drain/pause no longer return `down`. Recent heartbeat + drain is `evidence: 'live'` + `scheduling: 'drained'`.
- UI shows both facts — `MeshPulse.tsx` — presence label stays; an always-visible `Drained`/`Paused` tag renders beside it and the tooltip reason names the scheduling state. Props (`className`, `loading`) and rendering structure unchanged.
- Time formatting — `mesh-pulse-model.ts` — no shared relative formatter is importable without route-local coupling (`formatRelative` lives under `app/dashboard/projects/_utils`); `formatAgo` stays the single exported helper.
- Verified — `bun lint --no-script` on both files: 0 errors (2 pre-existing `import/order` warnings at `MeshPulse.tsx:7-8`).

## Skipped
- `app/dashboard/_utils/platform-verdict.ts` still owns a 10-minute `NODE_STALE_MS` and counts a missing timestamp as live — outside this slice's owned paths. The CC-02 slice should import `NODE_STALE_MS` + `deriveNodeHealth` from `components/dashboard/mesh-pulse-model`.
- `src/components/dashboard/__tests__/models.test.ts:40-47` (not owned here) still asserts `availability: 'drain'` ⇒ `down`, so that one case now fails by design. Update it to expect `evidence: 'live'` (or `'unknown'` when no heartbeat) plus `scheduling: 'drained'`.

## Risks
- Model test state after this change: 1 failed / 11 passed, and the failure is the old drain assertion above.
- `NODE_STALE_AFTER_MS` is a compatibility alias; delete it once the test and other importers move to `NODE_STALE_MS`.
- Other node surfaces still use `nodes/_utils/node-presence.ts` with a 24 h stale window; merging that vocabulary remains N-06 work.
