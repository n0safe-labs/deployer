# Runbook — multi-worktree PR wave

This runbook describes how a large feature wave (for example the J-wave, 100
features across ten bundles) is delivered in parallel without letting worktrees
push to the integration branch or merge each other's PRs. The roadmap for the
current wave is [`docs/feature-wave/J00-roadmap.md`](../feature-wave/J00-roadmap.md)
and its live state is tracked in
[`docs/feature-wave/J00-integration-ledger.md`](../feature-wave/J00-integration-ledger.md).
General docs rules live in [`docs-governance.md`](../docs-governance.md).

## Branch model

- Integration branch: **`jwave`**, cut from `origin/rewrite-v3`.
- Every bundle gets its own branch and worktree cut from `jwave`
  (`../j01` … `../j10` in the J-wave). Each bundle is owned by one
  `worktree-manager`.
- A `worktree-manager` implements, validates, commits and pushes only its own
  branch, then opens a PR **against `jwave`**:
  `gh pr create --base jwave --head <branch> ...`.
- Managers never push directly to `jwave` or `rewrite-v3` and never merge PRs
  (not even their own). They may split work across nested `explore` and
  `general` workers inside their own worktree.
- Overlapping files across worktrees are expected; they are resolved through the
  PR workflow, not by blocking parallel work.

## Roles

| Role                          | Responsibility                                                                                                                                                                                                      | Allowed to push / merge                                             |
| ----------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------- |
| Primary (program manager)     | Create `jwave` from `origin/rewrite-v3`, create worktrees, maintain roadmap/ledger, run full gates on `jwave`, open and merge the final wave PR to `rewrite-v3`.                                                    | Pushes `jwave` and the final wave branch; merges the final wave PR. |
| `worktree-manager`            | One per bundle/worktree. Implement, validate, commit, push its branch, open its PR against `jwave`. Dispatch `explore`/`general` workers for its bundle.                                                            | Pushes only its own branch; never merges.                           |
| `pr-watcher-manager`          | Poll PR checks and mergeability for all wave PRs; merge green PRs into `jwave`; dispatch `pr-conflict-fixer` workers with the full conflicting PR list, branches, diffs and merge-base context.                     | Merges green PRs into `jwave`; never edits feature code.            |
| `pr-conflict-fixer`           | Resolve overlapping files/conflicts in a dedicated worktree/branch after collecting both sides' diffs, commits and intended behavior. Validate, commit, push, record resolution rationale in the PR/commit message. | Pushes only the conflict-fix branch.                                |
| `explore` / `general` workers | Nested workers launched by a manager for read-only audits (`explore`) or implementation/tests/fixes (`general`) inside that manager's worktree.                                                                     | Do not commit, push or merge.                                       |

## Conflict triage

The helper [`scripts/pr-conflict-triage.ts`](../../scripts/pr-conflict-triage.ts)
triages overlapping files and conflicting PRs (deterministic pair/hot-file
report plus `--json`), feeding the `pr-watcher-manager` and
`pr-conflict-fixer`. A conflict fixer must not guess silently: it collects the
other PRs' diffs, branch commits and intended behavior before editing,
refactoring or deleting. Shared generated or integration files are kept minimal
by managers and documented for the watcher in the PR description and
`docs/feature-wave/J00-integration-ledger.md`.

## Validation rules

- Targeted workspace checks only: `bun run lint`, `bun run type-check`,
  targeted `vitest`, and `bun fmt <files>` for formatting.
- No raw `tsc`, `eslint`, `bunx tsc` or `npx tsc`; the workspace scripts carry
  the right memory flags and config.
- No root build, `turbo` or `bun install` inside managers; the host memory
  budget only allows one targeted workspace validation at a time.
- No new dependencies unless an existing catalog entry covers the need; no
  hand edits to generated artifacts.
- Do not overwrite unrelated work. If a shared generated or integration file
  must change, keep the diff minimal and document it for the watcher.
- The primary runs the full gates on the integrated `jwave` branch before
  opening/merging the final PR to `rewrite-v3`.

## CI and docs gates

`.github/workflows/ci.yml` runs the root script checks and tests listed under
`checks.scripts` (each entry must exist in root `package.json` scripts), plus
the docs gates, `format:check`, and the test ratchet (`check:test-ratchet`).
The `bun run <script>` references in the workflow must also resolve to root
`package.json` scripts. `bun run check:ci-workflow-docs` verifies this runbook,
its required links/tokens, and the workflow references.

## Commands

```bash
# Cut the integration branch and worktrees (primary)
git fetch origin rewrite-v3
git checkout -B jwave origin/rewrite-v3
git worktree add ../j01 -b j01-runtime-data jwave
git worktree add ../j10 -b j10-docs-dx jwave

# Open a bundle PR against the integration branch (worktree-manager)
gh pr create --base jwave --head j10-docs-dx --title "feat(j10): ..." --body "..."

# Triage overlapping files / conflicting PRs
bun --bun scripts/pr-conflict-triage.ts

# Targeted validation in a worktree (one workspace at a time)
bun run lint
bun run type-check
bun fmt <files>

# Workflow/docs gate (root)
bun run check:ci-workflow-docs
bun run check:ci-workflow-docs:test

# Final wave PR (primary, after full gates on jwave)
gh pr create --base rewrite-v3 --head jwave --title "feat: J-wave" --body "..."
```
