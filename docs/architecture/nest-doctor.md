# Nest Doctor

> **Status:** developer tooling. CI prints the static scan as an informational report; it is deliberately not a blocking gate until coverage has been calibrated against every dynamic Nest module in the repository.

Nest Doctor gives the API monorepo one diagnostic surface for Nest dependency injection, module visibility, controllers, routes, Effect Layer requirements and service boundaries. It complements the existing narrow gates (check:di-graph, check:di-imports, check:global-modules, check:module-claims and check:effect-runtime); it does not replace them.

## Commands

Run from the repository root:

~~~bash
# Scan all Nest source under apps/ and packages/
bun run doctor nest scan

# Limit analysis to one API service; shared API modules and packages remain in scope
bun run doctor nest scan --project svc-orchestrator

# Print the Nest module graph as Mermaid
bun run doctor nest graph

# Emit a machine-readable analysis or GitHub Code Scanning SARIF
bun run doctor nest scan --format json
bun run doctor nest scan --format sarif

# Find providers and diagnostics involving a token
bun run doctor nest references ServiceClients

# Explain a rule or finding ID in the current scan
bun run doctor nest explain NDI-001

# Parse a saved NEST_DEBUG=1 log; use --file - to read stdin
bun run doctor nest logs --file /tmp/nest.log
docker compose logs svc-orchestrator | bun run doctor nest logs --file -
~~~

The scanner returns a report by default. To use it as an exit-code gate locally, pass --fail-on error or --fail-on warning. Do not add that mode to CI without reviewing its findings: dynamic module registrations and external providers are intentionally reported as unverified rather than guessed.

## What it inspects

### Static source analysis

The analyzer parses TypeScript syntax; it does not execute application code. It imports the classic compiler API through the `typescript-api` alias (TypeScript 6.0.3) inside the `tooling/doctor` workspace, while the repository's normal `typescript` dependency remains on TypeScript 7. TypeScript 7.0 does not expose the classic in-process Compiler API, so the compatibility dependency belongs to this CLI rather than the `@deployer/nest-effect` runtime package. <https://devblogs.microsoft.com/typescript/announcing-typescript-7-0/>

- Nest @Module declarations and the repository's createModuleContext / createGlobalModule composition helpers.
- Module imports, providers, controllers, exports, global modules and module-import cycles.
- Class providers, useClass, useExisting, factory inject arrays and constructor dependencies.
- @Inject(), @Optional(), type-only imports and interface/type-alias constructor types that do not emit a runtime token.
- Effect Layer objects with statically visible provides and requires arrays, including a Layer imported from another source file.
- Controller decorators and HTTP/message route decorators (Get, Post, Put, Patch, Delete, Options, Head, All, Sse, MessagePattern, EventPattern).
- API source boundaries: shared code importing a service, or one API service importing another service's implementation.
- Controller placement and repeated module-scope folders.

The analyzer distinguishes a provider being present somewhere in the repository from being visible to a particular module. For a consumer module, the static visibility set is its own providers, exports of its direct imports (including re-exported modules), and exports of global modules reachable from a discovered bootstrap root.

### Runtime log analysis

The logs command understands Nest InjectorLogger messages:

- Resolving dependency X in the Y provider
- Looking for X in Module
- Found X in Module
- UnknownDependenciesException

It groups searches by consumer and token, extracts the failed constructor index and module name when present, and turns the result into a concise diagnostic. Enable the trace with NEST_DEBUG=1 in the service environment.

### Graph and output

- Terminal output includes a stable rule ID, file/line, confidence, evidence and suggested investigation.
- JSON output includes modules, imports, providers, controllers, route records, dependency edges and findings.
- Mermaid output visualizes modules, providers, controllers, routes and observed static dependency edges.
- SARIF output can be uploaded to GitHub Code Scanning.

## Rule catalogue

| Rule | Severity | Meaning |
| --- | --- | --- |
| NDI-001 missing-provider | Error | A known service/class has a provider owner, but it is not visible to the consumer module. |
| NDI-002 erased-injection-token | Error | A constructor relies on a type-only/interface/type-alias token without an explicit @Inject(TOKEN). |
| NDI-003 unverified-injection-token | Warning | No static provider declaration was found; a dynamic module or external package may supply it. |
| NDI-005 provider-not-exported | Error | The consumer imports the provider's module, but that module does not export the token. |
| NDE-001 effect-layer-requirement | Error / warning | A Layer's declared construction requirement is not visible to the module that registers it. |
| NMD-001 module-import-cycle | Warning | A cycle exists in the statically resolved Nest module-import graph. |
| NAR-001 controller-not-registered | Warning | A scanned @Controller() class is not listed in a discovered module. |
| NAR-002 controller-folder-placement | Warning | A controller under a feature module is outside its controllers/ folder. |
| NAR-003 cross-service-source-import | Error | An API service crosses the shared/service implementation boundary. |
| NAR-004 duplicate-provider-token | Warning | A module lists the same provider token more than once. |
| NAR-005 repeated-module-folder | Warning | A feature module repeats its scope folder (for example modules/foo/foo/). |

