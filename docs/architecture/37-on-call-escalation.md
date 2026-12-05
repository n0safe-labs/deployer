# On-call schedules and escalation policies

> **Status:** implemented on `rewrite-v3`; the dashboard route is `/settings/on-call`.
> **Scope:** `apps/api/shared/src/core/modules/notifications/on-call/**`, the
> `on_call_*` / `notification_escalation_*` tables, the BFF `onCall` contract, and the
> notification worker that runs beside the dispatcher.

## What this adds

Before this change, a notification incident paged the channels that were configured
for the event and then stopped. Nothing knew who was on call, and nothing repeated a
page when nobody acknowledged it. This page adds:

| Piece                                          | Where                                                                                             |
| ---------------------------------------------- | ------------------------------------------------------------------------------------------------- |
| Weekly schedules, members and overrides        | `on_call_schedules`, `on_call_schedule_members`, `on_call_overrides`                              |
| Policy, ordered steps, repeat policy           | `notification_escalation_policies`, `notification_escalation_steps`                               |
| Per-incident state and bounded attempt history | `notification_incident_escalations`, `notification_escalation_events`                             |
| Rotation arithmetic (pure)                     | `apps/api/shared/src/core/modules/notifications/on-call/on-call.ts`                               |
| Timing arithmetic (pure)                       | `.../on-call/escalation-plan.ts`                                                                  |
| Worker                                         | `NotificationEscalation` (`.../on-call/escalation.service.ts`), provided by `NotificationsModule` |
| BFF/UI                                         | `OnCallModule`, `onCallContract`, `/settings/on-call`                                             |

The worker uses the existing `NotificationDispatcher`, `ChannelAdapterRegistry` and
channel rows. It does not add a transport: explicit channels go through
`NotificationDispatcher.deliverToChannel`, and people are pushed through the same
`push` adapter identity registers.

All seven tables are registered under the `identity` owner in
`packages/nest/schema/src/ownership/table-ownership.ts`, beside the notification
channel/incident/delivery tables. Identity hosts the worker; the BFF writes only the
acknowledgement/recovery stop columns, as it already does for the incident ledger.

## Schedule semantics

A schedule is **one weekly rotation** in **one IANA timezone**:

- `members` is ordered. `position` is the week order.
- `rotation_anchor` is a local calendar date (`YYYY-MM-DD`). It is the first day of
  the first member's week. If the anchor is not the handoff weekday, the week that
  contains it is used.
- The handoff is `handoff_weekday` (0 = Sunday … 6 = Saturday) at `handoff_time`
  (`HH:mm`), both **local wall-clock values in `timezone`**.
- The member on call is `weeks since the anchor week % members.length`.
- A disabled schedule resolves nobody. Its policies still deliver to explicit
  channels and explicit users.

The arithmetic is evaluated from the local calendar, not from UTC: a handoff at
09:00 `America/New_York` is 14:00Z before DST and 13:00Z after it. That is the
documented behavior and is covered by a fake-clock test. A handoff that falls in the
spring-forward gap is resolved by the same offset iteration and lands on the first
representable instant after the gap; the schedule never silently moves the wall
clock.

## Overrides

An override is a half-open interval `[starts_at, ends_at)` naming one user. It wins
over the rotation for its whole interval. If two overrides are active, the one with
the later start wins; ties go to the later `created_at`, then id. Overrides are not
checked against the member list: an operator may bring in somebody who is not in the
rotation. The server validates `starts_at < ends_at` and that the user and schedule
exist.

The response carries `source: 'override' | 'rotation'`, `since` and `until`, so a
screen can explain a handoff without re-running the rule.

## Policy semantics

A policy has ordered steps and one repeat policy:

- `after_minutes` is measured from the **start of the current cycle**, not from the
  previous step. Cycle 0 starts when the incident opens; a repeat cycle starts when
  the policy says it does. A delayed worker therefore does not shift every later
  step, it catches one overdue step per pass.
- **Targets**: `channel_ids` are channels the step sends to; `user_ids` are people
  pushed through the `push` adapter. If `user_ids` is empty, the step pages the
  policy schedule's **current on-call member**. If both are empty and the policy has
  no schedule, the attempt is recorded as `no_target`; nothing is invented.
- `repeat_count` is the number of **extra** passes through all steps (0 = one pass).
  `repeat_after_minutes` is the delay after the last step's scheduled time before
  the next cycle starts.
