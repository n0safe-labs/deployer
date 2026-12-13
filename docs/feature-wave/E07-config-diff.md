# E07 — config diff against what is running, with history and rollback (feature 2)

Worker B. Slot **0228 is unused**: no new schema, no migration. Everything
below reuses `config_revisions`, `ConfigHistoryService.diff/restore`,
`ConfigRevisionStore.latestFor`, and the runtime's existing
`redeployStatus` + sealed `releaseManifest` reads. No runtime files and no
`config-history/**` files were edited.

## (a) Stored config vs what is running, per key

`ServiceHistoryService.drift()` (BFF) now also returns, on the runtime leg:

- `keys: Array<{ key, state: 'added'|'removed'|'changed'|'unchanged'|'unknown', reason: string|null }>`
- `unknownReason: string|null`

Direction is **saved → running**, states only (values and hashes are never
emitted):

| state       | meaning                                                                    |
| ----------- | -------------------------------------------------------------------------- |
| `added`     | saved on the service row, absent from the sealed release, reported changed |
| `removed`   | in the sealed release, absent from the saved keys, reported changed        |
| `changed`   | in both, reported changed                                                  |
| `unchanged` | in both, not reported changed, change list not truncated                   |
| `unknown`   | the runtime does not report this key — never drawn as equal                |

Saved keys are the keys of the service row's stored
`environmentVariables` only (via `ScreenReadService.findService`); inherited
environment-layer keys are not compared. Sealed keys are the KEYS of
`deployment.releaseManifest.environmentVariables` of the deployment in
force (`redeployStatus.deployedDeploymentId` → `deployment.findById` via
`RuntimeReadsPort`) — one read also feeds the existing image row.

Degraded/refusal semantics (all become `unknown`, with `unknownReason` and
a per-row `reason`):

- no environment selected → every saved key `unknown`;
- runtime read fails → every saved key `unknown` (leg also `notChecked`);
- `needed === null` → every saved key `unknown` with the runtime's reason;
- no deployment in force, lookup failure, or no sealed manifest →
  every saved key `unknown` with that exact reason;
- sealed release does not contain a saved key the runtime does not report
  changed → that key `unknown`;
- `truncated` change list → unreported keys `unknown` (never `unchanged`),
  `unknownReason` says why; the list is never drawn as complete.

Sealed-only keys the runtime does **not** report as changed are excluded
(they belong to the environment layer); their count is appended to the
runtime leg's `reason`. Sealed-only keys the runtime **does** report are
`removed`.

The dashboard drift tab renders the groups in that order with counts,
hints, and the unknown reason per row and at the top of the panel.

## (b) Revision history, restore preview, rollback

Project tier (`packages/contracts/project/modules/config-repo` +
`apps/api/tier/project/src/modules/config-repo`, owned):

- New `restorePreview` procedure (`POST /config-repo/restore/preview`,
  input `{ revisionId }`): returns `targetRevisionId`,
  `currentRevisionId` (latest dashboard revision for the resource),
  `resourceType`/`resourceId`, field-level `changes` (current → target via
  the existing `ConfigHistoryService.diff`), the exact `keys` those changes
  name (`{ key, kind }`), and `skippedSecrets` (the target snapshot's
  redacted paths, via the existing `redactedPaths`). No effects. Git
  revisions are refused with the same typed error as restore; a missing
  revision keeps `ConfigRevisionMissing`. Access: `admin` on the owning
  project — the same level restore requires, since the preview is part of
  that write (controller declares exactly one `accessDeferred`).
- Existing `restore` result is extended additively with `changes` and
  `keys`, computed **before** the write, so a restore states what it made.

BFF (`packages/contracts/bff/modules/services.ts`, owned):

- New `restoreRevisionPreview` read
  (`GET /services/:serviceId/history/revisions/:revisionId/restore-preview`),
  passthrough guarded like `revisionDiff`/`restoreRevision`: the revision
  must belong to this service (`ServiceRevisionMissingError` otherwise).
- `restoreRevision` output extended additively with `changes`/`keys`.

Dashboard (owned paths only; no polling, no new deps, URL-state kept):

- `useRestorePreview(serviceId, revisionId)` hook + endpoint entry.
- Clicking “Restore this revision” opens the confirm dialog **with the
  preview inside**: exact added/removed/changed key lists, the field diff
  (`DiffView` over `revisionDiffLines`), and the skipped-secret paths.
  Confirm throws (dialog stays open) until the preview has loaded; a
  failed preview offers a retry and the restore cannot run blind.

## Out of scope / needs (not edited here)

- No runtime change: if a future worker wants added/removed computed
  server-side inside `redeployStatus`, that is a runtime-contract change
  this bundle forbids itself. The BFF composition above is complete
  against today's reads except for the degraded cases listed.
- `config-history/**` untouched by design: the preview is built from
  `diff` + `latestFor` + `redactedPaths` as exported today. No edit there
  was needed.

## Integration snippets for the primary

None required for shared files: no barrels, table-ownership, app modules,
or shell files were touched by this worker. (The BFF aggregate router in
`packages/contracts/bff/modules/services.ts` and the project router in
`packages/contracts/project/modules/config-repo/index.ts` are owned files
and already include `restoreRevisionPreview` / `restorePreview`.)

## Checks run

- `bun --bun vitest run src/modules/services/services/service-history.service.spec.ts`
  (in `apps/api/tier/bff`) — 22 passed, including the E07 classification
  matrix (added/removed/changed/unchanged/unknown, environment-layer
  exclusion, no-sealed, `needed:null`, truncated, no hash/value leakage)
  and restore-preview/restore passthrough.
- Project spec
  `config-repo.service.restore-preview.spec.ts` added, but the project
  tier's unit suite currently fails to load at baseline (`Cannot find
package '@/modules/service/services/env-secrets'` via `manifest-diff.ts`;
  the pre-existing `config-snapshot.spec.ts` and
  `config-repo.service.apply.spec.ts` fail the same way). Reported, not
  fixed here (secrets paths are another worker's).
- `bun check --no-script` per owned path and `bun fmt` on touched files —
  see the worker report for exact output and pre-existing-error deltas.
