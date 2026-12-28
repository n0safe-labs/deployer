# CI runner failover

`ci.yml` asks for Blacksmith first and falls back to GitHub-hosted runners in the same commit. The fallback is not a
second pipeline: each domain workflow (`ci-verification`, `ci-build`, `ci-infrastructure`, `ci-security`, `ci-e2e`) runs
the same command twice, once per runner family.

## The contract

Every runner-backed job calls a composite action that writes `execution_started=true` as its **first** step and exports
`result=success|failure` from its step outcomes at the end.

| what happened | `execution_started` | `result` | what the finalize job does |
| --- | --- | --- | --- |
| Blacksmith refused the job (paused, spend limit, no capacity at allocation) | empty | — | runs the fallback on `ubuntu-latest` |
| Blacksmith ran, commands passed | `true` | `success` | nothing; reports pass |
| Blacksmith ran, a command failed | `true` | `failure` | nothing; reports failure (no retry, no masking) |
| Blacksmith never picked the job up (queued) | empty | — | **nothing** — see the boundary below |

`<domain> / Runner / Startup fallback and final status` is the only job that decides the domain's result. It reads the
primary job's outputs, runs the fallback when the primary never started, and fails when neither path produced a success.
When the fallback runs, its step names start with `Fallback /` so the log says which runner did the work.

## Boundary

A job that is provisioned but never picks up work stays queued; no workflow can time out a queue it is not running in.
Blacksmith's spend-limit block fails the job at setup, which is the case covered here. A queued job shows up as a stuck
run, not as a failed one — treat a run with no progress for 15 minutes as this case.

## Drill

Prove the fallback still works without waiting for an outage. On a throwaway branch, skip one primary job:

    # ci-verification.yml, job `checks`
    if: false

A skipped primary produces empty `execution_started`, which is the same signal a refused job produces. Expected:

- `Verification / Static checks` shows as skipped;
- `Verification / Runner / Startup fallback and final status` runs `Fallback / …` and passes;
- the run is green.

This drills the fallback path (checkout, packages, commands) but not GitHub's allocation failure itself. The real
trigger is Blacksmith refusing at setup, which the spend-limit pause produces.

Do not drill with an unknown runner label: a label nobody serves leaves the job queued, and a queued job never triggers
the fallback (see the boundary above). Revert the probe afterwards; never merge it.

## Org packages

Every job installs `@n0safe-labs/*` from GitHub Packages. They are **public packages**, so reads are anonymous:
`.npmrc` carries the scope registry and no `_authToken`, and no `PACKAGES_TOKEN` is needed to install.

Why public: GitHub Free includes only 500 MB storage and **1 GB/month transfer** for private packages. Private packages
therefore bill, and a `$0` spending limit turns the overage into a hard `403 billing limit` on `/download/` — while
metadata reads still answer `200`, which makes it look like a token problem. Public packages are free and unlimited. The
one-way door is deliberate: public → private is impossible, so treat a new package's visibility as a design decision.

The `Public packages` job downloads every `@n0safe-labs` tarball named in `bun.lock` **anonymously** before anything else
and names each package that is still private with its settings link. That is the checklist; there is nothing to guess.

If one package must stay private, add a classic PAT with `read:packages` as `PACKAGES_TOKEN`, re-add
`//npm.pkg.github.com/:_authToken=${NODE_AUTH_TOKEN}` to `.npmrc`, and accept that its downloads bill again.

Both runner families restore `~/.bun/install/cache` through `actions/cache@v4` with a lockfile-derived key, so one
successful install anywhere populates the cache the other family reads. A cold cache is therefore a first-install
problem, not a per-runner one.

## E2E

E2E suites run on GitHub-hosted runners only, in parallel with everything else, and each suite builds what it needs
(`pretest`, `--filter=<app>` or a Docker image build). `needs: build` was removed: it serialised the heaviest domain
behind a job whose filesystem it cannot read.

## Tuning

- `timeout-minutes` on a primary job starts when the job starts, so it never covers queue time.
- Fallbacks run sequentially inside one finalize job per domain; keep each suite's `timeout-minutes` short enough that a
  single domain cannot eat the run's budget.
- Turbo's remote cache is shared and stays enabled wherever the action passes `TURBO_TOKEN`. The verification fallback
  skips only the local `.turbo-cache` archive, which is built on the runner and is not portable across runner families.
