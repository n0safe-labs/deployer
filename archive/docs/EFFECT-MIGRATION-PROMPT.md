# Master Prompt — Effect TS Migration (five tracks)

Hand this whole file to the agent. It is self-contained: goal, rules, current state,
remaining work, verified Effect 4.0.6 API facts, and the traps already paid for.

---

## 0. Mission

Move this monorepo to **Effect-native** code across five tracks that are entangled and
must be done in this order. Each track is a prerequisite for the next; doing them out of
order produces the exact bridges this migration exists to delete.

| # | Track | One-line rule |
|---|-------|---------------|
| 1 | **Effect procedures** | every oRPC handler is `.effect(function* () { … })`, never `.handler()` |
| 2 | **`Service` + `.live`** | a service is a `Context.Service` tag whose `static readonly live` IS the implementation class; no `make` factories, no shape-object literals |
| 3 | **Streams** | RxJS `Observable` becomes Effect `Stream` at every layer, not at the boundary |
| 4 | **Layers for external packages** | a package exports a `Layer` (via `defineEffectLayer`) and the host provides it; the host never hand-wires `useFactory` for a package's internals |
| 5 | **No bridges** | nothing exists only to convert Effect back to Promise/Observable, or to reach a service that could be yielded |

**North star**: a reader of any file can answer "what provides this, what can it fail
with, and when does it run" from the types alone. Any construct that hides one of those
three answers is a bug, even if it compiles.

---

## 1. Non-negotiable rules

### 1.1 No runtime bridges

A **bridge** is code whose only job is to leave the Effect world and come back.

Forbidden, in order of how often they appear:

```ts
// ✗ the controller owns a runtime to unwrap one call
private readonly runtime: EffectRuntime
const x = await this.runtime.runPromise(Effect.flatMap(Svc, (s) => s.call()))

// ✗ an Observable wrapped around an Effect Stream
Effect.runFork(stream.pipe(Stream.runForEach((e) => Effect.sync(() => sub.next(e)))))

// ✗ an Effect unwrapped inside an RxJS operator
mergeMap((e) => from(host.runUnwrapped(Effect.gen(function* () { … }))))

// ✗ a Subject converted back into a stream by the consumer that needs one
subject.asObservable() → Stream.fromAsyncIterable(...)
```

The fix is never "wrap it better". It is: **convert the collaborator** so the caller's
own type is already right. `.effect()` sees a Stream and converts once, at the boundary
(`packages/nest/effect/src/requirements.ts`). An `Observable` it cannot carry — which is
why an RxJS collaborator forces `.handler()` and loses the contract's output check.

### 1.2 No type lies

```ts
as never          // ✗ claims a failure cannot happen
as unknown as X   // ✗
as Stream<…>      // ✗ to silence a channel mismatch
!                 // ✗ non-null assertion
```

A cast that removes `E` or `R` is the bug. Declare them, or provide them. If a signature
forces `never` and the value can fail, the signature is wrong — `filterRuntimeEvents`
and `relayableRuntimeEvents` were both made generic in `<E, R>` for exactly this: a
concrete return type ERASES the source's typed failure.

### 1.3 Declare `R` honestly, then provide it

Two legitimate discharges:

- **A procedure** — `.effect()` puts `R` into the procedure type; the module's providers
  satisfy it; `bootstrapApiServer` refuses to start while anything is unmet.
- **Background work** — `host.fork(label, effect)` / `host.runUnwrapped(effect)` runs on
  the app runtime, which holds everything. That is a real capability, not a bridge.

Illegitimate: hoisting a `Pick<EffectHostShape, 'fork'>` (it instantiates the generic at
its constraints and pins `R` to `never`), or capturing a context with
`Effect.runPromise` because the surrounding function is not an Effect.

### 1.4 Delete, don't deprecate

When replacing `oldThing`: delete it, update every call site, in the same commit. No
`@deprecated` window, no `legacyAdapter`, no `v2` suffix, no parallel contract.

---

## 2. Track 1 — Effect procedures

### 2.1 The rule

```ts
// ✗ .handler() never compared TReturn with the contract
@Implement(bffConsoleContract.toggleWeb)
toggleWeb() {
    return procedure(bffConsoleContract.toggleWeb)
        .use(requireAuth())
        .handler(async () => this.managedWeb.toggle())
}

// ✓ .effect() enforces the declared output, and services are yielded
@Implement(bffConsoleContract.toggleWeb)
toggleWeb() {
    return procedure(bffConsoleContract.toggleWeb)
        .use(requireAuth())
        .effect(function* () {
            const managedWeb = yield* ManagedWebClient
            return yield* managedWeb.toggle()
        })
}
```

