# Streaming contracts: one wire format, two host shapes

Scope: `packages/transport/orpc/src/observable/{stream,stream-link-plugin,link-plugin,contract,event-iterator}.ts`,
`packages/transport/orpc/src/observable/tanstack-query.ts`, `apps/api/shared/src/server/service-client.ts`.
All paths relative to `/home/sebille/Bureau/projects/tests/deployer/v3`.

Legend: **REAL** = read in source or asserted by a test · **REASONED** = follows from REAL facts ·
**UNVERIFIED** = needs a running stack.

---

## 1. The problem

A streaming procedure has two kinds of consumer with incompatible expectations:

| consumer | wants | why |
|---|---|---|
| another Effect service | `Stream<A, E, R>` | interruption, backpressure, typed failures, resource scopes |
| the browser | RxJS `Observable` | no Effect runtime in the client; TanStack Query integration exists |

Writing two contracts would drift. Writing one contract on `Observable` forces effect services to wrap
everything. So: **one wire format, two host shapes, chosen by the plugin the client installs.**

## 2. The wire format is already shared — **REAL**

Both helpers produce the same `eventIterator` schema:

```ts
// observable()  → Schema<Observable<T>, Observable<T>>
// streamed()    → Schema<Stream<T>,     Stream<T>>
// both call @orpc/contract's eventIterator(yields, returns) underneath
```

So a procedure authored either way is wire-compatible, and the difference is purely what the *caller*
holds. `stream.spec.ts` asserts this pairing explicitly.

## 3. Which helper to author with

**Author service-to-service procedures with `streamed()`.** Author browser procedures with `observable()`.
The distinction is a documentation signal, not a wire difference — and it lets each side's link plugin
switch on the right marker symbol.

| | marker | caller receives | conversion site |
|---|---|---|---|
| `streamed()` | `STREAM_DETAILS_SYMBOL` | `Stream` | `StreamLinkPlugin` |
| `observable()` | `OBSERVABLE_DETAILS_SYMBOL` | `Observable` | `ObservableLinkPlugin` |
| plain `eventIterator()` | — | `AsyncIterable` | none |

## 4. The conversion happens under the hood — **REAL**

`StreamLinkPlugin` (`stream-link-plugin.ts`) is the service-to-service half:

```ts
const client = createEffectClient(createORPCClient(link))   // procedures return Effect
const stream = yield* client.someStreamedProcedure(...)      // Stream, not AsyncIterable
```

It converts the decoded `AsyncIterable` into a `Stream` after the codec step, and a `Stream` input into
an `AsyncIterable` before encoding. Non-streaming procedures pass through untouched, so installing it on
a whole contract is safe.

`ObservableLinkPlugin` is the browser half and already existed: it converts `eventIterator` outputs to
`Observable`, and `Observable` inputs to `AsyncIterable`.

**They are mutually exclusive per client.** Installing both would make a service receive an Observable
instead of a Stream. Pick by host at the one place that builds the link.

## 5. Effect-based oRPC client on the API side — **REAL**

`ServiceClientShape` gained `effectClientFor` alongside `clientFor`:

```ts
readonly effectClientFor: <TContract extends RouterContract>(
    name: ApiServiceName,
    contract: TContract
) => EffectClient<ContractRouterClient<TContract>>
```

Why a second member rather than changing `clientFor`:

- **53 existing call sites** use `clientFor` with `await`. Changing its return type is a
  repo-wide break for no behavioural gain on those paths.
- The two are cached separately (`effect:<name>`), because handing a caller the wrong mode silently
  loses interruption and the typed error channel.

Implementation is `createEffectClient(createORPCClient(...))` from `@orpc/effect@2.0.0-beta.46`, the same
construction `packages/mesh/client/src/mesh-client.ts` already uses. It is additively verified: the whole
`svc-project`/`svc-fleet`/`svc-runtime`/`shared` set type-checks with the new member declared.

**Migration rule:** inside an Effect service, prefer `effectClientFor` and `yield*` the call. Keep
`clientFor` for the two remaining shapes: a plain-async gateway (`makeDnsProviderGateway`), and callers
that must `await` inside a non-Effect callback.

## 6. What the tests prove — **REAL**

`packages/transport/orpc/src/observable/stream.spec.ts`, 7 tests:

- `streamed()` marks its schema; a plain schema stays unmarked.
- a marked schema still validates an `AsyncIterable`, so the wire form is accepted directly.
- `streamFromAsyncIterable` emits in order.
- a thrown transport error lands in the caller-chosen error channel (not swallowed).
- **interruption stops the producer** — asserted by interrupting a forked consumer and checking the
  producer stops advancing. One in-flight pull is tolerated; continued polling is not. This is the
  property the `setInterval` implementation could not offer.

## 7. Verified API facts (Effect 4.0.6 / oRPC 2.0.0-beta.46)

| API | status |
|---|---|
| `Stream.toAsyncIterableEffect` | **exists**, `Stream.d.ts:16671` |
| `Stream.toAsyncIterable` | **exists**, `:16689` |
| `Stream.fromEffectSchedule` | **exists**, `:440` |
| `Stream.fromAsyncIterable` | **exists**, `:1159` |
| `Stream.repeatEffectWithSchedule` | **does not exist** |
| `Effect.fork` | **does not exist** — use `Effect.forkScoped` |
| `Fiber.interrupt(fiber)` | **function, not a method** — `fiber.interrupt` is not on the interface |
| `createEffectClient` | **exists**, `@orpc/effect` |

## 8. Open items

1. **`ObservableLinkPlugin` is exported but installed on no link.** Every current link is a bare
   `ClientLink`; the plugins are never supplied. Until a link is built through `StandardLink`, the
   browser path still receives `AsyncIterable` — which `tanstack-query.ts` already accepts
   (`isAsyncIterable`, line 238). Installing the plugins is a follow-up, not a blocker.
2. **`serviceLink` returns a bare `ClientLink`** with no plugin hook, so mesh clients cannot carry
   either plugin yet. Adding `plugins` to `ServiceLinkOptions` is the enabling change.
3. **Per-endpoint error policy is still undefined.** A mid-stream failure happens after the handler
   returned, so `.effect()` cannot map it. Each migrated endpoint must choose `Stream.catchAll` into a
   terminal event, or accept a transport error.
