# Roadmap: RxJS → Effect `Stream`, server-side only, behind one Observable converter

Scope: `apps/api/services/*`, `apps/api/shared`, `apps/setup`, `packages/transport/orpc/src/{observable,utils/observable}`,
`packages/contracts/**`.
All paths relative to `/home/sebille/Bureau/projects/tests/deployer/v3`.

Method: import-graph counts over the working tree; Effect 4.0.6 API surface read from
`node_modules/effect/dist/Stream.d.ts`; oRPC contract types read from `packages/contracts/*/dist/types`. No
migration was performed — this document is a plan.

Legend: **REAL** = counted or read in source · **REASONED** = follows from REAL facts · **UNVERIFIED** = needs a
running stack or a spike before committing.

---

## 1. The decision in one paragraph

Move **scheduling, polling, retries and supervision** from RxJS to Effect (`Stream`, `Schedule`, fibers). Keep
**RxJS at the transport boundary**, because the oRPC contract layer is built on `Observable` and the web client
consumes it. One converter sits at the seam. Clients stay on RxJS, which is the lighter dependency at the edge and
already understood by TanStack Query integration.

This is *not* a repo-wide `rxjs → Stream` rewrite. It is a per-service internal migration behind a stable
interface.

---

## 2. Measured baseline — **REAL**

| metric | count |
|---|---|
| files importing `rxjs` (excluding `node_modules`, `.next`) | **139** |
| `from 'rxjs'` import sites | **188** |
| … in `apps/api/services` | 50 |
| … in `apps/api/shared` | 42 |
| … in `apps/setup` | 11 |
| … in `packages` (incl. transport/orpc, contracts) | 20 |

The contract layer is `Observable`-typed, not "any stream":

```ts
// packages/transport/orpc/src/utils/observable/contract.ts:1-13  [REAL]
import { eventIterator } from '@orpc/contract'
import type { Observable as RxObservable, Observer as RxObserver, Subscription as RxSubscription } from 'rxjs'

export type Observable<TValue> = RxObservable<TValue>
```

The generated contract types confirm it (`packages/contracts/bff/dist/types/modules/setup/index.d.ts:494` —
`getInitializeStream: … @deployer/orpc-utils/observable/contract`). **REAL**

An Observable ↔ AsyncIterator bridge already exists and is exported:

```
packages/transport/orpc/src/observable/event-iterator.ts
  createDirectObservable            :44
  deconstructObservableToEventIterator :113
  reconstructObservableFromEventIterator :199
```
**REAL**

---

## 3. The bridge already exists — **CORRECTION**

An earlier draft of this document claimed Effect 4.0.6 had no `Stream → AsyncIterable` conversion and that a custom
converter had to be written. **That was wrong.** Verified in `node_modules/effect/dist/Stream.d.ts`:

```ts
// :16671
export declare const toAsyncIterableEffect: <A, E, R>(
    self: Stream.Stream<A, E, R>
) => Effect.Effect<AsyncIterable<A>, never, R>
```

It captures the current Effect context, runs pulls in fibers, opens a resource scope, and interrupts an in-flight
pull when the iterator is returned. **REAL**

Also present and relevant:

| API | location | use here |
|---|---|---|
| `Stream.fromEffectSchedule(effect, schedule)` | `Stream.d.ts:440` | polling with a schedule — the correct replacement for `setInterval` |
| `Stream.share(...)` | `Stream.d.ts:~9407` | replaces `CoreEventStreamPoolService`'s ref-counting + replay buffers |
| `SubscriptionRef` | `SubscriptionRef.d.ts` | replaces the `BehaviorSubject`s in `ClusterEvents` |

**`Stream.repeatEffectWithSchedule` does not exist in 4.0.6** — an earlier draft recommended it. The correct API is
`fromEffectSchedule`. **REAL** (grep count 0)

### Consequence for the plan

No custom converter is needed on the server. The seam is one call:

```ts
return yield* Stream.toAsyncIterableEffect(cluster.nodeResourcesStream(id))
```

