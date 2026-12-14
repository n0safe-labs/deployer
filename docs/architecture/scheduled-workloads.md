# Scheduled workloads

A service can run a command on a clock: a backup, a cleanup, a report. A schedule is
configuration of a workload the runtime already executes, so it lives in `svc-runtime`
beside the deployment that owns the image. There is no BFF surface yet.

| Piece | Where |
|---|---|
| Tables `service_schedules`, `service_schedule_runs` | `packages/schema/src/global/runtime/schedule.ts` |
| Cron/interval parsing, due check, overlap decision | `packages/capabilities/src/schedule/schedule.ts` (pure, tested) |
| Contract | `packages/contracts/runtime/modules/schedule` |
| Repository, executor, runner, tick, API | `apps/api/tier/runtime/src/modules/schedules` |

## What a run is

A one-shot container of the service's **most recent successful deployment image**, with
`restart: no`, the workload's network, environment (`resolveBuildInputs`, so a
`build`-scoped key never reaches it) and mounts. No host port is published unless the
service declares one. The container is always removed, and the run row records
`started_at`, `finished_at`, `exit_code`, `container_id` and the error sentence.

Resolution goes through the deploy path's own functions —
`applySettingsToSavedService`, `resolveDeploymentRequest`,
`RuntimeConfigurationAccessorService`, `resolveBuildInputs` — so a schedule cannot drift
from what the service deploys.

## Scheduling rules

- **Cron subset:** 5 fields (minute, hour, day-of-month, month, day-of-week 0–7). `*`,
  numbers, lists, ranges, steps. Names (`MON`), `?`, `L`, `W`, `#`, six fields and
  `@macros` are refused with the field named. Day-of-month and day-of-week follow the
  classic OR rule when both restrict.
- **Interval:** `30s`, `15m`, `6h`, `1d`. Next run = anchor + duration (no backfill: one
  catch-up per tick).
- **Anchor:** the newest run row's `created_at`. A skipped occurrence consumes its slot,
  so a disabled or overlap-skipped schedule is not re-decided every tick.
- **Overlap** (`skip` | `allow` | `replace`): a run older than `ttl_seconds` is dead — the
  tick settles it as `failed` and the occurrence is not blocked.
- **Timeout / TTL:** `timeout_seconds` kills one attempt; `ttl_seconds` bounds all retries.

## The tick

Every 30s, on the leader only:

1. The node gate reads `node_config` (`setup_done`); an unconfigured node runs nothing.
2. The lease is `ControlPlaneLeaderService` (a Postgres advisory lock), so two replicas
   cannot both run the clock.
3. Due schedules are decided by `planScheduleTick`; each `run`/`replace` claims a run row
   and hands it to the Effect host, so the tick never blocks on a job.

`run-now` (session) and `trigger` (signed system actor) go through the same executor on
the replica that received the call; overlap still applies, and a manual run does not move
the cron anchor.
