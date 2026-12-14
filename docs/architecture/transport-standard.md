# Transport standard — streams first, queries for history

> **Status:** canonical for new dashboard/API transport work.
> **Enforced by:** `bun run check:dashboard-polling` (dashboard polling ratchet).
> **Backend mechanics:** [`effect-orpc-conventions.md`](./effect-orpc-conventions.md) §9.

This page is the review rule. It says which transport a piece of data belongs on, what a
stream must guarantee, and which legacy polling sites are still allowed while they are
migrated. The guard makes the dashboard half mechanical; the rest is reviewed against the
checklist at the end.

## 1. The rule

1. **Live means stream.** If a value changes while the operator is looking — logs, metrics,
   events, task/container state, deployment progress, queues, inventory, health, setup
   progress — expose it as an oRPC **streaming procedure** and consume it as a stream. The
   wire is SSE (the contract's `observable()` / `eventIterator()` output); there is no
   websocket gateway and no second SSE parser.
2. **Queries are for state that changes by a request.** A durable row, a ledger page, a
   setting, a completed job is read with a normal procedure through TanStack Query. A
   mutation invalidates the keys it changed; an explicit refresh calls `refetch()`. A read
   that seeds a stream is history, not a poll: give it `staleTime: Infinity` and let the
   stream own updates.
3. **Never poll data that has a stream.** `refetchInterval` is not a fallback for a missing
   subscription. It multiplies the read by every open tab, re-renders unchanged data, and
   hides the fact that the server already has an event. New dashboard sites fail the guard.
4. **The runtime owns the clock, not ad-hoc timers.** Server-side work uses
   `Effect.Schedule`, `Stream.fromEffectSchedule`, `Stream.retry`, `Stream.timeout` and
   `Effect.timeout`. Docker progress uses `followProgress`; container logs use `logs.stream`.
   Do not write a `setInterval`/`setTimeout` retry loop where one of those exists.
5. **A stream is a connection with an owner.** Cancel it on unmount and on key change
   (`AbortController` + `unsubscribe()`), bound its buffers, surface its errors, apply
   authorization when it opens, and retry only with a bounded schedule. A server stream
   stops evaluating when its last subscriber leaves.

The only dashboard timer that is not data polling is the display clock:
`apps/dashboard/src/lib/state/use-now.ts` (`useSyncExternalStore` + `setInterval`). It is
allowlisted by the guard.

## 2. Decision table

| The data                                                                          | Where it belongs                                                                                           | Repo example                                                                                     | Do not                                                            |
| --------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------ | ----------------------------------------------------------------- |
| Logs (service, release, container, node)                                          | SSE stream; pull with `eventIterator()` when reader speed must backpressure the engine                     | `serviceObservability.logsStream`; `logs.stream`; `releaseLogStream`                             | Re-read a log tail on `refetchInterval` while it is being written |
| Metrics and samples                                                               | `observable(sample)` stream, accumulated in the tab with a capped buffer                                   | `containers.metrics`; `serviceObservability.metricsStream`                                       | Poll a query for samples; keep an unbounded array                 |
| Events, progress, task/container/inventory state                                  | Event-hub `observable()` (`stream*` procedures)                                                            | `cluster.streamNodes`, `cluster.streamSnapshot`; Docker runtime events                           | Poll the snapshot endpoint while an event stream exists           |
| A computed snapshot with no domain event (analytics rollup, participation config) | `liveSnapshot(evaluate, { intervalMs })` on the **server**; one scheduled evaluation shared by subscribers | `apps/api/shared/src/core/utils/live-snapshot/live-snapshot.utils.ts`; `cluster.streamSwarmConfig`             | Recreate the interval in every browser tab                        |
| Durable rows, lists, detail, settings, history                                    | Query cache over a normal procedure; invalidate on mutation or refresh explicitly                          | `status-page/hooks.ts` (“No polling: the scheduler on fleet is the cadence”); `backups/hooks.ts` | A timer to discover state that a mutation just changed            |
| Docker pull/build progress                                                        | `followProgress` over the engine progress stream, exposed to the UI as a stream                            | `packages/docker/src/engine/images/progress.ts`; image build/pull services                       | Poll `.inspect()` every second                                    |
| Long-running setup/upgrade/deploy operation                                       | One stream with durable resume where available (`afterId` / `Last-Event-ID`)                               | `releaseLogStream`; setup/app observables                                                        | Poll a status endpoint plus a separate log endpoint               |
| UI clock                                                                          | `useNow()` (`useSyncExternalStore`)                                                                        | `apps/dashboard/src/lib/state/use-now.ts`                                                              | Re-render data reads on a timer                                   |
| Debounce, toast dismissal, one-shot UI delay                                      | A local `setTimeout` is fine; it is not data refresh                                                       | form/search/debounce hooks                                                                       | A repeating timer that fetches                                    |

## 3. How a stream is wired

**Contract** — declare stream output where the procedure is defined:

```ts
// packages/contracts/bff/modules/service-observability.ts
export const serviceObservabilityMetricsStreamContract = standard
    .zod(
        serviceObservabilityMetricSampleSchema,
        'serviceObservabilityMetricsStream'
    )
    .list()
    .path('/services/:serviceId/metrics/stream')
    .input((b) =>
        b.params(
            (p) =>
                p`/services/${p('serviceId', serviceIdSchema)}/metrics/stream`
        )
    )
    .output((b) => b.observable(serviceObservabilityMetricSampleSchema))
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()
```

Use `observable()` for push-style values the browser subscribes to. Use
`eventIterator()` when the reader must pull and apply backpressure — the node log
contract says why:

```ts
// packages/contracts/node-agent/mesh/logs/index.ts
// An iterator, not an observable: a log stream is pulled by its reader, so a slow reader
// applies backpressure to the engine instead of filling an agent-side buffer.
.output(eventIterator(nodeLogEventSchema))
```

**Server** — a controller returns the stream from an Effect procedure. Authorization is
declared on the stream like any other procedure, at open time:

```ts
// apps/api/tier/fleet/src/modules/cluster/controllers/cluster.controller.ts
@Implement(clusterContract.streamSwarmConfig)
streamSwarmConfig() {
    return procedure(clusterContract.streamSwarmConfig)
        .use(requireAuth())
        .use(accessRequired(Cluster.can('read')))
        .effect(function* ({ context }) {
            const cluster = yield* ClusterService
            return liveSnapshot(
                inBoundary(context, cluster.getSwarmConfig()),
                { intervalMs: SWARM_CONFIG_STREAM_INTERVAL_MS }
            )
        })
}
```

`liveSnapshot` is the “no domain event exists, but the value is computed” case. It
evaluates once per interval **for all subscribers**, drops failed evaluations, suppresses
unchanged values, and stops when the last subscriber interrupts. Do not rebuild that with
a service-level timer.

For a stream that wraps the engine directly, prefer an Effect `Stream` in the service and
let the procedure boundary adapt it. The Docker event source replaces a manual RxJS timer
with a bounded schedule:

```ts
// apps/api/tier/runtime/src/modules/docker/common/events/docker-runtime-events-source.service.ts
return this.createDockerEventsStream(query).pipe(
    Stream.retry(
        Schedule.exponential(Duration.seconds(1)).pipe(
            Schedule.modifyDelay(({ duration }) =>
                Effect.succeed(Duration.min(duration, Duration.seconds(10)))
            )
        )
    )
)
```

**Browser** — install the reconciler once in the oRPC client, not per page. Effect callers
(the CLI and workers) use `StreamLinkPlugin` against the same contract; only the host shape
differs:

```ts
// apps/dashboard/src/lib/orpc/index.ts
const link = new OpenAPILink(appContract, {
    origin,
    plugins: [new ObservableLinkPlugin(appContract)],
    fetch(url, init) {
        return fetch(url, { ...init, credentials: 'include' })
    },
})
```

**Consume** — subscribe inside an effect, abort on cleanup, and cap the in-memory window:

```ts
// apps/dashboard/src/domains/containers/hooks.ts (abridged)
useEffect(() => {
    if (!enabled) return
    const controller = new AbortController()
    let stop: (() => void) | null = null

    void (async () => {
        const samples = await orpcClient.containers.metrics(
            { query: { containerId } },
            { signal: controller.signal }
        )
        const subscription = samples.subscribe({
            next: (sample) => {
                if (controller.signal.aborted) return
                setSamples((current) =>
                    [...current, sample].slice(-MAX_METRIC_SAMPLES)
                )
            },
            error: (cause) => {
                if (!controller.signal.aborted) setError(messageOf(cause))
            },
        })
        stop = () => subscription.unsubscribe()
    })()

    return () => {
        controller.abort()
        stop?.()
    }
}, [containerId, enabled])
```

A stream with initial history seeds the query once and appends from the subscription:
`useServiceLogStream` uses `staleTime: Infinity`, merges the seed, and unsubscribes on
pause (`apps/dashboard/src/domains/service-config/hooks/observability-hooks.ts`). A durable log
stream resumes from a cursor (`afterId` / `Last-Event-ID`), so a dropped connection loses
no line (`apps/dashboard/src/domains/releases/hooks.ts`).

## 4. What every stream must guarantee

| Property              | Requirement                                                                                                                            | Repo pattern                                                                                                                          |
| --------------------- | -------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------- |
| **Cancellation**      | The client aborts the fetch and unsubscribes on unmount/key change; the server stops the producer when the subscriber leaves           | `AbortController` + `subscription.unsubscribe()`; `Stream` interruption; `liveSnapshot` stops on fiber interrupt                      |
| **Backpressure**      | A slow reader must slow the producer, not grow an unbounded buffer; cap client-side display buffers                                    | `eventIterator` for node logs; `.slice(-MAX_METRIC_SAMPLES)`, `.slice(-1000)`                                                         |
| **Bounded deadlines** | Every wait has a ceiling; retries are exponential with a cap, never a tight loop                                                       | `Stream.retry(Schedule.exponential(...))` capped at 10 s in the Docker event source; `Effect.timeout` / `Stream.timeout` for new work |
| **Redaction**         | The stream schema is an allowlist. Never emit env values, database URLs, tokens, cookies, headers, or credential-bearing command lines | `redactUrl` (`setup-runner.utils.ts`), `redactCredential` (`git-credential.ts`)                                                       |
| **Authorization**     | The same `requireAuth` / `accessRequired` / role checks as a request procedure, applied when the stream opens                          | `cluster.streamSnapshot`, `cluster.streamSwarmConfig`                                                                                 |
| **Resume**            | If events are durable, carry a cursor (`afterId`, `Last-Event-ID`); if not, say so and start at subscribe                              | `releaseLogStream`; container metrics start when the tab subscribes                                                                   |
| **Fan-out**           | One hub/pool per domain; one scheduled evaluation serves every subscriber                                                              | `liveSnapshot`; `CoreEventStreamPoolService`; `ClusterEvents`                                                                         |
| **Honest failure**    | A stream error is visible in the UI; an ended stream says whether it completed or was cut short                                        | `streaming` / `failed` / `complete` state in the observability and release hooks                                                      |

## 5. Examples in this repository

| Path                                                                                         | What it demonstrates                                                                                                       |
| -------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------- |
| `packages/contracts/fleet/modules/cluster/index.ts`                                          | Stream contracts (`streamSnapshot`, `streamNodes`, `streamSwarmConfig`) and the comment that a client poll became a stream |
| `apps/api/tier/fleet/src/modules/cluster/controllers/cluster.controller.ts`                  | Auth + `liveSnapshot` for a computed snapshot; event-hub observables for state                                             |
| `apps/api/shared/src/core/utils/live-snapshot/live-snapshot.utils.ts`                                      | `Stream.fromEffectSchedule`, change suppression, failure isolation, last-subscriber cleanup                                |
| `apps/dashboard/src/lib/orpc/index.ts`                                                       | `ObservableLinkPlugin` installed once for the browser                                                                      |
| `apps/dashboard/src/domains/service-config/hooks/observability-hooks.ts`                           | Query seeds history (`staleTime: Infinity`) while logs and metrics streams append live data                                |
| `apps/dashboard/src/domains/containers/hooks.ts`                                             | Metrics stream accumulated in a capped buffer; abort/unsubscribe                                                           |
| `apps/dashboard/src/domains/releases/hooks.ts`                                               | Durable release log stream with cursor resume; history read only once settled                                              |
| `packages/contracts/node-agent/mesh/logs/index.ts`                                           | `eventIterator` because a log reader must apply backpressure                                                               |
| `apps/api/tier/node-agent/src/modules/mesh/controllers/logs.controller.ts`                   | `logs.stream` served on the peer door                                                                                      |
| `packages/docker/src/engine/images/progress.ts`                                              | `followProgress` for engine pull/build output                                                                              |
| `apps/api/tier/bff/src/modules/platform-metrics/repositories/platform-metrics.repository.ts` | Durable reads through Drizzle, not a browser timer                                                                         |
| `apps/dashboard/src/domains/backups/hooks.ts`                                                | Mutation invalidation keeps a durable screen current                                                                       |
| `apps/dashboard/src/domains/status-page/hooks.ts`                                            | The scheduler is the cadence; the screen re-reads on refresh/mutation, not a timer                                         |
| `apps/dashboard/src/lib/state/use-now.ts`                                                          | The one approved dashboard interval: a display clock                                                                       |

## 6. Legacy polling ratchet

Run the guard before opening a transport change:

```bash
bun run check:dashboard-polling
bun run check:dashboard-polling:test
```

The guard scans `apps/dashboard/src` and fails when:

- a non-allowlisted file contains `refetchInterval`;
- an allowlisted file contains **more** `refetchInterval` sites than its recorded count;
- an allowlisted file contains **fewer** sites than recorded (stale budget — lower the
  entry so the ratchet can shrink);
- a non-allowlisted file contains `setInterval` (the only approved use is `use-now.ts`).

It skips `*.spec.*`, `*.test.*`, `__tests__/` and `__fixtures__/`, and it does not count
`refetchIntervalInBackground` by itself (that option only modifies an existing poll).

The source of truth is the table in
`scripts/check-dashboard-polling.ts`; this copy is for review context. Every entry is a
TODO, not permission. Replace a poll with its stream, lower the count in the same change,
and delete the entry at zero. **Do not add an entry.**

| File under `apps/dashboard`                         | Sites | TODO                                                                        |
| --------------------------------------------------- | ----: | --------------------------------------------------------------------------- |
| `src/domains/access/hooks.ts`                       |     1 | Invalidate from mutations; add access events if step-up expiry must be live |
| `src/domains/backups/hooks.ts`                      |     1 | Invalidate on backup job completion/events                                  |
| `src/domains/board/hooks.ts`                        |     1 | Add/consume a board/release event stream                                    |
| `src/domains/containers/hooks.ts`                   |     3 | Add/consume container inspect/process streams; read files on demand         |
| `src/domains/email/hooks.ts`                        |     1 | Remove the timer; email mutations already invalidate `EMAIL_KEY`            |
| `src/domains/fleet/hooks.ts`                        |     7 | Add/consume the fleet/cluster event streams                                 |
| `src/domains/fleet/hooks/provision-hooks.ts`              |     1 | Add/consume provisioning progress events                                    |
| `src/domains/fleet/hooks/swarm-hooks.ts`                  |     5 | Add/consume the swarm/cluster streams                                       |
| `src/domains/inbox/hooks.ts`                        |     3 | Add/consume the inbox event stream                                          |
| `src/domains/log-drains/hooks.ts`                   |     2 | Invalidate after drain mutations; stream test/fire results                  |
| `src/domains/network/hooks.ts`                      |     2 | Add/consume network/topology events                                         |
| `src/domains/on-call/hooks.ts`                      |     1 | Remove the timer; schedule mutations already invalidate `SCOPE`             |
| `src/domains/platform-metrics/hooks.ts`             |     1 | Add a `liveSnapshot`/stream for the summary; manual Refresh is interim      |
| `src/domains/releases/hooks.ts`                     |     6 | Add/consume release events for the ledger/queue; logs already stream        |
| `src/domains/service-config/hooks/observability-hooks.ts` |     1 | Remove the seed query's poll; `metricsStream` already exists                |
| `src/domains/settings/hooks.ts`                     |     2 | Invalidate after settings mutations                                         |
| `src/domains/swarm/hooks.ts`                        |     1 | Invalidate scan history when the image-scan stream completes                |
| `src/domains/topology/detect-match/internal-hooks.ts`            |     1 | Add/consume topology events                                                 |
| `src/domains/upgrade/hooks.ts`                      |     1 | Add/consume an upgrade status stream; poll only while a run is in flight    |

Backend `setInterval` enforcement is the next ratchet. Until it exists, review backend
timers against §1.4 and §4: a timer loop in a stream-capable service is the same defect as
a dashboard poll. Do not add one.

## 7. Review checklist

- [ ] The contract output is `observable()` (push) or `eventIterator()` (pull); the UI does
      not poll a procedure that should stream.
- [ ] The server uses `Schedule`/`Stream`/`followProgress`/`logs.stream`; no new
      `setInterval`/`setTimeout` retry loop.
- [ ] The client aborts the request and unsubscribes on cleanup; buffers are capped.
- [ ] Retries are bounded and resumable; failures are visible; a completed stream says so.
- [ ] The stream schema emits no secret, credential, URL with credentials, or raw env.
- [ ] `requireAuth`/`accessRequired` gate the stream when it opens.
- [ ] No `refetchInterval` was added; if one was removed, the guard baseline shrank.
- [ ] `bun run check:dashboard-polling` and its test pass.
