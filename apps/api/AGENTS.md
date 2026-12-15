# AGENTS.md — apps/api (BFF + services)

Read the root `AGENTS.md` first. This file adds rules specific to `apps/api`.

## What this app tree is

`apps/api` is the **new architecture**: one BFF, the shared platform package,
five domain services, plus the node agent and the boot orchestrator. All NestJS,
all sharing `@deployer/shared`.

```
apps/api/
  shared/                  @deployer/shared — the internal platform package
  tier/
    bff/                   @deployer/bff        — the ONLY public HTTP surface
    health/                @deployer/svc-health
    identity/              @deployer/svc-identity
    project/               @deployer/svc-project
    runtime/               @deployer/svc-runtime
    fleet/                 @deployer/svc-fleet
    node-agent/            @deployer/svc-node-agent
    orchestrator/          @deployer/svc-orchestrator
```

The **monolith that used to live at `apps/api` was removed** and this tree took its
place: this is the only API. The monolith's last state is recoverable from git
(commit `6f5059d8`, `git show 6f5059d8:apps/api/<path>`); anything you need from it
is ported here, never imported.

## The two rules that decide every placement

1. **A service owns entities.** If a change alters what a row means, what invariant
   holds, or what may be written, it belongs in a service.
2. **The BFF owns screens.** If a change alters what a screen needs or how a
   payload looks for the UI, it belongs in the BFF.

**The BFF is not a proxy.** It never forwards a request one-to-one. It calls the
services it needs — often several — and composes the answer the screen wants. A BFF
endpoint that is a single pass-through call is a design smell: either the payload
belongs to the UI (fix it here) or the rule belongs to a service (move it there).

## The shared package

`shared/` is `@deployer/shared`, reached with the app's own aliases:

| Specifier                        | Resolves to                                   |
| -------------------------------- | --------------------------------------------- |
| `@/*`                            | the app's own `src/*` — never outside the app |
| `@deployer/shared/core/*`        | `shared/src/core/*`                           |
| `@deployer/shared/config/*`      | `shared/src/config/*`                         |
| `@deployer/shared/auth`          | `shared/src/auth.ts`                          |
| `@deployer/shared/e2e-harness/*` | `shared/src/e2e-harness/*`                    |

Shared is consumed as a package, by name. An app's `tsconfig.json` has
`rootDir: "./"` and no `paths` entry that reaches into `../shared/src`; a path
that points outside the app is how a service quietly compiles another package's
source. Inside `shared`, imports are relative — the package must not depend on a
consumer's aliases.

Ownership rule: **the BFF and every service import `shared`; `shared` imports
NOTHING from an app.** It is a leaf. A `shared` file that imports `@/modules/...`
is a layering bug.

> **Never reach `shared` through the `@deployer/shared` package name from inside
> `shared` itself.** That loads the module twice (two class objects), which Nest
> reports as an unresolvable provider.

## Contracts

Each service has its own contract package, and a service imports **only its own**:

| Package                            | Owner                                                                                                                                                                                  |
| ---------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `@deployer/contracts-entities`     | shared entity schemas                                                                                                                                                                  |
| `@deployer/contracts-common`       | schemas shared across domains                                                                                                                                                          |
| `@deployer/identity-contracts`     | `svc-identity`                                                                                                                                                                         |
| `@deployer/project-contracts`      | `svc-project`                                                                                                                                                                          |
| `@deployer/runtime-contracts`      | `svc-runtime`                                                                                                                                                                          |
| `@deployer/fleet-contracts`        | `svc-fleet`                                                                                                                                                                            |
| `@deployer/health-contracts`       | `svc-health`                                                                                                                                                                           |
| `@deployer/node-agent-contracts`   | `svc-node-agent`                                                                                                                                                                       |
| `@deployer/orchestrator-contracts` | `svc-orchestrator`                                                                                                                                                                     |
| `@deployer/setup-contracts`        | `svc-orchestrator` (setup session/relay)                                                                                                                                               |
| `@deployer/bff-contracts`          | the BFF's own procedures (setup/test), screens, and the template SCREEN contract (composed reads + gated writes); the full template contract is owned by `@deployer/project-contracts` |

