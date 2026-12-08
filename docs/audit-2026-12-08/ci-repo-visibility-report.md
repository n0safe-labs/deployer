# CI repository visibility and lockfile report — 2026-12-08

> **Update 2026-12-08 — resolved.** `n0safe-labs/.github` was audited end to end and made
> **PUBLIC**. The four verification slices call the reusable workflow again; the inline matrix is
> gone. See [Resolution](#resolution-2026-12-08) for the audit evidence, the workflow change and
> the verification commands.

## Answer in one line

**Yes for the “workflow was not found” error** — at the time of the failure, `n0safe-labs/deployer` was **public** and the reusable workflow lived in the **private** `n0safe-labs/.github` repository. A public repository cannot call a reusable workflow stored in a private repository.

**The runs examined here also failed earlier than the workflow lookup**, at `bun install --frozen-lockfile`, because the committed `bun.lock` then listed monorepo-only `vendor/*` workspaces and `vendor/` is git-ignored and absent from the checkout. That lockfile was replaced by the registry-mode one in `f9e25226c`.

## Visibility and access facts (from `gh`)

| Repository | Visibility | Default branch | `.github` Actions access |
|---|---|---|---|
| `n0safe-labs/deployer` | **PUBLIC** | `rewrite-v3` | n/a (public) |
| `n0safe-labs/.github` | **PUBLIC** (was PRIVATE) | `main` | n/a (public) |
| `n0safe-labs/agent-platform` | PRIVATE | `main` | `none` (but its run did resolve the org workflow) |
| `n0safe-labs/workspace` | PRIVATE | `main` | `none` |
| `n0safe-labs/bin-progress` | PRIVATE, **archived** | `main` | `none` |
| `n0safe-labs/bin-pkg-build` | **404 — repository does not exist under that name** | — | — |

Reusable workflow source confirmed on `main`:

```text
n0safe-labs/.github/.github/workflows/bun-ci.yml
on: workflow_call
```

It declares `on: workflow_call` and accepts the `scripts` input used by `deployer/.github/workflows/ci.yml`.

## Cause 1 — public caller, private reusable workflow

Before commit `af8c5b2b4`, `products/internal/deployer/.github/workflows/ci.yml` called:

```yaml
uses: n0safe-labs/.github/.github/workflows/bun-ci.yml@main
```

`deployer` is public; `.github` is private. GitHub returns **“workflow was not found”** for a public caller because private reusable workflows are only callable from private repositories in the same organization/enterprise. This is a visibility rule, not a typo in the path.

**Temporarily fixed in `af8c5b2b4`** by inlining the four verification legs in `ci.yml` with `oven-sh/setup-bun@v2`. The workflow no longer depended on cross-repository access.

Alternatives if the reusable workflow should be restored:
- make `n0safe-labs/.github` public (its workflows contain no secrets), **chosen** — see
  [Resolution](#resolution-2026-12-08), or
- make `deployer` private, or
- keep the inline jobs (the pre-resolution state).

The private `agent-platform` run `46447792040` shows the reusable workflow **was** resolved and executed (`Uses: n0safe-labs/.github/.github/workflows/bun-ci.yml@refs/heads/main`). The `access_level: none` API value did not block reusable workflows for that private repo; the public/private rule is the decisive one for deployer.

## Cause 2 — the committed lockfile is a linked-monorepo lockfile

The current deployer run `47955175564` (head `ceb4c6a4a`) fails at the **Install** step of `checks`, `build`, `tests`, `architecture`, and `hosted-setup-e2e`:

```text
error: the root package depends on workspace "@n0safe-labs/check-product"
(vendor/tooling/check-product), which is listed in bun.lock but not on disk
error: workspace "@deployer/auth" depends on workspace
"@n0safe-labs/config-eslint" (vendor/tooling/eslint), which is listed in
bun.lock but not on disk
...
```

Evidence in the repository:

- `bun.lock` contains `vendor/packages/*` and `vendor/tooling/*` workspace entries.
- `.gitignore` contains `vendor/` and explains it is created by `scripts/product.ts` and is monorepo-only.
- `git ls-files vendor` is empty; the public checkout has no `vendor/` directory.
- `package.json` lists `vendor/**` in `workspaces`, but Bun still refuses because the lockfile names absent workspaces.

This is **not** caused by private/public repository mixing. It is the documented split rule in `docs/ORG-SETUP.md` §7:

> The committed `bun.lock` of a product must be the registry-mode one (no `vendor/` entries): generate it from a clean clone after the first publish.

The local linked development install (`ws link on deployer`) rewrote the lockfile with vendor entries; the committed lockfile should have been the registry-mode one.

### Fix

Regenerate the public repo’s lockfile from a clean clone, with the org packages coming from GitHub Packages:

```bash
export NODE_AUTH_TOKEN="$(gh auth token)"   # needs read:packages
gh repo clone n0safe-labs/deployer /tmp/deployer-registry-lock -- --branch rewrite-v3
cd /tmp/deployer-registry-lock
rm -rf vendor
bun install                                  # not --frozen-lockfile
rg '"vendor/' bun.lock || echo "registry-mode lockfile"
git diff -- bun.lock
```

If the diff is limited to replacing `vendor/*` workspace entries with the published `@n0safe-labs/*` versions, copy that `bun.lock` into the deployer checkout, run `bun ci` there, and commit it. Do not keep the `--no-save` CI workaround: it hides the stale lockfile and freezes a lockfile nobody uses.

The same check applies to `agent-platform`: its failed run also reports missing `vendor/*` workspaces. For private products this is still a lockfile bug, just without the reusable-workflow problem.

## Other red jobs on the same run

These are separate from visibility and the lockfile; the workflow fixer agents are inspecting them:

| Job | Failure |
|---|---|
| `infra` | `Shell scripts` step failed; actionlint/shellcheck step is reachable |
| `secrets` | `gitleaks` step failed |
| `audit` | `bun audit --audit-level=high` failed |
| `nat-e2e` | NAT e2e step exited 1 |
| `terraform-provider` | **Passed** |
| `e2e-prod` | Skipped (opt-in) |

## Recommended order

1. Commit the registry-mode `bun.lock` for deployer (done in `f9e25226c`) and agent-platform.
2. Restore the four verification slices to the reusable workflow now that `.github` is public
   (done in this change): `bun-ci.yml@main`, `secrets: inherit`, real timeouts, and no comments
   inside `with.scripts`.
3. For private callers that should use the org prefabs, verify `.github` → Actions → General → Access is “Accessible from repositories in the organization”, and set `PACKAGES_TOKEN` for GitHub Packages.
4. Unarchive or remove `bin-progress`; its workflows cannot run while archived. Find the current name of the `bin-pkg-build` repository (local tooling path exists, remote 404).
5. Re-run the workflow fixers’ changes, then re-run CI on `rewrite-v3` and compare the Install step before/after the lockfile fix.

## Resolution (2026-12-08)

### Audit verdict: SAFE TO PUBLISH

`n0safe-labs/.github` holds only the org profile README and generic CI: three reusable workflows
(`bun-ci.yml`, `node-ci.yml`, `rust-ci.yml`), seven composite actions and a profile README — 14
files across 5 commits, no application code, deploy credentials, internal hostnames or customer
data. Evidence:

- `gitleaks` v8.30.1 (`detect --source . --redact` over all 5 commits, plus `--no-git` over the
  working tree): **no leaks found**.
- `gh api repos/n0safe-labs/.github/actions/secrets`: only the names `PACKAGES_TOKEN`,
  `TURBO_TOKEN` and `TURBO_TEAM`; values were not read. No Dependabot secrets, environments,
  deploy keys, webhooks, releases or workflow runs/artifacts exist.
- Both closed PR bodies and their (empty) comments/reviews were scanned: generic CI prose only.
- The only private-repo references are the names `shared` and `agent-platform` in
  `profile/README.md`, with their one-line descriptions; no endpoints, accounts or operational
  detail.
- Every workflow/action is generic toolchain, cache or changed-paths logic. The only token handling
  passes caller-provided secrets to `bun install`, with `|| github.token` fallback.

### Repository and CI changes

- `gh repo edit n0safe-labs/.github --visibility public
  --accept-visibility-change-consequences`; `gh repo view` now reports
  `{"visibility":"PUBLIC","isPrivate":false}`.
- Anonymous reads of `bun-ci.yml` and every referenced composite action return HTTP 200.
- `actions/permissions/access` now returns HTTP 422: *“Access policy only applies to internal and
  private repositories.”* This is expected — a public repository needs no access grant.
- `products/internal/deployer/.github/workflows/ci.yml`: the inline `verify` matrix is replaced by
  four jobs (`checks`, `build`, `tests`, `architecture`), each
  `uses: n0safe-labs/.github/.github/workflows/bun-ci.yml@main`, with the same script lists,
  `timeout-minutes` 30/45/45/30, `secrets: inherit`, and `needs: checks` on the three dependants.
  Comments were moved out of `with.scripts` because the reusable workflow treats every non-empty
  line as a script name. The `terraform`, `infra`, `secrets`, `hosted-setup-e2e`, `nat-e2e`,
  `e2e-prod` and `audit` jobs are unchanged from the inline commit.
- The registry-mode `bun.lock` fix from `f9e25226c` is untouched.

### Validation (local, nothing pushed)

- `actionlint 1.7.7 .github/workflows/ci.yml` → exit 0, no findings.
- YAML parse (`ruby -ryaml`) → 11 jobs, correct `uses`, `timeout-minutes`, `needs` and `secrets`.
- All 21 script entries in the four `with.scripts` blocks exist in `package.json`.
- `gh workflow view bun-ci.yml --repo n0safe-labs/.github` → workflow active, 0 runs.
- `gh run list` will show the four job names after the next push; the local edit is not visible to
  Actions until then (no push was made).

### Remaining notes

- Fork PRs: `n0safe-labs/deployer` allows forking, GitHub does not pass secrets to fork PRs, and the
  `@n0safe-labs/*` packages are private, so `bun install` will fail on a fork PR. The inline CI had
  the same limitation; this change does not introduce it.
- `@main` is mutable. Pin the reusable workflow and its actions to commit SHAs if the deployer must
  not follow org CI changes automatically.
- `n0safe-labs/.github` README still says the workflows are readable by org repositories only; that
  section is now stale. `profile/README.md` links to the private `shared` and `agent-platform`
  repositories, which now 404 for anonymous readers.

## Evidence commands

```text
gh repo list n0safe-labs --json name,visibility,isPrivate,defaultBranchRef
gh api repos/n0safe-labs/deployer --jq '{private,visibility,default_branch}'
gh api repos/n0safe-labs/.github --jq '{private,visibility,default_branch}'
gh api repos/n0safe-labs/.github/actions/permissions/access
gh run list -R n0safe-labs/deployer --limit 12
gh run view 47955175564 -R n0safe-labs/deployer --json jobs,status,conclusion
gh run view 47954831470 -R n0safe-labs/deployer --log-failed
```
