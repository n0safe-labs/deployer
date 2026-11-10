# Implementation plan: wiring the streaming contracts end to end

Scope: `packages/transport/orpc/src/{index.ts,observable/*}`, `packages/mesh/client/src/service-link.ts`,
`apps/api/shared/src/server/service-client.ts`, `packages/contracts/{fleet,bff}`, `apps/api/services/fleet/src/modules/cluster/`,
`apps/web/src/lib/orpc/`.
All paths relative to `/home/sebille/Bureau/projects/tests/deployer/v3`.

Predecessor: [`effect-streaming-contracts.md`](./effect-streaming-contracts.md) established the design and
shipped `streamed()` + `StreamLinkPlugin` + `effectClientFor`. This document is the wiring that makes them
actually run.

Legend: **REAL** = verified in source this session · **REASONED** · **UNVERIFIED** = needs a running stack.

---

## 1. What is already true, measured

| piece | state |
|---|---|
| `streamed()` contract helper | **shipped** (`observable/stream.ts`) |
| `StreamLinkPlugin` (StandardLink form) | **shipped** (`observable/stream-link-plugin.ts`) |
| `ObservableLinkPlugin` (AsyncIterable → Observable) | **existed already** |
| `ServiceClientShape.effectClientFor` | **shipped** |
| `ServiceLinkOptions.plugins` seam | **shipped** (`mesh/client/src/service-link.ts`) |
| `contractPlugin` + `streamTransform` + `streamLinkPlugin` | **shipped** (`observable/{contract-plugin,stream-plugin}.ts`) |
| `effectClientFor` installs the stream plugin (mesh branch) | **shipped** |
| specs | **14 passing** (`stream.spec.ts` 7, `stream-plugin.spec.ts` 7) |
| `build:types` + `type-check` | **53/53** across mesh-client, orpc-utils, shared, svc-\{fleet,project,runtime,node-agent\} |

## 2. What is NOT wired, and why nothing converts today

### 2.1 The plugins are installed on no link — **PARTIALLY FIXED**

Before this plan: `grep -rn "ObservableLinkPlugin" apps packages` returned only its definition and a
re-export. Every link was a bare `OpenAPILink` or a `ClientLink` with no seam.

**Now:** `withLinkPlugins` wraps BOTH branches of `effectClientFor` — mesh and direct HTTP — so a streamed
procedure reaches an Effect caller as a `Stream` on either transport. The mesh branch takes
`ServiceLinkOptions.plugins`; the HTTP branch is wrapped because `OpenAPILink` exposes no `plugins` option at
all (probe result: `NO_PLUGINS_FIELD`), and wrapping `call` is the only seam that reaches every link.

**Browser links are already wired — CORRECTION.** An earlier draft of this document listed them as
missing. Both browser clients install `ObservableLinkPlugin` today:

- `apps/web/src/lib/orpc/index.ts` — in the `Plugins` array, on `FileUploadOpenAPILink`;
- `apps/setup/src/views/lib/orpc.ts:50` — `plugins: [new ObservableLinkPlugin(appContract)]`.

So the browser half of the split works, and switching a contract to `streamed()` does not require any
web change: `ObservableLinkPlugin` already converts an `eventIterator` output to an `Observable`
regardless of which helper authored it.

| site | constructor | plugin now? |
|---|---|---|
| `apps/api/shared/src/server/service-client.ts` — `effectClientFor`, mesh branch | `serviceLink` | **yes** |
| `apps/api/shared/src/server/service-client.ts` — `effectClientFor`, HTTP branch | `OpenAPILink` | **no — the gap** |
| `apps/api/shared/src/server/service-client.ts` — `clientFor` (both branches) | — | no, by design |
| `packages/service-client/src/registry/service-client.registry.ts:159` | `OpenAPILink` | no |
| `apps/web/src/lib/orpc/index.ts` | `FileUploadOpenAPILink` | **yes** |
| `apps/setup/src/views/lib/orpc.ts:32` | `OpenAPILink` | **yes** |

### 2.2 Streams are authored but never converted server-side — **REAL**

`packages/contracts/fleet/modules/cluster/index.ts` has 6 `.output(b => b.observable(...))` procedures;
`events/index.ts` has 1; `bff` has 3. Their controllers return `Observable`s produced ad hoc.

