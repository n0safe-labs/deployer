# 28 — Platform audit log

The platform audit log answers one question: **what privileged change did the platform perform, and
can we prove the record was not rewritten afterwards?** It is separate from the access audit
(`/access/audit`, `auth_audit_events`): that one records authentication and authorization events
(sign-in, role check, step-up). This one records mutations of platform state.

## The table

`platform_audit_events` (global Postgres, migration
`20261203150000_0074_platform_audit_events`):

| Column                          | Meaning                                               |
| ------------------------------- | ----------------------------------------------------- |
| `id`                            | insertion order; the chain and the keyset cursor      |
| `occurred_at`                   | the instant fixed by the writer, covered by the hash  |
| `actor_user_id` / `actor_label` | the account, or null/`System` for a system event      |
| `action`                        | stable label (`service.create`, `deploy.rollback`, …) |
| `resource_type` / `resource_id` | what changed                                          |
| `project_id` / `service_id`     | captured values, not foreign keys                     |
| `summary`                       | one safe sentence                                     |
| `metadata`                      | allowlisted: method, path, status, changed key NAMES  |
| `ip` / `user_agent`             | the session's recorded values                         |
| `prev_hash` / `hash`            | the chain                                             |

No foreign keys, by design: deleting a project or an account must not cascade through, or rewrite,
the record of what happened to it.

## The chain

`hash = SHA-256(JSON.stringify([version, occurredAt, actor, action, resource, ids, summary,
canonicalMetadata, ip, userAgent, prevHash]))`. The field order is positional, and the metadata is
sorted/deduplicated, so two writers cannot disagree about the canonical form.

Appends are serialized with `pg_advisory_xact_lock(hashtext('platform_audit_events'))` inside the
insert transaction. That makes "the previous hash" have exactly one answer under concurrency; two
simultaneous inserts cannot fork the chain.

`audit.verify` walks a window in id order, checks each row's own hash first (an edited row), then its
`prev_hash` against the row before it (a deleted or inserted row). It reports the **first** event
that does not verify, with `hash-mismatch`, `prev-hash-mismatch` or `missing-chain-start`.

## Who writes

There is one writer: `PlatformAuditService` in the BFF. A central oRPC handler interceptor records
every mutating HTTP request with the method, route and status; the mapper turns the route into an
action and takes resource ids from the path or the response. The interceptor resolves the actor
through the same `SessionResolver` the procedure's `requireAuth()` uses.

Two operations depend on the validated body and are recorded by their controller instead, with the
interceptor skipping those paths so nothing is written twice:

- environment-variable create/update (the variable KEY only; a delete has only the variable id);
- release trigger (the service id is in the body; the new release id is in the response).

Covered today: service create/update/delete and settings/build/manifest/restore/deploy-hook,
environment variables, schedules, runtime save/scale/restart/preview sleep-wake, release
trigger/cancel/retry/rollback/promote/approve/reject/preview/queue replay, approvals, groups and
group dependencies/environments/settings, projects and project domains/resource config, access
users/roles/invitations/keys, setup initialization/mesh/handover, node and platform settings,
registries, and any other mutating route through the honest `<resource>.mutation` fallback.

Reads, previews, probes, file downloads, terminal input and per-user inbox bookkeeping are not
recorded.

## Who reads

`audit.list` and `audit.verify` require `audit:read`, declared with `accessRequired`. The console
page is `/audit` (rail item "Audit"); it lists with keyset pagination, opens a detail sheet with the
safe metadata and hashes, and has a "Verify chain" action.

## Export

`audit.export` is a platform-admin action (`superAdmin`/`admin`) over the same filters as the list.
It renders the oldest-first window as **NDJSON** or **CSV** and returns the file with a manifest:

- `format`, `generatedAt`;
- the filters actually applied (blank filters omitted);
- `count`, `truncated`;
- the first and last `{ id, hash }` in the file.

The row shape is the list's safe event shape, including `prevHash` and `hash`, so an offline
verifier can re-walk the exported window. CSV uses RFC 4180 quoting (a comma, quote or newline in a
summary is quoted, embedded quotes are doubled) and starts with a header row. NDJSON writes one
event per line. The endpoint caps the export at 10,000 rows; `truncated: true` says the file is not
the whole filtered window. The console's "Export NDJSON" button uses the filters currently in the
URL and downloads the file; no export mutates the log.

## Retention and checkpoints

Retention is opt-in through `PLATFORM_AUDIT_RETENTION_DAYS` (unset = disabled;
valid range 7–3650 days). The value is read per request, so an operator sees a
change without restarting, and an invalid value is reported as a
`configurationError` rather than stopping the recorder.

`audit.retention` returns the policy, the current cutoff, the event count, the
oldest/newest retained boundary and the checkpoint count/latest checkpoint.
It requires `audit:read`.

`audit.prune` deletes an id-ordered **prefix** of events strictly older than the
cutoff. It keeps only a prefix because deleting a later id before an earlier
retained row would leave that row pointing at a missing predecessor. One call is
capped at 10,000 rows; `truncated: true` means another call can continue.

- `dryRun` defaults to `true`; a real prune requires `confirm: true`.
- The select/delete/checkpoint write runs in one transaction under the same
  advisory lock as an append, so no event can be inserted between reading the
  last pruned hash and committing to it.
- A checkpoint records the cutoff, the last pruned id/hash, the count, the
  previous checkpoint hash and a SHA-256 over the canonical fields. The
  checkpoint chain is append-only; checkpoints are never updated.
- A real prune with no eligible rows writes no checkpoint (there is no
  `lastPrunedId` to commit to).
- Prune requires a platform admin (`superAdmin`/`admin`) **and** `audit:read`.

`audit.verify` now validates the checkpoint chain first, then the event window.
It accepts a retained first event whose `prev_hash` matches the newest
checkpoint's `last_pruned_hash` (or the genesis `null`), and reports
`checkpoint-hash-mismatch`, `checkpoint-chain-mismatch`, `checkpoint-missing` or
`checkpoint-gap` instead of a false `missing-chain-start`. Verification remains
bounded by the requested window and checkpoint limit.

## Known gaps

- Pruning is manual; there is no cron/scheduler that applies the retention window automatically.
  The console action is the only caller today.
- A failed environment-variable change or release trigger is not audited: those paths are owned by
  their controller's success path, and the central interceptor skips them entirely.
- Service create gets its id and service id from the response, but its project id is not available
  from the route, so it is null. Similarly, environment-variable delete names the variable id, not
  the key.
- Project membership routes do not exist in the current BFF contract. When they do, a route rule and
  an explicit recorder (if the body is the only source) are the two places to extend.
- The central recorder runs after the mutation, not in the same transaction as it. A process crash
  between the write and the audit append leaves a gap; there is no outbox for audit rows yet.
- Only BFF-mediated dashboard mutations are recorded. A service-internal write (a schedule firing,
  a webhook path that does not cross the BFF) is not in this log yet.
- The fallback action (`<resource>.mutation`) is intentionally less specific than a named rule;
  add a rule for a route when its name matters to an operator.