- Only the policy with `is_default = true` (and `enabled = true`) is applied to a new
  incident. At most one row can be the default; the partial unique index enforces it.
  A deployment with no default policy still notifies channels normally and simply has
  no escalation.

The step validation rejects decreasing delays, unknown channels or users, an enabled
policy with no steps, and a targetless step on a policy without a schedule.

## Escalation lifecycle

1. **Anchor.** The worker lists open `notification_incidents` rows. Rows are per
   `(channel, resource)`; the oldest open row for a resource is the campaign anchor.
   One escalation row is created per anchor (`notification_incident_escalations`,
   unique on the anchor id).
2. **State.** The row records `active`, `cycle`, `cycle_started_at`, `next_due_at`,
   `last_dispatched_at` and the terminal fields `acknowledged_at/by`, `resolved_at`,
   `stopped_at/stop_reason`.
3. **Step claim.** Before sending, the worker inserts the attempt row with status
   `delivering`. The unique key `(escalation_id, step_id, cycle)` is the dedupe. A
   second worker loses the insert and sends nothing. This is **at-most-once** per
   step and documented as such: a crash after the claim can lose that step, never
   duplicate it.
4. **Delivery.** Targets are delivered independently (`concurrency: 4`). One missing
   or failing channel does not stop the user page in the same step. The attempt is
   finished as `delivered`, `partial`, `failed` or `no_target`, with a bounded error
   string.
5. **Acknowledgement.** The BFF's incident acknowledgement writes
   `notification_escalations` to `acknowledged` for the resource in the same request
   as the audit row. The worker reads the state on its next pass, so no later step
   fires after an acknowledgement.
6. **Recovery.** The BFF close path resolves the escalation rows for the resource.
   Independently, the worker treats a resolved anchor incident as recovery and
   resolves the state; a dispatcher recovery event therefore stops future steps even
   without the UI close action.
7. **Stop conditions.** Deleted/disabled policy and a resolved incident stop the
   escalation. Acknowledge records the person; resolved keeps that record and adds
   `resolved_at`.

The attempt history is bounded twice: reads cap at 100 newest events, and each
worker pass deletes events older than 30 days. The table is diagnostic; the incident
and escalation state are the durable facts.

## Where the worker runs

`NotificationsModule` provides the worker beside the outbox consumer. Today identity
is the process that imports that module: it hosts the notification consumer and owns
the `push` adapter, so a user-directed page works there. The BFF builds its own
`OnCallRepository` over the global database for the screen and writes the
acknowledgement/resolution state, but it deliberately does **not** import
`NotificationsModule` (that would register the consumer and the worker a second time).

The worker is idempotent across replicas through the unique claim index. It is not
leader-elected; two replicas can both run the poll, and exactly one wins each step.

## Limitations and gaps

- **One default policy for the whole platform.** Policies are not project-scoped;
  notification incidents are platform-wide. Per-project routing is a follow-up.
- **Explicit user ids are not foreign keys.** `notification_escalation_steps.user_ids`
  is JSONB, so deleting a user does not cascade the step. The service rejects unknown
  users at write time; a later deletion leaves an id that the adapter reports as a
  missing push target.
- **At-most-once delivery.** A claimed step is not retried after a crash. This is the
  price of never double-paging; a future lease/retry policy would need an explicit
  operator choice.
- **No navigation link yet.** The page exists at `/settings/on-call` and the BFF
  exposes the read, but the rail/command menu and the user-WIP inbox/alerts pages
  were not edited. Operators reach the page by URL until a link is added by the owner
  of those screens.
- **A push-only step needs identity.** If the worker runs in a process where identity
  has not registered the `push` adapter, the attempt is recorded as `failed` with
  "no push adapter registered in this process". It is visible in the history, not a
  silent success.
- **No channel configured.** A step with no channel and no schedule resolves
  `no_target`; a step naming a deleted channel records `failed` with the channel id.
  Neither throws and neither suppresses the other targets in the step.

## Tests

`on-call.spec.ts` and `escalation.service.spec.ts` use a fixed clock and a fake
repository:

- rotation boundary before/after the local handoff, weekly rotation and DST;
- an active override, an expired override and the override reason;
- step timing at absolute `afterMinutes`, repeat cycles and exhaustion;
- acknowledgement stops the remaining steps;
- recovery resolves the state and stops future steps;
- a second reconcile pass does not duplicate a step;
- a missing channel is recorded without throwing;
- one failed channel does not suppress a successful user page;
- a targetless step with no schedule is `no_target`.