No procedure uses `streamed()`. So the service-to-service path is designed but unused.

### 2.3 The two API shapes coexist but nothing chooses between them — **REAL**

`clientFor` → `ContractRouterClient` (Promise) and `effectClientFor` → `EffectClient`. Both build the same
bare link, so neither gets a plugin.

---

## 3. The wiring, in dependency order

### Step 1 — give a bare `ClientLink` a plugin seam — **DONE**

`ServiceLinkOptions.plugins?: readonly ServiceLinkPlugin[]`, applied by wrapping the returned `call`
(never by rebuilding the relay/grant composition). A plugin-free call is byte-identical to before the
seam existed.

The type is declared STRUCTURALLY on both sides — `ServiceLinkPlugin` in `mesh-client`, `LinkPluginShape`
in `orpc-utils` — deliberately. An earlier attempt imported it across packages; `orpc-utils` does not
depend on `mesh-client` and making it do so for a one-line type points the dependency the wrong way.

**Gate:** met — 7 tests in `observable/stream-plugin.spec.ts` cover conversion, pass-through, unknown
path, and Stream-input encoding.

### Step 2 — `effectClientFor` installs the Stream plugin — **DONE (mesh branch)**

| host | plugin | caller receives |
|---|---|---|
| `effectClientFor`, mesh branch | `streamLinkPlugin(contract)` | `Stream<T, E>` |
| `effectClientFor`, HTTP branch | `streamLinkPlugin(contract)` via `withLinkPlugins` | `Stream<T, E>` |
| `clientFor` (plain async gateway) | none | `AsyncIterable<T>` — today's behaviour |
| browser link (web/setup) | `ObservableLinkPlugin` | `Observable<T>` |

**Gate:** met for the mesh branch — `stream-plugin.spec.ts` proves the conversion, and `clientFor` is
untouched so the 53 existing call sites behave identically.

### Step 3 — author the cluster streams with `streamed()`

Convert the 6 cluster `.observable()` procedures to `streamed()` **only after Steps 1–2 land**, because
until then a service caller would receive an unconverted `AsyncIterable` typed as a `Stream`.

This is a contract change: `.output(b => b.observable(x))` → `.output(b => b.streamed(x))`. The wire
format is identical (`eventIterator` both ways), so no client regeneration is required.

**The real constraint is the TYPE, not the plugin** — see §7. A procedure has one output type, so switching
it to `streamed()` retypes it for EVERY consumer, including the browser. That is why the eight current
streaming procedures stay on `observable()`: they are web-consumed. Use `streamed()` for procedures whose
consumer is a service.

### Step 4 — migrate `nodeResourcesStream` to a fiber

The payoff step, and the only one that touches behaviour:

```ts
// before: Observable + setInterval + runPromiseUnwrapped + provideContext
// after:
nodeResourcesStream(nodeId: string) {
    return Stream.fromEffectSchedule(
        Effect.gen(function* () {
            const fleet = yield* SwarmFleetPort
            return yield* fleet.getNodeResources(nodeId)
        }),
        Schedule.spaced('10 seconds')
    )
}
```

Controller: `return yield* Stream.toAsyncIterableEffect(cluster.nodeResourcesStream(id))`.

Deletes: `setInterval`, `runPromiseUnwrapped`, `Effect.context()`, `Effect.provideContext()`.

**Behaviour change to decide:** the current code logs a failed poll and continues. `fromEffectSchedule`
terminates on failure. Keep polling by wrapping the effect in a `catchAll` that logs, or let it terminate.
This must be an explicit choice in the commit.

---

## 4. Risks, each with its catcher

| risk | catcher |
|---|---|
| Plugin double-conversion (Stream → Observable → Stream) | Step 2 test: installing one plugin only; the two are mutually exclusive per host |
| Web breaks when contracts switch to `streamed()` | Step 3 runs only after the browser plugin is installed; `git diff packages/contracts` reviewed per procedure |
| `serviceLink` behaviour changes | Step 1 wraps `call`, never rebuilds relay/grant logic; test asserts plugin-free output is identical |
| Poll failure now kills the stream | Step 4's explicit decision, asserted by a test |
| Mid-stream errors bypass `.effect()` mapping | per-endpoint `Stream.catchAll` decision (predecessor doc §5) |

