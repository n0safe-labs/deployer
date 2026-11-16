# Runbook — prod-profile handover E2E (SETUP-037)

`scripts/e2e/prod-handover.sh` boots the **prod** compose profile and drives the
real onboarding path: setup founds a swarm, schedules the API tier as swarm
services, hands the ingress over and exits. It is the closest thing to a fresh
VPS that runs without one.

## What it asserts

1. The wizard answers through the bootstrap ingress with `needsSetup`.
2. `POST /setup/trigger` is accepted and the run reaches `state: completed`.
3. The API is ready through the **swarm** ingress (`api.<host>/health/ready`),
   i.e. the handover actually swapped the route.
4. A concurrent/settled `POST /setup/trigger` after completion returns **409**
   (SETUP-002: no anonymous re-initialisation).
5. Force-restarting the BFF task leaves **exactly one** row in `"user"`
   (SETUP-001: a restart cannot mint a second known-password super-admin).

## Run it

```bash
scripts/e2e/prod-handover.sh --build      # build the six tier images (local)
scripts/e2e/prod-handover.sh --images     # pull the DEPLOYER_*_IMAGE refs
scripts/e2e/prod-handover.sh --keep       # leave the stack for inspection
scripts/e2e/prod-handover.sh --require    # a skip becomes a failure
```

Prerequisites: Docker with Compose v2 and a swarm-capable daemon. Nothing else.
Port 80 must be free (Traefik publishes it on `127.0.0.1`). The script creates
its own temporary `.env`, project name and swarm, and tears everything down
unless `--keep` is passed; it does not touch an existing swarm.

`--build` is the no-registry path. It cannot assert the install-to-dashboard
three-minute budget, because building six images dominates the run; that budget
belongs to the registry-backed variant (OPS-040).

## Skips

A missing daemon, Compose, curl or (in `--images` mode) an unset image variable
prints `SKIP <reason>` and exits 0, so a developer machine without Docker is not
a failure. `--require` turns those into exit 1; the CI job uses it.

## CI

`.github/workflows/ci.yml` has an opt-in `e2e-prod` job:

- it runs only on `workflow_dispatch` **and** when the `DEPLOYER_E2E_PROD`
  repository variable is `true`;
- it passes `--require --build`, so an enabled run either asserts the
  invariants or fails.

Enable it after the runner has enough disk for six image builds. It is not part
of the PR gate: a full build is several minutes and needs privileged Docker.

## Known gaps

- No registry-pinned digest run (OPS-004).
- No install-from-scratch timing assertion (OPS-040 harness).
- No Gitea fixture / "repo without Dockerfile" negative deploy (OPS-040).
- A single node, `managedWeb: api-only`; the dashboard handover is covered by
  the dev rehearsal and by `web` on a real install.