Consequences that are not optional:

- **The constructor disappears.** A controller with a constructor is a controller whose
  procedures are not Effects. `yield*` what you need.
- `.effect()` takes a **generator**. There is no non-generator form. A constant body still
  needs `function* () { yield* Effect.void; return … }`.
- Envelope shapes are now checked. Three fleet console actions returned
  `{ status: 201, body: { state } }` while the shape claimed `{ state }` — a mismatch
  `.handler()` had been shipping silently.
- **Typed refusals** are `domainError(tag, kind)`. The boundary maps by kind
  (`not_found` → 404), so a `try/catch` → `throw errors.NOT_FOUND()` is deleted, not
  restated. A plain `Error` has no kind and becomes a defect: 500 + correlation id.

### 2.2 Remaining `.handler(` sites

`grep -rn "\.handler(" apps/api --include="*.ts" | grep -v spec | grep -v dist | grep -v /generated/`

| File | Sites | Why it is still there |
|---|---|---|
| `apps/api/services/runtime/.../mesh/node-router.ts` | 16 | mesh router — needs the same treatment |
| `apps/api/services/runtime/.../docker.controller.ts` | 8 | image/entity/runtime streams still RxJS |
| `apps/api/bff/.../console/clients/managed-web.client.ts` | 2 | inside doc comments only — verify |
| `apps/api/shared/.../auth/orpc/types.ts` | 1 | inside a doc comment — verify |

`/generated/` delegation files are **generated**: never hand-edit; fix the generator.

---

## 3. Track 2 — `Service` tag + `.live` implementation class

### 3.1 The banned shape

```ts
// ✗ make-factory returning a shape-object literal
export class FooService extends Context.Service<FooService, FooServiceShape>()('app/Foo') {
    static readonly make = makeFooService          // ← DELETE
}

function makeFooService(deps: X): FooServiceShape {   // ← DELETE
    let state: …                                       // captured in a closure
    return { method: () => … }
}
```

Problems: the shape is restated (drifts), state lives in a closure nothing can inspect,
and `new FooService()` is a lie — you have to know it is "a make-style one".

### 3.2 The required shape

```ts
// ✓ tag is the contract; `live` IS the implementation; shape derived, not restated
class FooServiceImpl implements FooServiceShape {
    private readonly logger = new AppLogger('api').scope('FooService')  // fields, not closures
    private stop: (() => Promise<void>) | null = null

    constructor(
        private readonly dep: X,
        private readonly host: EffectHostShape,   // the FULL host, never a Pick
    ) {}

    method(): Effect.Effect<Result> { … }
}

/** The shape IS the implementation, derived rather than restated. */
export type FooServiceShape = FooServiceImpl

export class FooService extends Context.Service<FooService, FooServiceShape>()('app/Foo') {
    static readonly live = FooServiceImpl
}
```

Module wiring:

```ts
{ provide: FooService, useFactory: (dep: X, host: EffectHostShape) =>
      new FooService.live(dep, host),
  inject: [X, EffectHost] }
```

Rules:

- **Order matters**: `…Impl` must be declared **before** the tag that references it
  (`static readonly live = FooServiceImpl` is a TDZ error otherwise).
- **Shape = impl class**, not a hand-written `type`. A hand-written shape re-types every
  return value, and the first one to drift widens to `unknown`. That is how
  `AnalyticsReadService` lost `realtime.system` when it declared
  `Record<string, unknown>`.
- **A tag carries no members.** A collaborator typed as `typeof FooService` has no
  methods. Type collaborator fields as `FooServiceShape`; type `yield*` sites as the tag.
- Constructor params use the **shape**, never the tag:
  `constructor(private readonly reads: ScreenReadServiceShape)`.

### 3.3 Current state

- `static readonly make` → **0 remaining** (`grep -rn "static readonly make"` is empty).
- 380 `Context.Service` tags, 213 `static readonly live` declarations.
- Converted in this migration: `AnalyticsReadService`, `ScreenReadService`,
  `OverviewComposerService`, `ManagedWebClient`, `DockerRuntimeEventsStreamService`,
  `DockerRuntimeActivityPersistenceService`, `DockerImageAutoScanListenerService`.