`@deployer/contracts-entities` is the shared entity (Zod) package; there is no
combined all-services API contract package. A router combining every service
exceeds TypeScript's declaration-serialization limit (TS7056), so it is composed
per-app in `src/orpc/app-contract.ts`, where `declaration` is false. The two
copies of that composition are kept identical by
`scripts/check-service-surface-parity.ts`.

See `packages/contracts/AGENTS.md` for the full contract rules.

## Structure — every app is the same shape

```
<app>/
  package.json   tsconfig.json   eslint.config.ts   vitest.config.mts
  src/
    main.ts          composition root: calls bootstrapApiServer, listen, shutdown hooks
    app.module.ts    the root module — imports only (bff.module.ts in the BFF)
    modules/         one folder per domain
```

NestFactory options are not per-app: `main.ts` calls `bootstrapApiServer` from
`@deployer/shared/server`, which owns `apiAppOptions()`.

Per-module structure, feature-first (never layer-first):

```
src/modules/<module>/
  <module>.module.ts
  <module>.ports.ts                     Context.Service tags (where needed)
  <module>.failures.ts / .errors.ts     domain failures/errors (extend AppError)
  controllers/<entity>.controller.ts    thin: binds a contract, delegates
  services/<entity>.service.ts          business rules, orchestration
  repositories/<entity>.repository.ts   Drizzle only — no business rules
  ports/  rules/  domain/               where used, same roles
```

Layering is one-directional: `controller → service → repository`. A repository
never calls a service; a service never touches Drizzle; a controller never
contains a rule.

**One class per file.** No multiple exported classes in one file.

### The module dir is the scope

`tier/<svc>/src/modules/<module>/` is the whole scope: `<module>.module.ts` stays at its root with the entry wiring, and everything else lives in a role folder — `controllers/`, `services/`, `repositories/` (Drizzle only), `ports/` (`Pick<…>` + `Context.Service` tag), `rules/`.

- **Never `module/module/`.** A folder repeating the module name is a defect, not a sub-scope: its files belong one level up, in the module dir.
- **A shared concept lives once**, in `shared/src/core/<scope>/` (`authz`, `modules`, `observability`, `orpc`). A per-tier copy is a defect — import it from `@deployer/shared/core/<scope>` instead of forking it.
- **Pair folder only when a dir holds ≥3 unrelated pairs.** Until then the files sit in the module dir beside their subject; a `services/` folder with one file is noise.
- **`main.ts` and the root module (`app.module.ts`, `bff.module.ts` in the BFF) are pinned composition roots.** They are wired by `package.json` (`main`, `start`) and the specs; never rename or move them.

Full placement rules: [`docs/architecture/19-file-structure.md`](../../docs/architecture/19-file-structure.md).

## Effect services are provided as tags

A package's Effect service reaches Nest as `{ provide: Tag, useClass: Tag.live }` (or `useFactory: (…) => new Tag.live({ … })`
for a stateful service) and is injected with `@Inject(Tag)`; there is no `make<X>` factory, no `serviceOver` and no
Promise face per feature (see `shared/AGENTS.md`).

## Effect contexts belong to the module

A module declares what its `.effect()` handlers may `yield*` by extending
`createModuleContext` (`@deployer/nest-effect`):

```ts
export class UserDomainModule extends createModuleContext(
    {
        controllers: [UserController],
        providers: [{ provide: UserService, useClass: UserServiceImpl }],
        exports: [UserService],
    },
    DatabasePort
) {}
```

- The context is the union of the module's own `Context.Service` providers, the
  contexts of the wrapped modules it `imports`, and any extra keys passed after
  the metadata. There is no app-wide service map: a handler can only yield what
  its own module declared.
- A controller reads it as `UserDomainModule[EffectContextOf]`:
  `.use(requireAuth()).use(UserDomainModule[EffectContextOf]).effect(...)`.
  Apply it **after** `requireAuth()` — the auth middleware merges the context and
  otherwise erases the Effect services.
