# C03 integration — outbox consumer cursors, attention inbox v2, notification routing

Bundle C03 (migrations **0155–0157**). This file lists the exact edits the primary
must apply to shared files the manager may not touch: schema barrels, ownership,
app modules, nav and the header. Nothing here is applied by the manager.

Every claim below was implemented and tested inside the bundle's owned paths;
the snippets are the wiring left, not a design proposal.

**Status (integrated):** the primary applied §1 (schema barrel), §2
(ownership entries) and §4 (header bell → `useBell`). The remaining sections are
the record of what was wired, plus the ORPC-doc lines and the migration map.

---

## 1. Schema platform barrel

`packages/nest/schema/src/global/platform/index.ts` — add three exports, keeping
the list alphabetical:

```ts
export * from './attention-item'
export * from './event-consumer-cursor'
export * from './notification-route'
```

No `package.json` change is needed: the package's `./*` export already covers
`@deployer/nest-schema/global/platform/<file>`, which is how the bundle imports
these tables (the same convention as `.../platform/app-config`).

## 2. Table ownership — `packages/nest/schema/src/ownership/table-ownership.ts`

### 2.1 Infrastructure tables (consumer cursors)

Add to `INFRASTRUCTURE_TABLES` (the same model as `event_consumer_deliveries`:
whoever runs the dispatcher must be able to write them, and they carry no domain
meaning of their own):

```ts
{
    table: 'event_consumer_cursors',
    reason: 'per-consumer outbox positions are advanced by whichever process runs the dispatcher, for every service that registers a consumer; a single domain owner would put the cursor behind a network hop from the consumer it belongs to.',
},
{
    table: 'event_consumer_dead_letters',
    reason: 'the replay evidence for those cursors: written by the process that gave up and read by the operator replay path, independent of which service emitted the event.',
},
```

### 2.2 BFF-owned tables (inbox and notification routing)

Add to `TABLE_OWNERSHIP` in alphabetical position among the existing `bff`
entries:

```ts
attention_items: 'bff',
notification_route_acks: 'bff',
notification_route_alert_rules: 'bff',
notification_route_digests: 'bff',
notification_routes: 'bff',
```

The BFF is the one writer for all five: it materializes attention rows for the
signed-in person, and it writes routes, their `alert_rules` projection, the
acknowledgement rows and the digest queue. The identity notification worker only
reads the `alert_rules` rows the projection creates (it already evaluates them);
it never reads these tables.

> If the primary prefers the notification-routing rows to be `identity`-owned,
> the only code change is the ownership string; the tables and writer do not
> move. `alert_rules` itself is already written from the BFF alerts service, so
> the precedent is `bff`.

## 3. BFF module graph

No edit to `apps/api/tier/bff/src/bff.module.ts` is needed: `InboxModule` and
`NotificationsModule` are already imported, and `packages/contracts/bff/index.ts`
already re-exports `inboxContract` and `notificationsContract` (new procedures
added inside those modules reach `appContract` without a barrel change).

Both BFF consumers are registered from their own module's provider factory, the
same pattern as `apps/api/shared/src/core/modules/notifications/notifications.module.ts`.
The core `EventsModule` is already in the BFF graph through `SetupModule` →
`CoreReachabilityModule`; if Nest reports the registry as unresolved in a future
refactor, add `EventsModule` from `@deployer/shared/core/modules/events/events.module`
to the module's own `imports` array (never to `bff.module.ts`).

## 4. Dashboard header bell

`apps/dashboard/src/components/shell/header.tsx` is shell/nav and stays out of
the bundle. Its `InboxLink` already reads `useInbox('open')` and shows
`query.data.items.length`. The bundle adds a dedicated count procedure
(`inbox.bell`, see §5). Swap the count source — no new timer, no
`refetchInterval`:

```tsx
// before
const query = useInbox('open', { enabled: session != null })
const count = query.data?.items.length

// after (the hook's real name is `useBell`)
const query = useBell({ enabled: session != null })
// `unseen` = open rows the caller has not seen; `blocking`/`action` remain
// available when the bell should count a subset.
const count = query.data?.unseen
```

Import `useBell` from `@/domains/inbox/hooks`. The bell keeps showing no
number while the answer is unknown (`undefined` is not zero). The header was
already swapped in the integration commit.

## 5. Contract and screen wiring

- Inbox: new procedures live in `bffContract.inbox` — `attentionList`
  (`GET /inbox/attention`) and `bell` (`GET /inbox/bell`); the existing `list` /
  `markSeen` / `snooze` / `dismiss` / `restore` keep their paths and payloads, now
  backed by `attention_items`.
- Notifications: new procedures live in `bffContract.notifications` (`routes`,
  `routeCreate`, `routeUpdate`, `routeDelete`, `acks`, `acknowledge`,
  `digests`, `digestFlush`). The existing `preferences` procedures are unchanged.
