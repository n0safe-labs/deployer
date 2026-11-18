# Wave 2 — implementation rules (isolated worktree)

The target is `REDESIGN.md`: 79 → 52 pages, the contracts the deferred items
need, and the capabilities in `NEW-FEATURES.md`. This batch does the **route cut**
and the **contracts**; capabilities follow on the resulting tree.

## Hard rules

1. Own only your listed paths. Never edit another area's files.
2. Route changes are allowed **only** for route-cut tasks. Do not run `dr:build`;
   the coordinator runs it once after the cut.
3. API/contract changes are allowed **only** for contract tasks, and only in the
   modules named in the task.
4. No new dependencies. Do not edit `vendor/**` (generated, gitignored).
5. Do not run builds, `tsc`, tests or `dr:build`. The coordinator runs them.
6. No commits. Leave the worktree dirty.
7. Every deleted route will get a 308 from the coordinator; do not add redirects
   yourself (they land in one file after the cut).
8. When you delete a route, remove its `route.info.ts`, its page/layout, its local
   `_components` and any test that only covers it. Keep shared components used by
   surviving routes.
9. Update links inside your own area to the new route. Cross-area links are fixed
   centrally from compiler errors.
10. If a move/rename is needed, use `git mv` where possible to preserve history.

## Output

Write one note: `docs/audit-2026-10-25/impl2/NN-<slug>.md` with: paths deleted,
paths created/moved, links updated, what you could not do, and what the
coordinator must fix (route generation, redirect, cross-area link).

Keep it under 50 lines.