That deletes the same five things either way — `Observable`, `runPromiseUnwrapped`, `setInterval`,
`Effect.context()`, `Effect.provideContext()` — but with **zero new abstractions**. The `Observable↔AsyncIterable`
bridge already in this repo (`packages/transport/orpc/src/observable/event-iterator.ts`) stays for **unmigrated**
endpoints only, and shrinks as they migrate.

---

## 4. Why bother at all

The current shape of a streamed endpoint (`cluster.service.ts`, `nodeResourcesStream`) is:

```ts
return new Observable((subscriber) => {
    const push = () => {
        runPromiseUnwrapped(fleet.getNodeResources(nodeId).pipe(Effect.provideContext(context)))
            .then((r) => subscriber.next(r))
            .catch((e) => { void Effect.runFork(Effect.logWarning(…)) })
    }
    push()
    const timer = setInterval(push, 10_000)
    return () => { clearInterval(timer) }
})
```

Four defects, all caused by scheduling living outside the fiber:

1. **`setInterval` is invisible to Effect.** A fiber interrupt does not stop it; only unsubscribing does. Aborted
   requests leak a timer.
2. **`provideContext` is a manual re-entry** — the `tell` documented in
   [`effect-requirement-propagation.md`](./effect-requirement-propagation.md) §5.
3. **Overlapping runs.** If a push exceeds the interval, the next starts anyway — no backpressure.
4. **Failure handling is a side channel** (`Effect.runFork(Effect.logWarning(…))`) — the stream cannot fail, retry,
   or carry a typed error.

The fiber-native equivalent keeps the same public type:

```ts
// VERIFIED: Stream.d.ts:440
Stream.fromEffectSchedule(
    Effect.gen(function* () {
        const fleet = yield* SwarmFleetPort
        return yield* fleet.getNodeResources(nodeId)
    }),
    Schedule.spaced('10 seconds')
)
```

and drops all four defects. **REASONED** — needs the phase-1 spike to confirm behaviour under abort.

One behavioural difference to handle explicitly: the current code **logs a failed poll and keeps going**. A failed
effect in `fromEffectSchedule` **terminates the stream**. Preserve the old behaviour only if it is intended —
otherwise let it terminate, which is more honest.

---

## 5. Target architecture

```
┌─────────────────────────────┐
│ domain service (Effect)     │  Stream<A, E, R>   ← scheduling, retry, supervision live here
└──────────────┬──────────────┘
               │  Stream.toAsyncIterableEffect(stream)   ← Effect 4.0.6 built-in
┌──────────────▼──────────────┐
│ oRPC controller             │  AsyncIterable<A>
└──────────────┬──────────────┘
               │  oRPC eventIterator() → SSE
┌──────────────▼──────────────┐
│ web client (RxJS + TanStack)│  unchanged
└─────────────────────────────┘
```

Properties to preserve:

- **Contracts do not change for the first phases.** No Zod schema moves, no `eventIterator()` call changes, no
  generated route regenerates. A client cannot tell the difference.
- **No custom converter.** `Stream.toAsyncIterableEffect` is built in and does the context capture itself.
- **`R` is discharged at the conversion point**, not at each call site — the API is
  `Effect<AsyncIterable<A>, never, R>`, so the handler resolves `R` exactly once.
- **Errors after the handler returns are NOT mapped by `.effect()`.** The stream is pulled later, so a mid-stream
  failure bypasses the oRPC error boundary. Decide per endpoint: either `Stream.catchAll` into a terminal event, or
  let it surface as a transport error. **This is a design decision, not an implementation detail.**

---

## 6. Phases

### Phase 0 — prove the built-in bridge (no behaviour change)
- Spike: `Stream.fromEffectSchedule(...)` → `Stream.toAsyncIterableEffect(...)` → assert first emission is immediate,
  interval timing holds, `iterator.return()` interrupts the pull fiber, and no fiber survives unsubscribe.
- Nothing in production code changes yet.
- **Gate:** spike tests green; the four properties above are asserted, not assumed.

### Phase 1 — one service, end to end (the spike)
Target: `apps/api/services/fleet/src/modules/cluster/services/cluster.service.ts` → `nodeResourcesStream`.

