# Audit: `DockerEngine` requirement propagation — why a "global" service still needed a discharge proxy

Scope: `apps/api/shared/src/core/modules/swarm/swarm.module.ts`, `packages/swarm/src/{cluster,fleet,participation,join}/*.ts`,
`packages/swarm/src/swarm.layer.ts`, `packages/nest/effect/src/{create-module-context,effect-runtime,requirements}.ts`,
`apps/api/services/fleet/src/modules/cluster/**`, `apps/api/services/fleet/src/modules/enrollment/**`,
`apps/api/services/runtime/src/modules/runners/swarm/**`.
All paths relative to `/home/sebille/Bureau/projects/tests/deployer/v3`.

Method: source read + types probed by compiling throwaway files (`tsc --noEmit`) + transitive import-graph walk of
`FleetServiceModule`. No running stack was required to reach the conclusions below.

Legend: **REAL** = verified by compiler or by walking the graph · **REASONED** = follows from REAL facts but not
independently measured · **WRONG** = a claim that circulated in this investigation and was disproved.

---

## 1. What the symptom looked like

A swarm service declares its dependency on the Docker engine per call:

```ts
// packages/swarm/src/cluster/swarm-cluster.ts:20-30  [REAL]
export type SwarmClusterShape = {
    readonly assertClusterReady: () => Effect.Effect<void, SwarmUnavailable | DockerError, DockerEngine>
    //                                         11 more members, every one carrying ^^^^^^^^^^^^ in R
}
```

and earns it inside each member (`const engine = yield* DockerEngine`, 27 occurrences in that file **REAL**).

A *port* is a single tag so consumers name one thing:

```ts
// apps/api/services/fleet/src/modules/cluster/cluster.ports.ts
export class SwarmClusterPort extends Context.Service<SwarmClusterPort, SwarmClusterShape>()(
    'fleet/SwarmClusterPort'
) {}
```

With `{ provide: SwarmClusterPort, useExisting: SwarmCluster }`, `ClusterService`'s body infers
`SwarmClusterPort | DockerEngine`, which does **not** satisfy its own declaration of `SwarmClusterPort`.
Every caller inherits `DockerEngine`. The trap looked like "a global service is not being resolved".

---

## 2. The three facts that decide it

### 2.1 `Effect`'s `R` parameter is contravariant — **REAL**

```ts
type Fewer = Effect.Effect<void, never, never>
type More  = Effect.Effect<void, never, DockerEngine>
// Fewer is NOT assignable to More. Proven: TS2322.
```

Consequence: **a body needing more than its declared `R` cannot implement that declaration.** This is a type
constraint; global availability cannot relax it, because `R` is part of the *declared return type*, not of the
environment in which the effect will run.

### 2.2 The runtime and the type audit disagreed about globals — **REAL**

| path | globals counted? |
|---|---|
| `EffectRuntime.buildScope` (`packages/nest/effect/src/effect-runtime.ts:200-232`) | **yes** — `for (const candidate of this.modules.values()) if (candidate.isGlobal) …` |
| `VisibleServices` (`packages/nest/effect/src/create-module-context.ts:138`) | **no** — `OwnServices<M> \| ImportedServices<M['imports']>` |

`Ambient` (`packages/effect/core/src/actor.ts:52`) is only `CurrentActor | Correlation | HttpRequest`, so
`DockerEngine` was not subtracted there either.

This asymmetry is real, but it is **not** what forced the discharge. It is also deliberate: the audit reports
module-local requirements, and `ResolveGlobals` (`requirements.ts:364`) subtracts globals once, at the composition
root, where `assertRequirementsMet` runs.

### 2.3 `CoreDockerModule` was not in fleet's module graph — **REAL, and it is the root cause**

```
$ # transitive walk from apps/api/services/fleet/src/app.module.ts
CoreDockerModule in fleet graph: False
```

`buildScope` adds a global's providers only if the module is **instantiated**, and Nest instantiates a module only
when something imports it. Fleet imported neither `CoreDockerModule` nor anything that reaches it. So at runtime,
in a fleet module scope, `DockerEngine` was genuinely absent from the Effect context.

`{ provide: SwarmClusterPort, inject: [SwarmCluster, DockerEngine], useFactory: … }` worked anyway, because Nest's
*injector* resolves `DockerEngine` app-wide once **any** module imports `CoreDockerModule` — `svc-runtime` does.
That is precisely the mismatch: Nest's DI could see the engine; the Effect context could not.

> **The discharge proxy was compensating for a missing import, not for a variance problem.** It rebound an instance
> obtained through Nest's injector so a port could look single-tagged while its runtime context lacked the service.

---

## 3. Claims that were checked and are **WRONG**