---

## 5. What NOT to do

- **Do not** delete `ObservableLinkPlugin` or the `observable()` contract helper. Browser consumers still
  use it; it is the half that keeps RxJS out of the server.
- **Do not** change `clientFor`'s return type. 53 call sites `await` it.
- **Do not** convert `apps/web`'s RxJS. Out of scope; `tanstack-query.ts` is the deliberate adapter.
- **Do not** run Steps 3–4 and Steps 1–2 in the same commit. Steps 1–2 are additive and safe; 3–4 change
  behaviour and generated types.

## 6. Suggested commit split

1. `feat(orpc): give a bare ClientLink a plugin seam` (Step 1 + tests)
2. `feat(api): effectClientFor installs the stream plugin` (Step 2 + tests)
3. `refactor(fleet): author the cluster streams with streamed()` (Step 3, coordinated with web)
4. `refactor(fleet): poll node resources on a fiber` (Step 4, with the failure-policy decision)

Commits 1 and 2 are independently safe and unblock 3. Commit 4 is the one that pays for the whole exercise.

---

## 7. The authoring rule, decided

**`observable()` for web→service. `streamed()` for service→service. The `observable()` INPUT path stays.**

The reason is a contract-level limit, not a runtime one: **a procedure has exactly one output type, so the
shape is chosen per CONTRACT, not per caller.** The runtime conversion works either way —
`ObservableLinkPlugin` already converts any `eventIterator` output, marked or not — but the declared type
reaches every consumer, and the browser cannot consume `Stream` types without taking `effect` as a
dependency.

This was measured, not assumed. Switching `swarmNodeResourcesSchema` to `streamed()` type-checked and ran,
but in `apps/web` it lost element inference: `service` and `task` became implicitly `any` at the call sites,
because the payload was typed `Stream<...>` while the value arriving was an `Observable`. Reverted, and the
reason is recorded in `packages/contracts/fleet/modules/cluster/index.ts` next to that output.

| consumer of a given procedure | helper | caller's type |
|---|---|---|
| browser only | `b.observable(x)` | `Observable<T>` |
| service only | `b.streamed(x)` | `Stream<T, E>` |
| **both** | **not expressible** — pick the browser (`observable`) and let the service hold an `Observable`, or split the procedure into two |

Verified consumers for the eight current streaming procedures: the cluster ones
(`streamSnapshot`, `streamNodeResources`, …) are web-consumed only — `apps/web/src/domains/cluster/endpoints.ts`,
`hooks.ts` — and no service calls them, so `observable()` is correct there today. That will change the first
time a service needs one, and the fix then is a second procedure, not a shared type.

### The input path stays

`observable()` keeps its input direction (`Observable` → `AsyncIterable` in the plugin). Nothing uses it yet —
`grep "\.input(([bi]) => [bi]\.observable" packages/contracts` is empty — but it is the only supported way to
send an Observable-shaped request body, and removing it would have to be undone the first time that is needed.
The same applies to `streamed()` on `.input`, which is implemented and tested but has no production user.

## 8. API facts verified this session

Recorded so they are not re-derived, including one that cost a broken test:

| fact | evidence |
|---|---|
| `StandardLinkOptions.plugins?: StandardLinkPlugin<T>[]` | `@orpc/client/dist/shared/client.JBJwBhR8.d.ts:75` |
| `OpenAPILink` accepts **no** plugins | no `plugins` in its options type |
| an Effect 4 `Stream` has **only** the key `channel` — **no `_tag`** | `Object.keys(Stream.make(1,2))` → `['channel']` |
| duck-typing a Stream must therefore test `channel`, not `_tag` | a `_tag`-based guard silently returns false for every Stream, which broke the input-conversion test until fixed |
| `serviceLink` returns a bare `ClientLink<C>` (`{ call }`) | `service-link.ts:89` |

## 9. Remaining work, in order

1. **Step 3** (author new contracts with `streamed()` where the consumer is a service) — do it per procedure,
   and check who consumes it first (§7).
2. **Step 4** (`nodeResourcesStream` → `Stream.fromEffectSchedule`) per the section above. This is where the
   `setInterval` and the `provideContext` re-entry disappear.

Both change behaviour and should land separately.
