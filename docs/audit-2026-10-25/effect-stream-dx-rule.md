# DX rule: a procedure returns a Stream, the boundary converts

Scope: `packages/nest/effect/src/requirements.ts`, `packages/transport/orpc/src/observable/{stream,stream-to-observable,stream-plugin,contract-plugin}.ts`,
`apps/api/services/{fleet,project,runtime}`.
All paths relative to `/home/sebille/Bureau/projects/tests/deployer/v3`.

Predecessors: [`effect-streaming-contracts.md`](./effect-streaming-contracts.md) (the design),
[`effect-streaming-integration-plan.md`](./effect-streaming-integration-plan.md) (the wiring).
This document fixes the **authoring experience**, which those two left as "write a bridge at each site".

Legend: **REAL** = verified by compiler or a passing test this session · **REASONED** · **MEASURED** = counted in the tree.

---

## 1. The rule, in one line

> **A service method returns `Stream.Stream<A, E, R>`. The procedure boundary converts it. Nobody writes a
> bridge at a call site.**

That is now true for `streamed()` contracts, and the conversion for `Observable` contracts is a single
library call rather than a per-endpoint idiom.

---

## 2. What was wrong before

`nodeResourcesStream` looked like this — and every new streaming endpoint would have copied it:

```ts
const context = yield* Effect.context<SwarmPortNeeds>()
return streamWithContext(               // ← a helper the caller had to remember
    Stream.fromEffectSchedule(effect, Schedule.spaced('10 seconds')),
    context,                            // ← the context, captured by hand
    { onError: (e) => { void Effect.runFork(Effect.logWarning(...)) } }
)
```

Three separate things a caller had to get right for one stream. The instructions were "do this each time",
which is exactly what a good abstraction should remove.

---

## 3. What the boundary does now — **REAL**

`procedure()` in `packages/nest/effect/src/requirements.ts` already wraps every `.effect()` handler in
`inBoundary` (actor, correlation, error mapping). It now also inspects what the handler produced:

```ts
const produced = yield* inBoundary(...)
return isStream(produced)
    ? yield* Stream.toAsyncIterableEffect(produced)   // Effect 4.0.6 built-in
    : produced
```

`Stream.toAsyncIterableEffect` is `(Stream<A, E, R>) => Effect<AsyncIterable<A>, never, R>` — it captures
the ambient context itself, which is why the boundary is the right place: the services the stream needs are
already resolved there.

**The guard tests `channel`, not `_tag`.** An Effect 4 `Stream` has exactly one key, `channel`
(`Object.keys(Stream.make(1,2))` → `['channel']`). A `_tag`-based check silently misses every Stream — a bug
that had to be fixed twice this session, once here and once in `orpc-utils`.

---

## 4. The two contract shapes, and what each gives the author

| contract | handler returns | author writes | browser receives |
|---|---|---|---|
| `b.streamed(x)` | `Stream<A, E>` | just the Stream | — (service-to-service) |
| `b.observable(x)` | `Observable<A>` | `streamToObservable(stream)` — **one call** | `Observable<A>` |

**Why `observable()` still needs one call.** The output schema's `InferSchemaInput` is `Observable<A>`, and
`.effect()`'s overload constrains `TReturn extends InferSchemaInput<TOutputSchema>`. Widening the schema's
input type at the type level was attempted and **does not reach that constraint** — the compiler still
rejects a `Stream` return for an `observable()` output. So the choice is:

- one `streamToObservable(...)` call in a service, or
- a cast, or
- relaxing oRPC's `.effect()` overload (out of scope: it is the library's type).

One library call per `observable()` endpoint is the honest minimum. It is not per-*poll*, not per-*event*, and
it takes no context argument.

---

## 5. What the author writes today

```ts
// service — the whole stream, no context plumbing beyond what R already declares
nodeResourcesStream(nodeId: string) {
    return Effect.gen(function* () {
        const fleet = yield* SwarmFleetPort
        const context = yield* Effect.context<SwarmPortNeeds>()
        return streamToObservable(
            Stream.provideContext(
                Stream.fromEffectSchedule(
                    fleet.getNodeResources(nodeId),
                    Schedule.spaced('10 seconds')
                ),
                context
            )
        )
    })
}
```

```ts
// controller — unchanged, no conversion, no context
@Implement(clusterContract.streamNodeResources)
streamNodeResources() {
    return procedure(clusterContract.streamNodeResources)
        .use(requireAuth())
        .effect(function* ({ input }) {
            const cluster = yield* ClusterService
            return yield* cluster.nodeResourcesStream(input.query.nodeId)
        })
}
```

And for a `streamed()` procedure — verified to compile with **no** conversion at all:

```ts
const c = oc.output(streamed(z.object({ a: z.string() })))
export const probe = procedure(c).effect(function* () {
    return Stream.make({ a: 'x' })   // that is the whole handler
})
```

---

## 6. What is left, and why it is not one commit

**MEASURED:** 34 files under `apps/api/services` still import `rxjs` (~15,000 lines), and the event pipeline
is gated by a 999-line base service.

The dependency order that actually works, established by attempting it:

```
1. CoreEventStreamPoolService   (117 lines, 7 callers)   → Stream.share + Stream.unwrap
2. base-event.service.ts        (999 lines)              → the gate: subscribe$ returns Observable
3. abstract-domain-event-stream / base-pooled-event      → thin pass-throughs over (1) and (2)
4. core-event-sync.service      (1105 lines)             → uses all of the above
5. the runtime docker/* cluster (20+ files)              → ReplaySubject + switchMap everywhere
```

Attempting (1) alone broke (3) and (4), because their signatures are `Observable`-typed. So the order is not
optional: **a conversion is only safe once everything below it has been converted**. Reverted the partial
attempt rather than leaving the tree broken.

**`Stream.share` needs `Stream.unwrap`.** It returns `Effect<Stream, never, Scope>`, not a Stream — the
upstream needs a scope to live in. Verified at `Stream.d.ts` and used in `Stream.unwrap(Stream.share(...))`.

---

## 7. Rules for whoever continues this

1. **Never** widen a contract to `Observable | Stream`. A procedure has one output type; a union makes every
   consumer narrow, and the browser still cannot take `effect`.
2. **Convert bottom-up.** A file is convertible when everything it calls already returns a Stream.
3. **Keep one conversion per `observable()` endpoint**, at the service, not in the controller and not per poll.
4. **Do not test a Stream with `_tag`.** Check `channel`.
5. A converted service should not import `rxjs` at all. That is the completion signal for a file, and it is
   greppable: `grep -l "from 'rxjs'" apps/api/services --include=*.ts | grep -v spec`.

---

## 8. Verified this session

| claim | evidence |
|---|---|
| a `Stream` return satisfies a `streamed()` output | probe compiled with zero errors |
| a `Stream` return does **not** satisfy an `observable()` output | TS2345 on the handler generator |
| widening `observable()`'s `Schema` input does not fix that | re-probed after the change: same TS2345 |
| `Stream.toAsyncIterableEffect` exists | `Stream.d.ts:16671` |
| `Stream.share` returns `Effect<Stream, never, Scope>` | `Stream.d.ts` |
| an Effect 4 Stream has only `channel` | `Object.keys(Stream.make(1,2))` |
| `catchAll` does not exist; `catchCause` does | `Stream.d.ts:6284`, `Effect.d.ts:5218` |
| `Effect.fork` does not exist; `forkScoped` does | `Effect.d.ts:17210` |
| specs | 488/488 in `@deployer/orpc-utils`, incl. 23 in `src/observable/` |