---

## 4. Track 3 — RxJS → Effect Stream

### 4.1 Why the whole chain, not the leaf

`packages/nest/effect/src/requirements.ts` converts a `Stream` to an async iterable once,
at the boundary. It cannot convert an `Observable`. So **any** RxJS link in a chain pins
the handler to `.handler()`. Convert bottom-up: leaf collector → adapter → orchestrator →
controller, in one commit, because the intermediate states do not type-check.

### 4.2 Operator map (verified against `effect@4.0.6`)

| RxJS | Effect 4 Stream |
|---|---|
| `interval(ms)` + `startWith(0)` | `Stream.fromEffectSchedule(effect, Schedule.spaced(Duration.millis(ms)))` |
| `switchMap` / `exhaustMap` over a poll | the same — a schedule cannot overlap its own effect |
| `mergeMap` | `Stream.flatMap` (must return a `Stream`) |
| `merge(a, b)` | `Stream.merge(a, b)` — same `E` on both sides |
| `merge(...arr)` | `Stream.mergeAll(iterables, { concurrency })` — takes an **`Iterable<Stream>`** |
| `filter` | `Stream.filter` |
| `map` | `Stream.map` |
| `distinctUntilChanged(cmp)` | `Stream.changesWith(cmp)` |
| `takeWhile(p, { inclusive: true })` | `Stream.takeUntil(p, { excludeLast: false })` |
| `take(n)` + `toArray()` | `Stream.take(n)` + `Stream.runCollect` (a `Chunk`, spread it) |
| `firstValueFrom` | `Stream.runHead` → `Option.getOrThrow` |
| `catchError(pred, alt)` | `Stream.catchIf(pred, () => alt)` |
| `catchError(_ => fallback)` | `Effect.option` + `Option.match` → `Stream.empty` / `Stream.make` |
| `retry({ delay })` | `Stream.retry(Schedule.exponential(…))` |
| `tap` | `Stream.tap((e) => Effect.sync(() => …))` |
| `tapError` | `Stream.tapError` / `Stream.tapCause` |
| `finalize(fn)` | `Stream.ensuring(effect)` — runs on success, failure **and interruption** |
| `share({ resetOnRefCountZero: true })` | a Stream is a description; per-subscriber by nature. Share at the pool |
| `Subject` | `PubSub.unbounded()`; `next` → `PubSub.publishUnsafe(v)(pubsub)` |
| `ReplaySubject(n)` | `PubSub.unbounded({ replay: n })` |
| `Subject.complete()` | `PubSub.shutdown(pubsub)` |
| `subject.asObservable()` | `Stream.fromPubSub(pubsub)` |
| `defer(() => …)` | `Stream.unwrap(effect)` |
| `new Observable((sub) => …)` with N push sources | `Queue.unbounded` + `Stream.fromQueue`, sources offer into it |
| `new Subscription` held for lifecycle | `Effect.runFork(...)` + `Fiber.interrupt` |

### 4.3 Non-existent APIs (do not invent them)

`Stream.fromOption` · `Stream.flattenChunks` · `Stream.mapConcat` · `Stream.unwrapScoped` ·
`Stream.repeatEffectWithSchedule` · `Effect.fork` · `Effect.catchAll` · `Context.Tag`

Substitutes: `Option.match` → Stream · `Stream.flattenIterable` (takes
`Stream<Iterable<A>>`) · `Stream.flatMap` · `Effect.forkScoped` · `Effect.catchCause` /
`catchIf` / `catch` · `Context.Service`.

### 4.4 Remaining RxJS (24 files, non-spec)

```
apps/api/services/runtime   (5)
  deployment/queue/deployment-queue.worker.service.ts
  deployment/queue/deployment-queue-lifecycle.service.ts
  docker/common/events/swarm-activity-enricher.service.ts
  docker/domains/images/application/docker-images-application.service.ts
  docker/domains/images/security/docker-image-security-scan.service.ts   ← 497 lines

apps/api/services/project   (5)
  project/services/{project,project-stream,project-event-adapter}.ts
  service/services/{service,service-event-adapter}.ts

apps/api/services/fleet     (3)
  cluster/services/cluster.service.ts
  mesh-view/mesh-view.service.ts
  reachability/services/node-reachability.service.ts

apps/api/shared             (7)
  core/modules/events/base/observable.utils.ts
  core/modules/supervision/supervisor-event.bus.ts
  core/utils/{live-snapshot,observable}.utils.ts
  server/health/{health.module.ts,health-registry.service.ts}
  server/health/__tests__/health-registry.stream.test.ts

packages/transport/orpc     (5)
  index.ts · observable/{contract,event-iterator,tanstack-query}.ts
  utils/observable/contract.ts
```