## Configuration

An optional root nest-doctor.config.json can exclude files, suppress known findings, or override rule severities:

~~~json
{
  "exclude": ["apps/api/tier/legacy/**"],
  "ignore": ["apps/api/tier/example/src/modules/example/example.controller.ts"],
  "rules": {
    "controller-folder-placement": "warning",
    "unverified-injection-token": "warning",
    "module-import-cycle": "off"
  }
}
~~~

Glob patterns support *, ** and ?. exclude removes source files before graph construction; ignore removes findings by repository-relative file path; rules accepts error, warning, info or off.

## Confidence and limitations

Nest supports runtime behavior that cannot be proven from source alone. Nest Doctor therefore marks its conclusions:

- **confirmed** — a runtime Nest exception explicitly reported the failure.
- **high** — static declarations establish a likely module-visibility or erased-token issue.
- **inferred** — a folder or architecture convention is violated.
- **unverified** — a dynamic or external registration may provide the token.

The static analyzer does not execute DynamicModule.register()/forRoot(), conditional imports, arbitrary provider factories or application bootstrap code. It recognizes common static metadata and keeps unknown dependencies as warnings rather than claiming that they are definitely missing. Property injection, runtime ModuleRef lookups, environment-dependent module composition and arbitrary decorators may require runtime evidence.

A successful static scan is not proof that the application boots. For difficult cases, run the target service with NEST_DEBUG=1, save the complete startup output and pass it to nest-doctor logs. Nest Devtools/partial graph capture remains the preferred source for a live application graph.

## Relationship to existing checks

Keep the existing deterministic CI gates. Nest Doctor lives in the `tooling/doctor` workspace and is the broad operator-facing explanation layer; the focused checks remain authoritative for their specific invariants. Once its dynamic-module coverage is verified against the deployed services, selected rules can be promoted into CI individually.


## Shared doctor CLI and CI

The diagnostics are exposed through the shared NestJS + Effect + nest-commander CLI in `tooling/doctor`. The top-level groups keep unrelated invariants discoverable without mixing their implementations:

~~~bash
bun run doctor nest check
bun run doctor web check
bun run doctor docs check
bun run doctor contracts check
bun run doctor quality check
bun run doctor infra check
bun run doctor tests
bun run doctor architecture check
bun run doctor integration check
bun run doctor ci
~~~

The repository CI workflow uses four Doctor entry points across its existing job boundaries:

- `doctor:ci` runs the main repository guards after the separate self-contained-product check. Independent checks run with bounded concurrency (default two) and grouped, non-interleaved logs.
- `doctor:tests` runs formatting, the product test ratchet, root guard tests and Doctor's own tests in the test job.
- The architecture job runs `lint:architecture` directly: `requirementFlow` resolves workspace types from built `@deployer/nest-effect` output, so running it after a build exposes pre-existing unmet-requirement debt; the CI job keeps the direct script until that debt is paid.
- `doctor:integration` runs post-build protocol drift, runtime protocol tests/conformance, raw-protocol checks, SDK API docs, migration expand/contract and docs same-change checks in their original order. It receives the base SHA through `DOCTOR_BASE_SHA` and runs sequentially so the gates see the same build and change set.

The workflow still keeps the product application build, documentation app build and native Go/Terraform/infra jobs as separate jobs or steps. Doctor dispatches existing specialist scripts; it does not replace their domain logic. Their standalone package scripts remain usable locally.

The root guard test config is run once as `check:guards:test`; the previous CI list invoked that same Vitest config repeatedly through dashboard, design-token, accessibility and docs-catalogue aliases. Those duplicate invocations are consolidated, not removed: all specs remain in `scripts/vitest.config.mts`. The product test ratchet also runs the Doctor workspace's `test` script, so Doctor unit tests are not launched again by `doctor:tests`.

CI also type-checks and lints the `tooling/doctor` workspace itself; these are separate from the application architecture lint gate. The CLI composition and host lifecycle reuse the actual Nest Effect runtime through a small runtime bridge to its built ESM entrypoint. A matching declaration bridge points TypeScript at the package declarations, keeping the Doctor type-check and lint project scoped to `tooling/doctor`. The root `doctor` and `doctor:ci` commands build `@deployer/nest-effect` and its workspace dependencies before starting the CLI. The TypeScript 6 compiler API alias remains isolated to the Doctor analyzer workspace.

The focused Nest gates remain separate because they enforce distinct boundaries: the DI graph checks service-level architecture, the global-module and module-claim checks protect the type-level module contract, and the Effect runtime check prevents app services from bypassing the host. The narrower type-only-import check also stays until the AST analyzer demonstrates equivalent coverage for every decorated injectable class. The broad static Nest scan is printed as an informational report by CI and does not fail the job by default.