- Root modules extend it too, so their context is the union of what they import.

### Endpoint requirements (`procedure()`) — `health` is the reference

New controllers declare nothing: `procedure(contract).effect(...)` returns the `R` of the body in the procedure's type,
and `createModuleContext` reads it off the controller class.

```ts
import { procedure } from "@deployer/nest-effect";

@Implement(healthContract.check)
check() {
  return procedure(healthContract.check).effect(function* ({ context }) { ... });
}
```

- Visibility follows Nest: own `providers` + the **`exports`** of imported modules + global modules. A module that
  needs a service imports the one that exports it; a parent cannot resolve a child.
- `[UnmetRequirementsOf]` is a union of `[controller, services]` pairs, so the root error names both:
  `Missing<[HealthController, HealthService]>`.
- `bootstrapApiServer({ rootModule })` only accepts a root whose requirement set is empty.
- `EffectRuntime.contextFor(executionContext.getClass())` gives a request the context of the module that owns the
  controller. `EFFECT_SCOPE_REPORT=1` prints what each controller would lose if a service flipped today.
- Globals: `createGlobalModule(metadata, ...services)` / `declareModule(Module, { ..., global: true })`. Foreign modules
  use `declareModule(Module, { provides, exports })`; claims are validated against Nest's metadata at import time.
- A service that needs a shared Nest service yields a **port**: `src/core/ports/<kebab>.port.ts`
  holds `Pick<RealClass, "method">` + a `Context.Service` tag, and the module provides
  `{ provide: Tag, useExisting: NestClass }`. The port names only the methods the
  Effect layer may use, so a service cannot reach the rest of the shared class.
- **A service is a constant its own module provides**: `{ provide: UserService, useClass: UserService.live }`.
  One class declares and implements it — the tag extends `Context.Service<Tag, Shape>()("scope/Name")` and carries
  `static readonly live = class UserServiceImpl implements Shape { … }`. Collaborators (the repository, the ports)
  are yielded from the Effect context inside each method, so the implementation takes no constructor arguments,
  nothing is built at the root, and there is no `forRoot({ layers })`, no `*.layers.ts`, no exported `make…`
  factory. A method body is `return Effect.gen(function* () { … });`; annotate it `: ReturnType<Shape["member"]>`
  when inference would widen a literal union or when it references the class itself (a self-reference makes the
  whole `live` type `any`). A state field is `private`, never `#private`: a spec overrides one method with a `Proxy`
  over the instance, and a `#` field cannot be read through a proxy. Any state the class owns (a map, a store, a
  counter) is a constructor argument with a default, so the module wires nothing and a spec passes its own — there is
  no separate `xOver(state)` factory returning the shape. `serviceOver(Collaborator, make)` is **not** an allowed form
  any more: convert the file to `live` when you touch it. A spec instantiates the class:
  `provideTo(new Service.live(), (e) => e.pipe(Effect.provideService(Tag, fake)))`.
- **The logic lives in the class that declares it — no forwarding, no ports record, no single-use generics**
  (`docs/architecture/service-implementation-rule.md` is the normative rule). Concretely, in the same file that
  declares the shape there must be **no** `type Ports = { … }` record, **no** `const portsOf = Effect.gen(… yield*
each tag …)`, **no** `implOverPorts(ports)` / `implOverX(deps)` function returning the shape, and **no**
  `export type XPorts = A | B | C` union used only to spell the requirement channel. A method yields the
  collaborator it needs at the point it needs it (`const lanesPort = yield* IngressLanesPort`), and a method whose
  whole body is `Effect.flatMap(deps, (p) => otherImpl(p).method())` is a bug: inline the logic. Two things stay
  allowed: a **plain function with no collaborators** (a projection: `planLaneDnsRecords(lanes, facts)`), and a
  **`private` helper method on `live`** shared by several operations, which names the tags it yields in its own
  return type. When a method calls a private helper, write the body `Effect.gen({ self: this }, function* () { … })`
  — a bare `function*` has no `this`. Ports stay as **tags** where a Nest-owned class is behind them; the tags are
  yielded per operation, never assembled into a record.
  `apps/api/tier/fleet/src/modules/reachability/services/ingress-edge/ingress-edge.service.ts` (`IngressEdgeService`) and
  `apps/api/tier/health` are the references. Check a file with:
  `grep -rnE "^type Ports = \{|satisfies Ports|function implOver|const portsOf" <file>`.
