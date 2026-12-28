# AGENTS.md — @deployer/service-client

Read the root `AGENTS.md` first. This file adds rules specific to this package.

## What this package is

A framework-free client layer that turns an oRPC **contract** into a bound, typed Effect client, so a
consumer writes `yield* identityService.getById(...)` inside an Effect program instead of
threading a link and a path through every call. Nest apps mount it through
`ServiceClientModule`/`ServiceClients` from `@deployer/shared/server`.

```ts
class IdentityService extends BaseClient<typeof identityContract> {
  constructor(binder: ServiceClientBinder) {
    super(binder, { service: "identity", contract: identityContract });
  }
}
// then, inside Effect.gen:
yield* identityService.getById({ ... });
```

## The two moving parts

| Piece                   | Job                                                                                                                                                        |
| ----------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `BaseClient`            | Copies a contract's **leaf** procedures onto the instance as bound, non-enumerable Effect-returning methods, keyed by their path in the router.              |
| `ServiceClientRegistry` | Caches one client per (service, contract), exposes `bindEffect` as the canonical Effect API, adds fresh non-cached `bindEffectWithHeaders` for per-call header overrides, and sets auth headers synchronously **per request** via a fetch hook. |
| `callService`           | One attempt: a deadline (`ServiceTimeout`), a typed unreachable failure, and a retry policy that only replays safe calls.                                  |

## Rules

- **Effect clients are canonical inside Effect code.** `bindEffect(service, contract)`
  and `BaseClient` procedures return lazy `Effect`s that keep the contract's typed error
  channel and abort the underlying request on interruption. `bind` is a deprecated
  Promise boundary kept only for legacy non-Effect callers (the node-agent runtime
  gateway) — do not add new Promise service APIs or new `bind` callers.
  `bindEffectWithHeaders(service, contract, headers)` is the fresh, non-cached Effect
  variant: it merges `options.headers` with `headers` (override wins) for that client
  only, without touching the cache or base options.
- **Flattening is contract-driven, never client-driven.** The oRPC client is a
  `Proxy`: `typeof client === "function"`, `Object.keys(client) === []`, yet
  `client.nested.deep` resolves. Walking that object yields nothing, so the leaf
  list must come from the contract (`collectContractLeaves`).
- **Bound methods are non-enumerable.** They are attached with
  `Object.defineProperty`, so spreading or `JSON.stringify`-ing a client does not
  leak the whole surface.
- **Headers are per request, not per client, and synchronous.** A client is cached per
  (service, contract) because its construction is expensive; the credentials change per
  request, so they are read from the synchronous `ServiceRequestHeaderProvider`
  `(service) => Record<string, string>` in the fetch hook on each request/attempt. Never
  add an Effect header provider — Effect code mints any claim/token before the call and
  supplies it through a fresh synchronous provider.
- **Retries are safe or absent.** A failed connection is replayed only for an
  idempotent method (never POST/PATCH); a `503` uses the same idempotent-only budget.
  A `401` is **never** replayed: claims are minted fresh per call, so the refusal is
  returned as-is (and a POST is never retried). A timeout is never replayed: the request
  may have been applied.
- **Every unary call has a deadline; a stream's deadline is its caller.** `ServiceTimeout`
  is a `bad_gateway`, and the mesh link is wrapped too (`withServiceDeadline`). A procedure
  whose output schema is an `eventIterator`/`observable` stream gets no timer: its call
  resolves with the `AsyncIterable`, so a short request deadline would cut a healthy stream.
  The caller's abort stays attached until the stream ends or is cancelled, which is what
  closes the upstream read. Bounded transport (< 15s) calls still time out on both paths.
- **`FlatLeaves<T, Depth = 3>` is a depth-limited type-level walk.** Three is the
  depth every contract in this repo needs. Deepening it costs compile time
  everywhere the type is instantiated, so raise it only with a measured reason.
- **A name collision is a contract problem, not a client problem.** When two
  namespaces expose the same leaf name, do NOT invent a mangled method name.
  `FlatLeaves` omits the colliding leaves and the matter is reported so it can be
  fixed in the contract. `ProjectClient` is the current example: `crud` / `list` /
  `findById` exist on two namespaces, so they are reached through the raw router.

## Tests

```bash
bun --bun x vitest run
```

`src/client/base-client/base-client.spec.ts` and
`src/client/contract-leaves/contract-leaves.spec.ts` cover binding and leaf collection;
`src/registry/service-client.registry.spec.ts` covers Effect client laziness,
interruption, per-call headers and caching; `src/transport/service-fetch.spec.ts` covers
transport retry and deadline behavior. A change to the flattening rules needs a test
that fails without it.