- If a screen should link to the new routing panel from the integrations index,
  the link is `/settings/integrations/notifications#routes`; the index page is
  not part of the bundle.

## 6. ORPC contract documentation

`docs/ORPC-TYPE-CONTRACTS.md` should list the new procedures (the file is
shared and stays out of the bundle):

- `inbox.attentionList` — `GET /inbox/attention` (state, kind, source, severity,
  limit, offset) → `inboxAttentionListSchema`
- `inbox.bell` — `GET /inbox/bell` → `inboxBellSchema`
- `notifications.routes` / `routeCreate` / `routeUpdate` / `routeDelete` —
  `GET|POST /notifications/routes`, `PATCH|DELETE /notifications/routes/{id}`
- `notifications.acks` / `acknowledge` — `GET /notifications/acks`,
  `POST /notifications/acks/{id}/acknowledge`
- `notifications.digests` / `digestFlush` — `GET /notifications/digests`,
  `POST /notifications/digests/flush`

## 7. Migration slots

| Slot | Directory                                    | Tables                                                                                                           |
| ---- | -------------------------------------------- | ---------------------------------------------------------------------------------------------------------------- |
| 0155 | `20261210190000_0155_event_consumer_cursors` | `event_consumer_cursors`, `event_consumer_dead_letters`                                                          |
| 0156 | `20261210191000_0156_attention_items`        | `attention_items`                                                                                                |
| 0157 | `20261210192000_0157_notification_routes`    | `notification_routes`, `notification_route_alert_rules`, `notification_route_acks`, `notification_route_digests` |

All three are hand-written, idempotent SQL (conditional DDL); no other slot is
touched. The runtime migrator reads `migrations/global`, so no journal edit is
needed.

## 8. Degraded paths and known dependencies

These are the honest limits of the bundle; each is surfaced in code or in the
screen's own copy, never as a success.

- **Escalation policy join.** Routes reference an existing
  `notification_escalation_policies` row and write
  `alert_rule_escalation_bindings` for each projected rule, but the identity
  escalation worker still pages its configured default policy: the worker-side
  join on that table has not landed (the table's own comment says so). The route
  read returns a `notes` line stating this; the screen repeats it.
- **Digest routes batch instead of sending.** A route with
  `digest_window_minutes > 0` projects its `alert_rules` row with
  `enabled: false`, so the dispatcher does not send immediately. The digest is
  flushed by the explicit action (`notifications.digestFlush`) or when the panel
  opens; there is no digest timer in this bundle. A flushed digest uses the
  shared delivery ledger (`delivery_event_id`) but does not open a notification
  incident, so the escalation worker sees no incident for a digest-only event.
- **No live push for the bell/inbox.** Reads happen on mount, focus and after a
  write; the polling gate forbids a new `refetchInterval`. An unreachable source
  is named in `notChecked` and can never render as zero work.
- **Consumer delivery is at-least-once.** Durable cursors remove the lost-event
  case but not the duplicate case: `OutboxEventBridge` (LISTEN/NOTIFY) does not
  write delivery markers, so a bridged event may be delivered once more by the
  catch-up pass. Both BFF consumers are idempotent (`attention.inbox` upserts and
  resolves by source identity; `notifications.route` upserts per route+event).
  A cursor compare-and-set loss between replicas is normal and logged at debug.
- **New consumer bootstrap reads the retained outbox.** A consumer with no
  cursor row (including the built-in `event.log`) starts at the beginning of the
  retained outbox, one bounded batch per dispatcher tick. Use
  `replay(consumer, { from })` to bound a position deliberately.
- **Inbox source windows.** Failed deliveries are read over 24 h / newest 500
  attempts; the incident ledger over 30 days / 2000 rows; access-review
  campaigns at 500. A source that did not answer is named in `notChecked`.
  `BoardModule`'s "needs you" panel still shows only the six derived families;
  incidents, access reviews and failed deliveries appear on `/inbox` and
  `/inbox/attention`.
- **Notifications reuse, not a second engine.** Channels, sealed targets, the
  event matrix, SSRF guard, adapters, ledger, incidents, cooldowns and the
  escalation worker all stay in the existing engine. A provider with no
  credentials is a typed `not_configured` (`missing` + `reason`), and the adapter
  is never called; a reachability failure is a typed `failed` with the adapter's
  reason. Channel ids are not existence-checked on write: a stale id reads as
  `not_configured` and delivers nothing.
- **Alert delivery process.** The BFF registers only `notifications.route`
  (acks/digests). Alert sends still happen in whichever process runs the shared
  `notifications.dispatch` consumer (identity) or the durable cursor catch-up.
  Digest flush is direct and does not depend on it.
