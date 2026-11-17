# Implementation wave 1 — rules for every agent

This wave implements the **truth/safety fixes (P0) plus the safe P1 pieces** from
`IMPLEMENTATION.md`. It deliberately does **not** do the route cut, redirects or
page deletions: those land in a later wave once this tree is green.

## Read first

1. `docs/audit-2026-10-25/IMPLEMENTATION.md` §Phase 0–1.
2. The audit report and proposal for your area (`01`–`50`).
3. `apps/web/AGENTS.md` and `apps/web/ARCHITECTURE.md`.

## Hard rules

1. **Own only the paths listed in your task.** Never edit another slice's files.
   If a fix needs a file you do not own, skip it and note it.
2. **No route changes.** Do not add/delete/move `page.tsx` routes, do not touch
   `route.info.ts` or `src/routes/index.ts`, do not run `dr:build`.
3. **No API changes.** Do not touch `apps/api/**`, `packages/contracts/**` or
   `packages/docker/**`. If a fix needs a contract, skip and note it.
4. **No new dependencies.** No new packages, no version bumps.
5. **No builds.** Do not run `next build`, the dev server, Playwright, or
   `tsc`/`turbo`. Type-check is run centrally after the wave. You may run
   `bun lint --no-script <files>` (non-type-aware) on files you touched.
6. **No commits.** Leave the worktree dirty.
7. Keep PPR frames, streaming, query keys and cache behaviour unchanged.
8. Preserve accessibility and `prefers-reduced-motion` behaviour; do not add
   colour-only signals.
9. Minimal diff. No opportunistic refactors, no reformatting whole files, no
   renames outside your task.
10. If you cannot complete an item safely, leave the code untouched, note why in
    your implementation note, and continue with the other items.

## Output

Write one note per task: `docs/audit-2026-10-25/impl/NN-<slug>.md`

```md
# NN — <area>

## Done
- <fix> — <files> — <one line of evidence>

## Skipped
- <item> — <why: needs API / route change / conflicts with another slice>

## Risks
- <what a reviewer should verify>
```

Keep it under 60 lines. Do not edit other notes.
