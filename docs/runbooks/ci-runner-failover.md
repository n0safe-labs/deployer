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

The primary jobs carry `continue-on-error: true` on purpose. A job refused by the runner concludes `failure`, and a failed
job fails the reusable workflow that contains it — so without that flag a fully successful fallback would still leave the
run red. The refusal is visible in the step log and in the finalize job's message (`Blacksmith started=false …
fallback=failure`), never hidden: the flag moves the verdict to the finalize job, it does not suppress evidence.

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

Every job installs `@n0safe-labs/*` from GitHub Packages through `NODE_AUTH_TOKEN` (`PACKAGES_TOKEN`, a classic PAT with
`read:packages`). The npm registry there **always requires a token**, even for public packages — an anonymous request
returns `401 authentication token not provided`.

The packages are **public**, and that is what makes CI free. GitHub Free includes only 500 MB storage and 1 GB/month
transfer for private packages; past that, a `$0` spending limit turns downloads into `403 billing limit` on
`/download/`, while metadata reads still answer `200`. That combination is why a billing block looks like a token
problem. Public packages have no transfer cost. Public → private is impossible, so visibility is a one-way design
decision.

The `Public packages` job asserts visibility through the API for every package `bun.lock` pulls and names any that
drifted, with its settings link. It skips with a warning when `PACKAGES_TOKEN` is missing, because the REST package
endpoint needs `read:packages`.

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
