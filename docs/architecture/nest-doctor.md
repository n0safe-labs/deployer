# Nest Doctor

> **Status:** developer tooling, opt-in. The scanner is deliberately not a CI gate until its static-analysis coverage has been calibrated against every dynamic Nest module in the repository.

Nest Doctor gives the API monorepo one diagnostic surface for Nest dependency injection, module visibility, controllers, routes, Effect Layer requirements and service boundaries. It complements the existing narrow gates (check:di-graph, check:di-imports, check:global-modules, check:module-claims and check:effect-runtime); it does not replace them.

## Commands

Run from the repository root:

~~~bash
# Scan all Nest source under apps/ and packages/
bun run nest-doctor scan

# Limit analysis to one API service; shared API modules and packages remain in scope
bun run nest-doctor scan --project svc-orchestrator

# Print the Nest module graph as Mermaid
bun run nest-doctor graph

# Emit a machine-readable analysis or GitHub Code Scanning SARIF
bun run nest-doctor scan --format json
bun run nest-doctor scan --format sarif

# Find providers and diagnostics involving a token
bun run nest-doctor references ServiceClients

# Explain a rule or finding ID in the current scan
bun run nest-doctor explain NDI-001

# Parse a saved NEST_DEBUG=1 log; use --file - to read stdin
bun run nest-doctor logs --file /tmp/nest.log
docker compose logs svc-orchestrator | bun run nest-doctor logs --file -
~~~

The scanner returns a report by default. To use it as an exit-code gate locally, pass --fail-on error or --fail-on warning. Do not add that mode to CI without reviewing its findings: dynamic module registrations and external providers are intentionally reported as unverified rather than guessed.

## What it inspects

### Static source analysis

The analyzer parses TypeScript syntax (it does not execute application code) and discovers. Its parser imports the classic compiler API through the `typescript-api` workspace alias (TypeScript 6.0.3); the repository's normal `typescript` dependency remains on TypeScript 7 for its native compiler. TypeScript 7.0 does not expose the classic in-process Compiler API, so this compatibility dependency is intentionally isolated to the Nest/Effect tooling workspace. <https://devblogs.microsoft.com/typescript/announcing-typescript-7-0/>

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

Keep the existing deterministic CI gates. Nest Doctor is the broad operator-facing explanation layer; the focused checks remain authoritative for their specific invariants. Once its dynamic-module coverage is verified against the deployed services, selected rules can be promoted into CI individually.