These appeared during the investigation and are recorded so they are not re-derived:

| claim | status |
|---|---|
| "`SwarmClusterImpl` captures the engine with `constructor(private readonly docker: DockerEngineShape)`" | **WRONG.** `grep -rn "constructor(" packages/swarm/src/` → one hit, `swarm-leadership.ts:68`. The cluster/fleet/participation impls have no constructors. |
| "`makeSwarmServices(docker, …)` builds the services with one shared engine" | **WRONG.** `packages/swarm/src/compose.ts` does not exist; removed in `a1fba7abf`. |
| "The committed branch already has the better architecture (constructor capture)" | **WRONG.** `HEAD` has per-call `yield* DockerEngine` and `SwarmLayer`; the constructor/discharge story never existed in git. |
| "`Layer.scoped` can host the binding" | **WRONG for Effect 4.0.6.** `Layer.scoped` does not exist; `Layer.effectContext` is the scope-aware constructor. |
| "`useFactory`'s return type is checked against `provide`" | **WRONG.** `ProviderEntry` is `NonNullable<ModuleMetadata['providers']>[number]`; Nest types `useFactory` as `any`. A mismatched factory compiles at the module and fails at the consumer. |
| "`Stream.toObservable` exists" | **WRONG for Effect 4.0.6.** No such export (see the RxJS migration roadmap). |

---

## 4. The resolution shipped

One edge, six lines, in `apps/api/shared/src/core/modules/swarm/swarm.module.ts`:

```ts
import { CoreDockerModule } from '../docker/docker.module'

imports: [
    NodeStateModule,
    // CoreDockerModule is IMPORTED, not merely assumed: it is @Global, but a global module's
    // providers exist in the container only once something in the app imports it. Swarm's layer
    // requires `DockerEngine`, so that something has to be here.
    CoreDockerModule,
    EnvModule,
    MeshNodeModule,
],
```

Verified: `CoreDockerModule in fleet graph: True`, and `build:types type-check test` green across
`@deployer/swarm`, `@deployer/nest-effect`, `@deployer/shared`, `@deployer/svc-fleet`, `@deployer/svc-runtime`.

Then the discharge machinery was deleted (`dischargeEngine`, `EngineDischarged`, `DelegatedSwarmServices`,
`provideEngine`) and the ports became plain aliases:

```ts
{ provide: SwarmClusterPort,     useExisting: SwarmCluster }
{ provide: SwarmFleetPort,       useExisting: SwarmFleet }
{ provide: SwarmParticipationPort, useExisting: SwarmParticipation }
```

…which is only *honest* because the shapes now propagate their requirement instead of hiding it.

---

## 5. The rule, stated once

An Effect service's `R` is a **contract**, not a hint. Three options, pick one per service, and be explicit:

| option | port shape | who resolves `DockerEngine` | cost |
|---|---|---|---|
| **A — propagate** (chosen) | the package's own shape | the ambient module context, at call time | consumers' `R` grows by the collaborators |
| B — bind at layer | discharged shape | the layer, once per module Scope | one artefact per service; impl may not yield the engine |
| C — discharge at the port | discharged shape | a `useFactory` proxy | two representations of one value; deleted here |

Under **A**, a consumer that crosses into a non-Effect boundary (`runPromiseUnwrapped`, `setInterval`, an RxJS
subscriber) must capture the context and supply it explicitly:

```ts
const context = yield* Effect.context<SwarmPortNeeds>()
runPromiseUnwrapped(cluster.listSwarmNodes().pipe(Effect.provideContext(context)))
```

That `provideContext` is the *tell* that the code has left the fiber. It is the migration target for the RxJS
roadmap in [`effect-stream-migration-roadmap.md`](./effect-stream-migration-roadmap.md).

---

## 6. Open items

1. **`VisibleServices` excludes globals while `buildScope` includes them.** Left as-is: the root gate compensates
   via `ResolveGlobals`, and subtracting globals module-locally would weaken a useful signal. Revisit only if a
   module repeatedly needs a global it does not import — that is usually a missing edge, as here.
2. **`cluster.service.ts` declares `SwarmPortNeeds`** (`DockerEngine | SwarmCluster | SwarmParticipationPorts`)
   rather than listing each collaborator. If a third consumer appears, promote it to a shared type.
3. **`svc-runtime`** still supplies the engine at its own call sites
   (`swarm-runtime-runner.service.ts`, `Effect.provideService(cluster.assertClusterReady(), DockerEngine, docker)`).
   Legitimate there — it holds `this.docker` — but it becomes unnecessary once that file's streams move onto
   fibers (roadmap phase 3).
4. **A guard would prevent recurrence:** a test asserting that every module whose providers declare a global
   service actually imports that global module. Not written; noted here.
