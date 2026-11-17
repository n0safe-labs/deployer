# 01 — status tokens & environment label

## Done
- `statusTextClasses: Record<StatusTone,string>` added next to `statusToneClasses`; `StatStripItem` value span now uses it, dots keep `statusToneClasses` — `apps/web/src/components/dashboard/status.tsx`, `StatStrip.tsx` — toned figures are `text-status-*`, no solid `bg-` behind the number (01 F1).
- Reconnect banner uses `border-warning-border bg-warning-bg text-warning`, dot `bg-warning`, all detail lines `text-muted-foreground` — `freshness.tsx` — visible in light mode; the freshness `stale` dot dropped `bg-amber-400` for `bg-warning` (01 F3).
- `environmentLabel('')`/null returns `Undeclared` instead of `Production` — `env-badge.tsx` (01 F4 / 09-07).
- `StatusMeta` now carries `tone`; `statusToneFrom` derives from `statusMeta`, so `exited` is neutral in both dot and badge (was danger vs neutral). `suspect` mapped to `WARNING` (01 F2, 24 N-12).
- `StatusMetric` deleted plus its barrel export; `rg StatusMetric apps/web/src` had no consumer (01 F14).
- Barrel exports `statusTextClasses`; drops `StatusMetric` — `index.ts`.

## Skipped
- `preview` env hue (`text-primary` → `--mesh`) and collapsing `envToneClasses`/`envDotClasses` into one `ENV_META` — F4 remainder; needs `environment-view.tsx` + `graph-env.ts`, outside this slice.
- Deleting `statusToneFrom` / `statusToneClasses` — 18 call sites and `activity-feed.tsx`/`platform-status.tsx` are other slices; kept as thin wrappers over the one table.
- `ContainerStatusBadges`, `STATUS_VARIANT`, `TONE_DOT` collapse, `semantic-colour.ts` — wave 2 per 24.

## Risks
- `queued`/`pending`/`starting`/`restarting` dots change blue → amber because the table (not `statusToneFrom`) wins; verify no page relied on blue for "waiting".
- `statusToneClasses` remains exported; a caller can still paint a fill behind text. The new lint rule should ban `bg-status-*` on text-bearing nodes.
- `text-status-*` contrast on `--card` is proven by token tests; banner contrast now depends on `--warning*` pairs, which F1/24 note are marginal in light (`danger` 4.46).