- `ClusterServiceShape.nodeResourcesStream` returns `Stream.Stream<SwarmNodeResources, unknown, SwarmFleetPort>`.
- Implementation: `Stream.fromEffectSchedule(<effect>, Schedule.spaced('10 seconds'))`.
- Controller: `return yield* Stream.toAsyncIterableEffect(...)`.
- Deletes: `Observable`, `runPromiseUnwrapped`, `setInterval`, `Effect.context()`, `Effect.provideContext()`.
- **Gate:** `cluster.service.spec.ts` green; a test proving unsubscribe interrupts the poll; the contract is
  unchanged (`git diff packages/contracts` empty) because `streamed()`/`eventIterator()` already speak AsyncIterable.

### Phase 2 — the other fleet streams
`streamSnapshot`, `streamSwarmConfig` (`ClusterEvents`), `/health` indicators.
Each follows Phase 1's recipe. `ClusterEvents` is the interesting one: it owns a Docker event subscription, so its
internals become `Stream` over a `PubSub`, while its *public* methods keep returning `Observable`.

- **Gate:** `@deployer/svc-fleet` + `@deployer/shared` green; zero `setInterval` in `apps/api/services/fleet`.

### Phase 3 — `svc-runtime` runners
`apps/api/services/runtime/src/modules/runners/swarm/swarm-runtime-runner.service.ts` and neighbours. This is where
the remaining `Effect.provideService(…, DockerEngine, docker)` calls live; they disappear once the run loop is a
`Stream` on a fiber (see `effect-requirement-propagation.md` §6.3).

### Phase 4 — `apps/setup` (11 files)
Lowest priority: `apps/setup` is a one-shot bootstrap app, its streams are progress bars with no supervision needs.
Migrate only if a defect is found; otherwise leave on RxJS.

### Explicitly out of scope
- `apps/web` — RxJS stays. `packages/transport/orpc/src/observable/tanstack-query.ts` is a deliberate adapter.
- `packages/contracts/**` — frozen for this migration.
- Any contract or wire-format change.

---

## 7. Acceptance criteria for the whole migration

1. `grep -rn "setInterval\|setTimeout" apps/api/services/*/src` → only inside the adapter (or zero in migrated
   services).
2. `grep -rn "Effect.provideContext" apps/api/services` → zero in migrated services.
3. `grep -rn "streamToObservable" apps/web` → zero (server-only — this converter is **not** part of the plan; the
   built-in bridges are `Stream.toAsyncIterableEffect` server-side and `isAsyncIterable` in `tanstack-query.ts`
   client-side).
4. `git diff packages/contracts` → empty. Contracts untouched is the proof the boundary held.
5. RxJS import count in `apps/api/services` drops from **50**; `apps/web`'s count is unchanged.
6. Every migrated service: `build:types`, `type-check`, `test` green, and its spec includes an
   unsubscribe-stops-the-work assertion.

---

## 8. Risks and how each is caught

| risk | why it matters | caught by |
|---|---|---|
| Stream failure escapes the `.effect()` error boundary | it is pulled after the handler returns | per-endpoint decision in §5; `Stream.catchAll` or accept a transport error |
| Adapter misses unsubscribe → fiber leak | process-wide resource growth | phase-0 spike asserts no fiber survives `iterator.return()` |
| Re-entering `provideContext` at call sites | the exact defect being removed | criterion 2 |
| Contract drift while migrating | breaks the web client | criterion 4 |
| Doing this before the branch is committed | unmergeable diff | commit the docker/swarm work first |

---

## 9. Recommendation

Do **phases 0–2** in one branch, after committing the current work. That covers all fleet streams — the code that
actually needed fibers — without touching the contract layer or the web client. Defer phases 3–4 until a defect or a
feature demands them.

The one thing worth doing first regardless: the **phase-0 spike**. It answers the only question that could invalidate
the plan — whether `toAsyncIterableEffect` interrupts correctly through `@orpc/nest`'s transport — and it costs
almost nothing now versus a great deal after 47 files have been converted.
