# 33 — Platform upgrade surface

The platform upgrade surface exposes the orchestrator's existing upgrade journal to the console.
It does **not** implement a second upgrade path. The orchestrator's coordinator owns the plan,
the operation id, image and version checks, the tier health gate and terminal states; the BFF only
adds the platform-operations gate, the explicit-confirmation rule and the screen's ordered steps.

## What the backend actually exposes

`@deployer/orchestrator-contracts` serves five upgrade procedures:

| Procedure | What it does |
| --- | --- |
| `upgradeStatus` | The latest journal row: status, current/target version, operation id, detail. |
| `upgradePlan` | Records a plan row. The coordinator resolves the target from its release configuration and returns a plan id plus the image map it was given. |
| `upgradeBegin` | Assigns an operation id to a plan. A repeated begin joins the same operation unless the run failed or was rolled back. |
| `upgradeApply` | Checks the running version and image presence, converges the tier through the provisioner, health-gates it, rolls the node agent and stamps `node_config`. |
| `upgradeRollback` | Marks the run `rolled_back` and asks the orchestrator's current environment to reconverge. |

The contract exposes **no plan lookup by id**, **no channel list**, **no changelog/release notes**
and **no upgrade event stream**. The console says so explicitly. It does not infer a changelog from
a version, and it does not invent a channel selector.

## The console flow

1. **Status** — `upgrade.status` reads the coordinator's latest row. The BFF renders the status
   enum as six canonical steps and adds warnings when the backend cannot support a claim (no image
   map, no running version, no stage history after failure).
2. **Plan** — `upgrade.plan` requires `confirm: true`. The BFF calls the coordinator with `{}`, so
   the target release and image source come from the orchestrator's own configuration, not from a
   browser field. A plan writes a journal row; it does not verify a backup, pull an image or change
   a container.
3. **Begin** — `upgrade.begin` requires `confirm: true` and the exact `planId` the plan returned.
   The BFF deliberately does **not** send `backupVerified`: the console has no proof of a backup,
   and claiming one would be false. The run stays at `planned` until the release/CLI path verifies
   one.
4. **Apply** — `upgrade.apply` requires `confirm: true` and the `operationId` that begin returned.
   It never accepts a target version, image or plan id from the client. The coordinator rejects an
   unknown operation, a running version that does not match the target, or a missing image.
5. **Rollback** — `upgrade.rollback` requires `confirm: true` and the operation id. See the
   limitations below before offering it as a full restore.

## Access and confirmation

Every procedure, including the status read, uses:

```ts
procedure(contract)
    .use(requireAuth())
    .use(requirePlatformRole(['superAdmin', 'admin', 'operator']))
    .use(accessDelegated(/* the orchestrator owns the upgrade rules */))
```

The BFF is the first gate; the orchestrator re-checks the plan/operation it receives. A viewer or
anonymous caller gets `403`/`401` before the service is reached.

Every mutation body defaults `confirm` to `false` in the contract **and** the BFF service refuses
`false` with `UpgradeConfirmationRequired` (`validation`). The console opens a confirmation dialog
naming the action, the plan or operation id, and the consequence. A form submit or replay without
the flag cannot start a plan, begin, apply or rollback.

## Safety rules

- **Ids, not versions.** Plan returns the plan id; begin returns the operation id. Apply and
  rollback forward only those ids. The coordinator validates them against its journal.
- **No console release resolution.** The BFF does not read a registry, verify a signed manifest or
  choose a channel. `upgradePlan({})` uses the orchestrator's `DEPLOYER_RELEASE_VERSION` and image
  source. If no target is configured the coordinator refuses with `UPGRADE_TARGET_UNKNOWN`.
- **No console backup claim.** Begin without `backupVerified` is honest: the run remains
  `planned`. A caller that has verified a backup must use the CLI/release path (or a future,
  explicit backend procedure that can actually prove it).
- **No image pull or orchestrator replacement.** Apply checks that the target images already exist
  and that the orchestrator already runs the target release. A mismatch fails the run with
  `UPGRADE_ORCHESTRATOR_VERSION_MISMATCH`; it does not work around it.
- **Terminal states are not papered over.** `succeeded` is terminal for apply. `failed` and
  `rolled_back` are shown as such. The coordinator overwrites the stage with the terminal status,
  so the console shows those steps as `unknown` instead of drawing a false progress bar.
- **No tight polling.** There is no stream. The page reads status on demand, rereads every five
  seconds only while a run is in flight, and never polls a terminal/failed run or a background tab.

## Failure and rollback semantics

A failed run's `detail` carries the coordinator's stable code (for example
`UPGRADE_IMAGE_MISSING`, `UPGRADE_TIER_UNHEALTHY`, `UPGRADE_AGENT_FAILED`). The console shows that
detail verbatim and keeps "Retry apply" available for the failed operation, because the coordinator
allows applying a non-succeeded operation again.

Rollback is **not** a full release restore in this contract. `upgradeRollback`:

- marks the journal `rolled_back`;
- calls the provisioner to reconverge using the orchestrator's **current** environment;
- writes `setup_state = setup_done` when it can.

It does not pull previous images, replace the orchestrator process, or restore the database. In the
supported CLI path, the CLI restores the previous orchestrator and images first, waits for it to
answer, and only then calls rollback. The console therefore offers rollback only after a failure and
its dialog says the image restore is the release/CLI path's job. A `rolled_back` run is terminal in
the console; starting another upgrade means creating a new plan.

## What the page shows

- current version, target version, operation id and the coordinator's detail;
- the six ordered steps, with `unknown` for a failed/rolled-back run;
- the plan the current browser session created: plan id, target, image source, image map and
  warnings;
- explicit panels for "No plan in this session" (because status has no plan lookup) and
  "Changelog and channels — not exposed";
- Begin/Apply/Retry apply/Rollback only when the backend contract supports the action.

## Tests

The BFF and dashboard suites use a fake orchestrator client and fake status transitions. Nothing
in the tests starts an upgrade or reaches a real coordinator. Coverage includes:

- plan rendering (images, warnings, ordered steps);
- confirmation refusal for every mutation;
- begin/apply/rollback payloads (ids only, never a version);
- an unknown plan id passed through to the coordinator's refusal;
- admin/operator access and refusal for a viewer/anonymous caller;
- failed, rolled-back and succeeded terminal states.

## Non-goals

- Release resolution, manifest signature/digest verification, image pull/build and orchestrator
  replacement. Those stay with `deployer upgrade` / the release pipeline.
- Changelog, channels, release notes and upgrade event streaming until the orchestrator contract
  exposes them.
- Automatic upgrades, scheduled upgrades and unattended retries.
- A second journal, a BFF-side lock or a client-side state machine that overrides the coordinator.