**`packages/transport/orpc`'s observable/ directory is intentional** — the browser
receives an `Observable` because it has no Effect runtime. Do not convert the client
transport; convert the server producers. Verify per file before touching.

Suggested order (each unblocks a `.handler()`):

1. `docker/domains/images/security/docker-image-security-scan.service.ts` (+ its
   `application` pass-through) → unblocks `streamImageSecurityScan`.
2. `docker/common/events/swarm-activity-enricher.service.ts` (Promise-returning; wrap
   with `Effect.promise` at the call site if it must stay async).
3. `deployment/queue/*` pair → `host.fork` + `Stream.runForEach`.
4. `project` and `fleet` services → their controllers.
5. `shared` supervision / health → `PubSub` + `Stream.fromPubSub`.
6. `runtime/.../mesh/node-router.ts` (16 `.handler()` sites).
7. `docker.controller.ts`'s last 8.

---

## 5. Track 4 — Layers for external packages

### 5.1 The rule

A package that owns a resource exports **one** `defineEffectLayer` value. The host
registers it; the host does **not** assemble the package's internals with `useFactory`.

```ts
// packages/swarm/src/swarm.layer.ts   ← the pattern to copy
export const SwarmLayer = defineEffectLayer({
    name: 'Swarm',
    layer: SwarmLive,
    provides: [SwarmCluster, SwarmFleet],
    requires: [DockerEngine],        // resolved by the HOST, not forged
})
```

`packages/effect/core/src/effect-layer.ts` validates `provides`/`requires` against the
layer's own `Layer.Success` / `Layer.Services` **in both directions**, so the metadata
cannot drift from the layer it describes. A missing or extra key is a compile error, not
a boot failure.

### 5.2 Why `requires` is not a smell

A layer that needs `DockerEngine` at construction is normal — the engine lives in another
module and the host resolves it. Forbidding it pushes every such layer into a service
locator. The **host** decides the graph; the **package** declares its edge.

### 5.3 Current coverage

| Package | Status |
|---|---|
| `packages/swarm` | ✅ `SwarmLayer` |
| `packages/docker` | raw `Layer.effect` ×3 (`engine/docker-engine.ts:69`, `provisioning/postgres.ts:152`, `scanning/scanner-pool.ts:77`) — **needs `defineEffectLayer`** |
| `packages/node-state` | raw `Layer.effect` ×3 (`database/local-database.ts:157`, `nodes/cluster-node.repository.ts:67`, `nodes/node-config.repository.ts:115`) — **needs `defineEffectLayer`** |
| `packages/environment` | raw `Layer.effect` (`environment.ts:114`) — static `Environment.layer(schema, source)`, so a definition is optional; decide |
| `packages/system-metrics` | `makeSystemMetrics()` factory, no Layer — **needs one** |

### 5.4 What "done" means for a package

1. `<Name>Layer` via `defineEffectLayer` with `provides` and (if any) `requires`.
2. Exported from the package's public entrypoint.
3. The app module imports the definition instead of building the layer inline.
4. No `useFactory` in the host that reaches into the package's constructors.
5. `HOST`/`__tests__` still construct the layer directly — a Layer is a value.

---

## 6. Verified Effect 4.0.6 facts (pretrained knowledge is wrong)

Read the installed `.d.ts` before writing a new operator. These are confirmed:

- **A `Stream` has exactly one key: `channel`. There is no `_tag`.** A `_tag`-based
  duck-type silently misses every Stream. Detect with
  `'channel' in v && !('subscribe' in v) && !(Symbol.asyncIterator in v)` — see
  `isStream` in `packages/nest/effect/src/requirements.ts`.
- A Stream attaches on the **first pull**, not at construction. A test that emits
  immediately publishes into nothing; start the read, then publish.
- `Stream.toAsyncIterableEffect` (async) and `Stream.toAsyncIterable` (sync, `R = never`).
  `buildNodeRouter`'s `stream` wants the **sync** one.
