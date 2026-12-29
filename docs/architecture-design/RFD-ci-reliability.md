# RFD-002 — CI reliability: a red check means a real regression

> **Date:** 2026-12-29
> **Status:** In review
> **Scope:** `apps/cli` installer preflight test isolation, the CI babysit procedure, and the flake-to-ticket handoff
> **Branch:** n/a (docs only)

## 1. Problem / who hurts / today's workaround

- **Problem:** a check goes red while the product is fine. On run
  `52422761083` (attempt 2, check `Verification / Tests and formatting`) the suite reported
  `Test Files 1 failed | 22 passed`, `Tests 1 failed | 157 passed`, and the one failure was
  `apps/cli/src/local/install/installer.spec.ts > install preflight > reports the shared ports check and a project
  container as installed` with `AssertionError: expected false to be true`. The same job was green on
  `rewrite-v3` at `e9442d3` the same morning, and the pull request under test changed only
  `.github/workflows/ci-infrastructure.yml`. The test builds the service with
  `env: { ...process.env, ...options.env }` (`apps/cli/src/local/install/installer.spec.ts:704`) and the service reads
  `this.options.env.HOSTNAME` and `DEPLOYER_*` (`apps/cli/src/local/install/install-preflight.ts:438`), so the
  runner's environment reaches a test that is meant to be pure.
- **Who hurts:** the owner, at the merge decision, and the pilot bot while babysitting: both have to read the log to
  tell a real regression from host noise, and both know the gate can go red for a reason that is not in the diff.
- **Today's workaround:** re-run the whole workflow and hope; or ignore a red check because "it is that test again".
  Both cost a decision the code should have made: a green rerun leaves no record of which check is unreliable, and an
  ignored red hides the next real regression behind the same habit.

## 2. Flow (max 5 steps)

1. A pull request push runs `ci`; one check finishes `failure`.
2. The babysitter reads the first real error, not the last log line, and compares it with the check's history for that
   check name.
3. First occurrence on this commit: one fix attempt. Same first error on a different commit or a re-run of an
   unchanged diff: the check is called flaky, named in the pull-request thread with its error line, and a ticket is
   opened with that evidence.
4. The owner sees one thread comment: check name, first real error, and whether the code or the environment is at
   fault.
5. The ticket lands on the epic's plan; the flaky check is fixed at its source, and the record of it stays in the
   ticket, not in a chat scroll.

## 3. States

| State | What the user sees | Exit |
| --- | --- | --- |
| Empty | No red check: nothing is posted, and no ticket is created | a check finishes `failure` |
| Loading | `CI babysit: reading <check> on <sha>` as one thread comment | the first real error is quoted |
| Error | `CI babysit: <check> failed for a real reason: <first real error>` plus the fix status | one fix attempt, then green or `needs-you` |
| Partial | `CI babysit: <check> looks flaky (<first real error>); evidence: <run> vs <run>` | ticket opened with both runs |
| Success | `CI babysit: <check> green after <sha>` | nothing else posted |

## 4. Copy

| Location | Exact string |
| --- | --- |
| thread comment, real failure | `CI babysit: <check> failed for a real reason: <first real error>` |
| thread comment, suspected flake | `CI babysit: <check> looks flaky (<first real error>); evidence: <run id> vs <run id>` |
| thread comment, fixed | `CI babysit: <check> green after <sha>` |
| opened ticket title | `ci: <check> is flaky — <first real error>` |
| opened ticket label set | `ticket`, `dx` |
| epic progress line | `Progress: <verified>/<total> verified` |

## 5. A11y

n/a — no UI surface (`apps/dashboard`, `packages/ui`) is touched; every string above is a GitHub comment or a CLI
output line, read by a screen reader through the same Markdown.

## 6. DX

- **Commands:** `bun check --no-script` (unchanged, the per-workspace gate);
  `bun --cwd apps/cli run test src/local/install/installer.spec.ts` (the failing spec, unchanged);
  `env HOSTNAME=ci-runner DEPLOYER_SETUP_HOST=runner.invalid bun --cwd apps/cli run test src/local/install/installer.spec.ts`
  (the same spec under a hostile environment).
- **Error messages:** a flaky verdict names the check, the first real error and both run ids; a real failure names the
  check and the fix attempt, and never guesses at a cause.
- **Time-to-first-success:** from a clean checkout, `bun install` then the single spec above; the spec runs in under a
  second and needs no Docker daemon.
- **Docs touched:** `docs/delivery/procedures/ci-flake.md` (new), `docs/delivery/BOT.md` (CI babysit row),
  `docs/delivery/automations/ci-babysit.md` (flake branch).

## 7. Reorg

- **Modules moved:** none
- **Seams:** the installer preflight keeps its dependency on `env` but the spec stops inheriting `process.env`; the one
  boundary this introduces is "a spec supplies every environment value the service reads", so a host value can no
  longer decide a unit test.
- **Dependency edges broken:** none

## 8. Tickets

- [ ] `apps/cli: stop the installer preflight spec inheriting process.env` — [dx] the spec passes under `HOSTNAME` and
  `DEPLOYER_*` pollution and fails loudly if the service reads a key the spec did not set · verify:
  `env HOSTNAME=ci-runner DEPLOYER_SETUP_HOST=runner.invalid bun --cwd apps/cli run test src/local/install/installer.spec.ts`
- [ ] `delivery: write the CI flake procedure` — [dx] `docs/delivery/procedures/ci-flake.md` exists and states the
  one-attempt rule, the flake evidence rule and the ticket title format · verify:
  `test -f docs/delivery/procedures/ci-flake.md && grep -q 'one fix attempt per commit' docs/delivery/procedures/ci-flake.md`
- [ ] `delivery: open a flaky-check ticket from the babysitter` — [dx] the babysitter's prompt opens one ticket with the
  title and label set of §4, and never opens a second for the same check name · verify:
  `grep -q 'looks flaky' docs/delivery/automations/ci-babysit.md`

## 9. Out of scope

- Any change to the primary runner, the fallback runner or the workflow that chooses between them.
- Reworking the `installer.spec.ts` assertions or the install preflight's behaviour.
- A retry action in CI: reruns stay a person's act, and this design never reruns a workflow by itself.
- Quarantine or skip labels on tests; a flaky check is fixed, not hidden.
- The `runtime-conformance-nightly` workflow and every other non-`ci` workflow.

## 10. Verification

- **Commands:**
  `env HOSTNAME=ci-runner DEPLOYER_SETUP_HOST=runner.invalid bun --cwd apps/cli run test src/local/install/installer.spec.ts`
  then `bun check --no-script` in `apps/cli`.
- **Manual checks:** read the thread comment on the pull request that first hit the flake: it names the check, the first
  real error and both run ids, and the opened ticket carries the same title format and the `ticket`, `dx` labels.
- **Done means:** the same spec passes under a hostile environment on a hosted runner, an identical first error on a
  second commit produces exactly one ticket, and no rerun happens without a person asking for it.
