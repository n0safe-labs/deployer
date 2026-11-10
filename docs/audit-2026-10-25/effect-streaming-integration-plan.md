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

**Now:** the mesh branch of `effectClientFor` installs `streamLinkPlugin(contract)`, so a streamed
procedure called by an Effect service arrives as a `Stream`.

**Still missing — the direct-HTTP branch.** `OpenAPILink` is a convenience wrapper and takes no plugins;
oRPC exposes them on `StandardLink` (`StandardLinkOptions.plugins?`, verified at
`@orpc/client/dist/shared/client.JBJwBhR8.d.ts:75`). A node with no agent therefore still receives an
`AsyncIterable` from a streamed procedure. Rebuilding that branch on `StandardLink` is the remaining work,
and it is the only place a plugin cannot reach today.

**Still missing — the browser link.** `apps/web/src/lib/orpc/` and `apps/setup/src/views/lib/orpc.ts`
construct `OpenAPILink` directly with no `ObservableLinkPlugin`, so they also receive `AsyncIterable`.
That is survivable (`tanstack-query.ts:238` accepts it) but it means the declared `Observable<T>` type is
not what the value is. Installing the plugin there is a prerequisite for Step 3.

| site | constructor | plugin now? |
|---|---|---|
| `apps/api/shared/src/server/service-client.ts` — `effectClientFor`, mesh branch | `serviceLink` | **yes** |
| `apps/api/shared/src/server/service-client.ts` — `effectClientFor`, HTTP branch | `OpenAPILink` | no |
| `apps/api/shared/src/server/service-client.ts` — `clientFor` (both branches) | — | no, by design |
| `packages/service-client/src/registry/service-client.registry.ts:159` | `OpenAPILink` | no |
| `apps/web/src/lib/orpc/*` | `OpenAPILink` | no |
| `apps/setup/src/views/lib/orpc.ts:32` | `OpenAPILink` | no |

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
| `effectClientFor`, HTTP branch | none available | `AsyncIterable<T>` |
| `clientFor` (plain async gateway) | none | `AsyncIterable<T>` — today's behaviour |
| browser link (web/setup) | none yet | `AsyncIterable<T>` |

**Gate:** met for the mesh branch — `stream-plugin.spec.ts` proves the conversion, and `clientFor` is
untouched so the 53 existing call sites behave identically.

### Step 3 — author the cluster streams with `streamed()`

Convert the 6 cluster `.observable()` procedures to `streamed()` **only after Steps 1–2 land**, because
until then a service caller would receive an unconverted `AsyncIterable` typed as a `Stream`.

This is a contract change: `.output(b => b.observable(x))` → `.output(b => b.streamed(x))`. The wire
format is identical (`eventIterator` both ways), so no client regeneration is required — but the generated
types change from `Observable<T>` to `Stream<T>`, which will break web consumers unless the browser link
installs `ObservableLinkPlugin` first.

**Ordering constraint:** browser plugin (Step 2, web side) must land before or with this step.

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

## 7. API facts verified this session

Recorded so they are not re-derived, including one that cost a broken test:

| fact | evidence |
|---|---|
| `StandardLinkOptions.plugins?: StandardLinkPlugin<T>[]` | `@orpc/client/dist/shared/client.JBJwBhR8.d.ts:75` |
| `OpenAPILink` accepts **no** plugins | no `plugins` in its options type |
| an Effect 4 `Stream` has **only** the key `channel` — **no `_tag`** | `Object.keys(Stream.make(1,2))` → `['channel']` |
| duck-typing a Stream must therefore test `channel`, not `_tag` | a `_tag`-based guard silently returns false for every Stream, which broke the input-conversion test until fixed |
| `serviceLink` returns a bare `ClientLink<C>` (`{ call }`) | `service-link.ts:89` |

## 8. Remaining work, in order

1. **Browser link**: install `ObservableLinkPlugin` in `apps/web/src/lib/orpc/` and
   `apps/setup/src/views/lib/orpc.ts`. Prerequisite for Step 3 — without it, switching contracts to
   `streamed()` would hand the web an unconverted `AsyncIterable`.
2. **HTTP branch of `effectClientFor`**: rebuild on `StandardLink` so the plugin reaches it, or accept
   the gap and document it per call site.
3. **Step 3** (contracts → `streamed()`) and **Step 4** (`nodeResourcesStream` → `fromEffectSchedule`)
   per the sections above.

Nothing in 1–2 changes behaviour; 3–4 do, and should land separately.