- `Effect.all([a, b] as const)` — without `as const` the **iterable** overload wins and
  every element widens to one common type.
- `Awaited<ReturnType<…>>` on an Effect yields **the Effect**, not its output. Use
  `Effect.Success<F>`. Indexing `['data']` on the former indexes nothing.
- `Effect.option` folds a typed failure to `Option`; combine with `Option.match` because
  there is no `Stream.fromOption`.
- `PubSub.publishUnsafe(value)(pubsub)` — curried, **value first**.
- `Schedule.modifyDelay` must return `Effect<Duration>`, not `Duration`.
- `Stream.mapAccum` takes a **lazy** initial state and emits the values array's elements.
- `Stream.filterMap` takes a `Result`, not an `Option`.
- `Stream.flattenArray` needs `NonEmptyReadonlyArray`; `flattenIterable` takes any
  `Iterable`.
- `Stream.merge` requires both sides to share `E`; `mergeAll` takes
  `Iterable<Stream<A, E, R>>`.
- `Pick<EffectHostShape, 'fork'>` instantiates the generic at its constraints and rejects
  any program needing a service. Take the **full** `EffectHostShape`.
- A `function*` body is called **unbound** by `procedure().effect(...)`. A `this` method
  is unreachable — move the helper to module scope.
- `EnvService` is a constructor-token abstract class Effect cannot `yield*`. The key for
  the **same instance** is `ApiEnvironment` (`apps/api/shared/.../env.service.ts`).
- Typed refusals: `domainError(tag, kind)` from `@n0safe-labs/effect-core`. Kinds:
  `not_found | validation | conflict | unauthorized | forbidden | dependency_missing |
  bad_gateway`. The boundary maps by kind — never `throw new Error`.

---

## 7. Traps this migration already paid for

1. **Deduper created inside a scheduled effect** resets every tick → every line re-emitted
   forever. Create per subscription via `Stream.unwrap(Effect.sync(createDeduper))`.
2. **`Stream.takeWhile` has no inclusive form.** A closed session's final events are
   dropped. Use `takeUntil(pred, { excludeLast: false })`.
3. **A `Ref` captured outside `Stream.unwrap`** is shared by concurrent subscribers; one
   advances the other's cursor. Allocate inside the unwrap.
4. **`concatMap` existed to guard the DB pool.** `Stream.runForEach` keeps that
   sequentiality *by default* — do not reach for `Stream.flatMap` there.
5. **`switchMap` → `map`** loses the cancellation. A schedule that cannot overlap its own
   effect is the honest replacement for a poll.
6. **`.effect()` enforces the contract's output.** Expect real mismatches
   (`{status, body}` envelopes) — they were shipping unchecked.
7. **A `Stream` returned from a spec stub needs one valid element.** An empty stream has
   nothing for the output schema to inspect, and the response fails validation
   (`invalidExpect AsyncIteratorObject`).
8. **`Effect.promise` turns a rejection into a defect**, not a typed error. `Effect.tryPromise`
   with a `catch` is what keeps it in `E`.
9. **`Effect.catchCause` not `Effect.catch`** when `E` is already `never` — a typed
   handler there is dead code.
10. **`PubSub` without `replay`** keeps nothing for a late subscriber. Specs must start the
    read before publishing (which is also the production shape).

---

## 8. Definition of done, per unit of work