- **A `forRoot` that declares its module must declare its services — twice.** `declareModule(metadata, claims)` carries
  the generics in phantom symbol properties (`ExportsOf`, `EffectContextOf`, `UnmetRequirementsOf`), so two things erase
  them: writing `: DynamicModule` on `forRoot` drops the intersection (`ReturnType` becomes a bare `DynamicModule`), and
  an empty claims object (`{}`, or only `{ global: true }`) declares no provider and no export. Either one makes the
  import contribute `never` to the importer's context and to the requirement gate — silently, because
  `ImportedServices`/`ImportedUnmet` map an unannotated module to `never` instead of erroring. `provides` lists the
  module's `Context.Service` tags (plain classes and symbol tokens cannot be claimed), `exports` what its importers may
  yield, and the return type is left inferred (`declareModule` produces `DeclaredModule<…>`). `HealthModule.forRoot` is
  the reference. `bun run check:module-claims` enforces both halves (no `: DynamicModule` on a `declareModule` return, and
  every call names `provides` and/or `exports`), plus a third: no plain `@Module` may list a `Context.Service` in its
  providers or exports — `ConfigurableModuleClass` is the one exemption, because its `forRoot` builds a fresh dynamic
  module per app and there is no class-level metadata to claim.
- **A service that owns something with a lifetime declares it in its shape.** The shape extends
  `ServiceLifecycleShape` (`onStart`, `run`, `onStop`) and the module adds `serviceLifecycle(Tag)` from
  `@deployer/nest-effect`; one runner calls `onStart`, forks `run`, and on shutdown interrupts the fiber _before_
  `onStop`. No `OnModuleInit` / `OnModuleDestroy` on the service, no per-service adapter class, and a tag that declares
  none of the three is a compile error at the provider. `HealthRegistry` is the reference. A class whose fields ARE the
  resource (a constructor-built handle holding a `Scope`) stays a provider and owns its own hooks — but the Effect work
  still lives in the package's shape, not in the hook body.
- Something that needs real construction stays an ordinary Nest provider, still under its Effect tag:
  a pool-bound database handle (`{ provide: ProjectDb, useFactory: makeProjectDb, inject: [GlobalDatabaseService] }`),
  an event bus over the shared stream pool, or anything with a lifetime (a timer, a fiber: a registration the
  module builds with `useFactory`, returning a handle with the shutdown hook, like `startIngressDnsReconciler`). Keep a module's providers next to
  the controllers that use them; the root only imports `EffectRuntimeModule`.

`createOrpcModule({ extraContext })` still puts the runtime `Context` under
`effect/context` per request; `extraContext.inject` is a tuple, so `resolve`
receives typed instances with no cast.

## Workflows

```bash
# Per app, from the app directory:
bun --bun run type-check
bun --bun run lint
bun --bun x vitest run            # all suites
bun --bun x vitest run <pattern>  # one spec
```

The suites share one local SQLite file. **Run them sequentially** — in parallel
they fail with `database is locked`, which looks like a real failure.

The BFF also has a parity check; run it from the repo root:

```bash
bun --bun scripts/check-service-surface-parity.ts   # fails if the two copies diverge
```

## Boundaries

- Do **not** recreate the removed monolith or import from the deleted `@deployer/contracts-entities`.
- Do **not** add a bridge, alias export, or shim to a removed package. Replace, never bridge.
- Do **not** put a single class in a file named after a folder, and do not put
  several classes in one file.
- `shared/` must stay app-agnostic: if it needs a service's type, it needs a
  contract package instead.