Do **one** unit (a controller + its collaborators, or one package's Layer) and stop.

- [ ] `.effect(function* () { … })` at every handler in the unit; constructor gone.
- [ ] No `runPromise`, `runFork`, `runUnwrapped`, `runSync` outside `endpoints.ts`,
      `effect-host.ts`, `bootstrapApiServer`.
- [ ] No `Observable` in the unit's server-side chain.
- [ ] No `static readonly make`; shape = impl class; `live` declared after the impl.
- [ ] `grep -n "as never\|as unknown as\|@ts-ignore\|@ts-expect-error"` on the touched
      files: **zero**.
- [ ] `npm`-visible deps unchanged (no new package for a few lines).
- [ ] Dead code produced by the change is **deleted** — old helpers, unused shape types,
      unused imports, `@deprecated` tombstones.
- [ ] Specs converted, not deleted. A spec asserting RxJS mechanics becomes a spec
      asserting the same behaviour on a Stream.
- [ ] Comments explain **why**, and rot when the code changes: no comment claiming
      "keeps the RxJS shape" on a Stream.

### Verification (always this, never raw `tsc`/`eslint`)

```bash
# one package, one process, repeated --filter — never a loop
bun x turbo run build:types type-check test --filter=@deployer/<pkg> --continue

# + lint when the unit touched production files
bun x turbo run build:types type-check test lint --filter=@deployer/<pkg> --continue
```

Compare against a stashed baseline before claiming green:

```bash
git stash -q -u
bun x turbo run type-check --filter=@deployer/<pkg> --continue 2>&1 | grep -ac "error TS"
git stash pop -q
```

A count **above** baseline is a regression. A count **below** it is a win — say so.

---

## 9. Current state (as of `6f3087916`)

| Metric | Value |
|---|---|
| `.effect()` handlers | 366 |
| `Context.Service` tags | 380 |
| `static readonly live` | 213 |
| `static readonly make` | **0** |
| Non-generated `.handler(` | 33 across 5 files |
| RxJS files (non-spec) | 24, of which 5 are the intentional browser transport |
| `host.fork` users | 3 |

### Commits in this migration

```
6f3087916  refactor(deployment): the four progress streams are Effect Streams
a000e0461  refactor(runtime): event chain to Streams; Service + .live replaces every make
a9e92f0fb  refactor(docker): container streams are Effect Streams, end to end
fefb279ef  refactor(mesh): every mesh procedure is an .effect(); constructor removed
f37fdc18d  refactor(bff): orchestration procedures yield their services; no runtime bridge
4ee14ef33  refactor(bff): console procedures yield their services; .handler() -> .effect()
b3494c2fc  refactor(effect): no streamToObservable anywhere; the boundary converts instead
a16a2c821  feat(effect): a handler returns a Stream and the boundary converts it
a069784dd  feat(orpc): one wire format, two host shapes for streaming, and an Effect client
3c4ae7a4e  refactor(swarm,fleet): propagate DockerEngine instead of discharging it at the ports
```

### Reference implementations to copy

| Pattern | File |
|---|---|
| procedure `.effect()` + `yield*` services | `apps/api/bff/src/modules/console/controllers/console-control.controller.ts` |
| tag + `.live` impl + derived shape | `apps/api/bff/src/modules/dashboard/services/analytics-read.service.ts` |
| optional fan-out with per-source `sections` | `apps/api/bff/src/modules/shared/services/screen-read.service.ts` (`optional`, `settle`) |
| domain error → boundary-mapped 404 | `apps/api/bff/src/modules/shared/errors/service-not-found.error.ts` |
| Stream poll from a Promise collector | `apps/api/services/runtime/.../containers/runtime/container-streams.ts` |
| mesh fallback on `catchIf` | `apps/api/services/runtime/.../containers/runtime/mesh-fallback.ts` |
| `PubSub` + `Stream.fromPubSub` | `apps/api/services/runtime/.../common/mesh/docker-runtime-mesh-relay.service.ts` |
| N push sources fanning into one Stream | `apps/api/services/runtime/.../containers/mesh/docker-node-mesh.ts` |
| lifecycle loop via `host.fork` | `apps/api/services/runtime/.../common/events/docker-runtime-activity-persistence.service.ts` |
| `defineEffectLayer` | `packages/swarm/src/swarm.layer.ts` |
| Layer metadata validation | `packages/effect/core/src/effect-layer.ts` |
| the boundary's Stream conversion | `packages/nest/effect/src/requirements.ts` (`isStream`) |
| test context helper | `packages/nest/effect/src/testing.ts` (`effectContext`) |

---

## 10. Order of work

1. `docker/domains/images/security/docker-image-security-scan.service.ts` → unblocks
   `streamImageSecurityScan`, then `docker.controller.ts`'s image handlers.
2. `runtime/.../mesh/node-router.ts` (16 sites).
3. `docker.controller.ts` remaining 8 + delete `DockerRuntimeStreamOrchestratorService`'s
   last `.handler()` needs.
4. `deployment/queue/*` pair → the queue's lifecycle becomes `host.fork`.
5. `project` (5 files) then `fleet` (3 files) → their controllers.
6. `shared` supervision + health (7 files).
7. `defineEffectLayer` for `docker`, `node-state`, `system-metrics`; decide on
   `environment`.
8. Documentation: one page per track under `docs/`, linked from
   `apps/doc/content/docs/index.mdx`.

Stop after each numbered item: verify, commit, report the delta against baseline.
