# 02 — CLI runtime: nest-commander, Effect DI, and the Effect host

| Field      | Value                                                                                                                                                                                                                                                                                                                                                                                                                                                                      |
| ---------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Agent      | 02                                                                                                                                                                                                                                                                                                                                                                                                                                                                         |
| Scope      | How `apps/cli` becomes a nest-commander application whose `@Command` classes execute Effect programs through the existing `EffectHost`/`EffectRuntime`, with Effect `Context`/`Layer` as the only dependency injection for command behavior.                                                                                                                                                                                                                               |
| Status     | `draft`                                                                                                                                                                                                                                                                                                                                                                                                                                                                    |
| Date       | 2026-12-03                                                                                                                                                                                                                                                                                                                                                                                                                                                                 |
| Depends on | [`00-shared-brief.md`](./00-shared-brief.md), [`00-stack-alignment.md`](./00-stack-alignment.md)                                                                                                                                                                                                                                                                                                                                                                           |
| Related    | [`01-command-surface.md`](./01-command-surface.md), [`03-local-lifecycle.md`](./03-local-lifecycle.md), [`04-client-mode-auth.md`](./04-client-mode-auth.md), [`06-configurator-protocol.md`](./06-configurator-protocol.md), [`08-cli-tunnel-client.md`](./08-cli-tunnel-client.md), [`09-orchestrator-session-api.md`](./09-orchestrator-session-api.md), [`12-local-dev-env.md`](./12-local-dev-env.md), [`15-observability-testing.md`](./15-observability-testing.md) |

---

## 1. Executive summary

- **Recommendation: nest-commander for discovery/UX, Effect for every command dependency.** `CommandFactory.run(CliModule, { abortOnError: false, errorHandler })` bootstraps the Nest application context and builds the Commander tree from `@Command` metadata. Command classes are Nest providers only so nest-commander can discover them; they do **not** constructor-inject domain services.
- **A thin adapter makes the surface feel native.** `apps/cli/src/runtime/effect-command.ts` re-exports `Command`, `Option`, `SubCommand`, and `CommandFactory` from nest-commander and provides `EffectCommandRunner` plus `EffectCommandModule`. Command files import from the adapter, not from `nest-commander` directly.
- **`EffectCommandRunner.execute` is the command body.** It returns `Effect.Effect<CommandResult, CommandError, Requirements>` and is written as `Effect.gen`, yielding `Context.Service` tags exactly like an oRPC `.effect()` handler. `EffectCommandRunner.run` is the single async boundary: it calls `EffectHost.run(execute(...))`, maps the `Exit`, sets `process.exitCode`, and returns.
- **No Nest constructor injection for command dependencies.** `StatusCommand`, `ProjectsListCommand`, etc. have no constructors and no `@Inject(StatusService)`/`@Inject(DockerEngine)`. The only Nest-injected collaborator is the runtime bridge: `EffectCommandRuntimeBootstrap` injects `EffectHost` once at module init and hands it to the adapter. Domain/use-case services are yielded from the Effect context.
- **Command modules only register commands.** `LocalCommandsModule`, `ClientCommandsModule`, and `SetupCommandsModule` list command classes and nothing else. Separate `LocalServicesModule`, `ClientServicesModule`, and `SetupServicesModule` provide the `Context.Service` use cases; `CliModule` imports both sets.
- **The command boundary reuses `provideRequest` + `handle`.** Domain errors become the same `ORPCError`s the platform uses, defects are hidden behind a correlation id, and interruption is left intact. The only difference from `.effect()` is the final transport mapping: `ORPCError.code` → CLI exit code.
- **Commander remains the argument/UX layer.** `@Option` methods parse flags; one Zod schema per command validates the complete `{ args, options }` object inside `execute`, before the domain work. There is no `program.ts`, no descriptor registry, and no `COMMAND_BINDINGS`.
- **Clients reuse the existing oRPC stack.** `createORPCClient` + `OpenAPILink` (BFF) or `RPCLink` from `@orpc/client/websocket` (relay), wrapped with `createEffectClient`; `ServiceClientRegistry`/`BaseClient` conventions are used for the BFF client. Streams are oRPC event iterators consumed as Effect `Stream`s. No custom transport.
- **Dual deployment mode remains a value in the Effect context.** `DeploymentMode` is initialised from env/profile at boot and updated once from the parsed global `@Option`s by `EffectCommandRunner` before `execute` runs. Commands never branch on `production`/`local`; `ArtifactResolver` (report 12) and `PlatformLifecycle` (report 03) are the only seams. Existing Compose files remain the local runtime.
- **`--help` boots the Nest context.** That is the cost of nest-commander's discovery and decorator-driven help. The mitigation is a deliberately small command graph, lazily opened clients/databases, no connection work in constructors, and a startup budget test. There is no metadata-only fast path because there is no second command registry.
- **Testing does not spawn a process.** `EffectCommandRunner.setHost(fakeHost)` substitutes the runtime bridge; command classes are instantiated with `new StatusCommand()` (no constructor arguments); discovery/help is tested with `CommandFactory.run` against a small in-process module; exit codes are table-driven.

---

## 2. Current state

### 2.1 What works

| Area                                | Current fact                                                                                                                                                                                             | File                                                                                                                                                                                                   |
| ----------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| CLI entry                           | A hand-wired `new Command()` with subcommands, variadic args, and nested `mesh`/`admissions` groups. Every action is `async`.                                                                            | `apps/cli/src/main.ts:23-172`                                                                                                                                                                          |
| Command behavior                    | Async functions for login, status, deploy, logs, rollback, exec, mesh, env, whoami; formatting is inline.                                                                                                | `apps/cli/src/commands.ts:10-440`                                                                                                                                                                      |
| Transport                           | Raw `fetch` with hand-built JSON bodies; a hand-rolled SSE parser for `/terminal/stream`.                                                                                                                | `apps/cli/src/api.ts:35-93`; `commands.ts:219-295`                                                                                                                                                     |
| Credentials                         | `~/.config/deployer/credentials.json`, directory `0700`, file `0600`; token/cookie never in a URL.                                                                                                       | `apps/cli/src/credentials.ts:16-63`                                                                                                                                                                    |
| Device flow                         | RFC 8628 device grant with polling, `slow_down`, expiry, and a prompt callback.                                                                                                                          | `apps/cli/src/device-flow.ts:38-165`                                                                                                                                                                   |
| Tests                               | Pure tests for credentials, device flow, and `mesh connect` profile writing.                                                                                                                             | `apps/cli/src/__tests__/*.spec.ts`                                                                                                                                                                     |
| **Existing nest-commander pattern** | `CommandFactory.run(Module, { logger, errorHandler })`; `@Command` class extends `CommandRunner`; `@Option` methods; command listed in a module's `providers`.                                           | `tooling/dependency-builder/src/main.ts:45-63`; `tooling/dependency-builder/src/commands/build.command.ts:57-72, 206-246`; `tooling/dependency-builder/src/modules/dependency-builder.module.ts:20-29` |
| **Existing CLI bootstrap pattern**  | `CommandFactory.run(CLIModule, { abortOnError: false, errorHandler })`; `errorHandler` treats `commander.helpDisplayed` as success; explicit `process.exit(process.exitCode ?? 0)` after the run.        | `archive/apps/api/tier/bff/src/cli.ts:45-107`                                                                                                                                                          |
| **Existing CLI module pattern**     | `createModuleContext` root imports infrastructure and lists command classes as providers; no registry.                                                                                                   | `archive/apps/api/tier/bff/src/cli/cli.module.ts:18-80`                                                                                                                                                |
| Effect host                         | `EffectHost` service with `run`, `runUnwrapped`, `fork`, `context`, `contextFor`, `size`; global provider.                                                                                               | `packages/nest/effect/src/effect-host.ts:21-45, 133-155`                                                                                                                                               |
| Effect runtime                      | Managed runtime built from every Effect-keyed Nest provider; module scoping; shutdown disposes layers and runtime.                                                                                       | `packages/nest/effect/src/effect-runtime.ts:64-170, 261-272`; `collect-effect-layer.ts:26-52`                                                                                                          |
| Requirement gate                    | `procedure(...).effect(...)` infers `R`; `createModuleContext` computes unmet requirements; `assertRequirementsMet` refuses to compile a root with a hole.                                               | `packages/nest/effect/src/requirements.ts:175-199, 406-408`; `create-module-context.ts:144-147, 241-249, 442-475`                                                                                      |
| Request boundary                    | `provideRequest` provides `CurrentActor`, `Correlation`, `HttpRequest`; `handle` maps domain errors and hides defects; interruption is preserved.                                                        | `packages/effect/orpc/src/request-context.ts:118-147`; `handle.ts:82-131`; `boundary.ts:39-68`                                                                                                         |
| Domain mapping                      | `mapDomainError` maps the seven `ErrorKind`s to standard oRPC codes/statuses.                                                                                                                            | `packages/effect/orpc/src/map-domain-error.ts:14-32`                                                                                                                                                   |
| Typed clients                       | `ServiceClientRegistry` caches one client per `(service, contract)`, reads headers per call, uses `OpenAPILink` + `makeServiceFetch` + `reviveDates`, and exposes `bindEffect` via `createEffectClient`. | `packages/service-client/src/registry/service-client.registry.ts:117-170, 184-248`; `base-client.ts:71-73`                                                                                             |
| WebSocket RPC                       | `RPCHandler` server gateway and `RPCLink` client; `openWebSocketConnection` supports headers, Unix sockets, reconnect, and a pooled connection.                                                          | `packages/mesh/server/src/mesh-websocket.ts:1-20, 120`; `packages/mesh/client/src/websocket-link.ts:46-117`                                                                                            |
| Event schema                        | `implementation.log` already has `operationId`, `revision`, `level`, `message`.                                                                                                                          | `packages/configurator-protocol/src/events.ts:55-62`                                                                                                                                                   |
| Reference procedure                 | Health controller uses `procedure(contract).use(...).effect(function* () { … })`; requirements are inferred, not declared.                                                                               | `apps/api/tier/health/src/modules/health/controllers/health.controller.ts:86-119`                                                                                                                      |
| Reference root                      | Fleet root imports `EffectHostModule` and `EffectRuntimeModule`; the oRPC host injects `EffectHost` and resolves `contextFor(controller)`.                                                               | `apps/api/tier/fleet/src/app.module.ts:85-171`                                                                                                                                                         |

### 2.2 What is missing

- **No nest-commander dependency.** `apps/cli/package.json` depends only on `commander` (`apps/cli/package.json:21-23`); there is no `nest-commander`, `@nestjs/common`, `@nestjs/core`, `reflect-metadata`, `effect`, or `@deployer/nest-effect`.
- **No command classes or modules.** The command tree is hand-wired in one file; there is no `@Command`, no `@Option`, no command module, and no Effect DI for command behavior.
- **No Effect execution.** Every command action is `async` and calls a Promise-returning function (`apps/cli/src/main.ts:36-165`). There is no `EffectHost`, no `Effect.gen`, and no typed failure channel.
- **No typed input object.** Commander passes raw strings; `logs` converts with `Number(options.limit)` inline (`main.ts:65-67`); `mesh admissions issue` converts hours to milliseconds inline (`main.ts:150-156`). There is no schema, no defaults policy, and no structured usage error.
- **No exit-code model.** `main.ts:167-172` catches any error and sets `process.exitCode = 1`. The documented codes 2–6 (`docs/architecture/11-cli-as-a-client.md:169-182`) are not implemented.
- **No JSON envelope.** `console.log` writes human strings directly (`main.ts:41-164`); `--json` and `--quiet` do not exist.
- **No structured logging or progress.** `console.log`/`process.stdout.write` are used for both results and prompts (`main.ts:26, 41, 50, 58, 66, 80, 89, 102, 112, 120, 131, 151, 164`); stdout and stderr are not separated.
- **No `implementation.log` bridge.** The configurator event schema exists but nothing publishes it from the CLI.
- **No dual mode.** `apiBase` reads `DEPLOYER_API_URL` or the saved credential, then hard-codes `http://localhost:3001` (`apps/cli/src/api.ts:14-21`). There is no `DEPLOYER_ENV`, no image source, and no artifact resolver.
- **No command-level tests.** Only pure helpers are tested; the command classes, `@Option` parsers, exit codes, and Effect boundary have no tests.

### 2.3 Conflicts with the target docs and repo rules

| Conflict                                        | Evidence                                                                                                                                                                                                                       | Resolution in this report                                                                                                                                                                                                                                                       |
| ----------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **Async command bodies**                        | The hard constraint bans an `async` command body that re-implements Effect composition; every action in `main.ts` is `async`.                                                                                                  | `EffectCommandRunner.run` is the only async boundary; `execute` is an Effect.                                                                                                                                                                                                   |
| **Hand-built HTTP client**                      | `api.ts` builds JSON requests with `fetch` and parses responses by hand; 00-stack-alignment §3 and §7 ban this for a contracted operation.                                                                                     | Replace with `createORPCClient` + `OpenAPILink` + `createEffectClient`; delete `api.ts`.                                                                                                                                                                                        |
| **`console.log` for results**                   | `main.ts` writes results and prompts to stdout.                                                                                                                                                                                | Results go through `CliOutput.result`; diagnostics/progress to stderr; `--json` reserves stdout.                                                                                                                                                                                |
| **Exit codes**                                  | Docs define 0–6; code only produces 0 or 1.                                                                                                                                                                                    | Implement the table in §3.9; report 01 owns the final table.                                                                                                                                                                                                                    |
| **`status` meaning**                            | Current `status` lists projects from the API (`commands.ts:44-54`); target `status` is the local node state (`docs/architecture/02-cli-onboarding.md:17-57`).                                                                  | The command surface is report 01's; this report provides the runtime. The local `status` command is a local-scope command; the current project list becomes `projects list`.                                                                                                    |
| **Path in docs**                                | `docs/architecture/11-cli-as-a-client.md:196` says `apps/api/cli`; the actual workspace is `apps/cli`.                                                                                                                         | Correct the doc in the migration; do not create a second path.                                                                                                                                                                                                                  |
| **`fetch`-based exec SSE**                      | `commands.ts:219-295` parses `data:` frames from `/terminal/stream` by hand.                                                                                                                                                   | Use the typed terminal contract and `createEffectClient`; no hand-rolled SSE parser. Report 04 owns the command→contract map.                                                                                                                                                   |
| **`@Injectable` is banned for Effect services** | The repo's `noInjectableService` lint rule and `effect-orpc-conventions.md` §2 say services are `Context.Service` tags, not `@Injectable` classes. nest-commander requires command classes to be `@Injectable` Nest providers. | Command classes are **Nest discovery adapters**, not domain services. Add a narrow lint override/ledger for `apps/cli/src/commands/**/*.command.ts`; every Effect use case remains a `Context.Service` with `static live`. The operator must approve this exception (§13, §14). |
| **Constructor injection of domain services**    | The dependency-builder reference constructor-injects `UnionPlanner`, `TurboRunner`, and `ApplicationDetector` into `BuildCommand` (`build.command.ts:66-72`). That is exactly the pattern this CLI must not copy.              | The CLI adapter injects only `EffectHost` into a bootstrap provider; command classes have no constructors. All command dependencies are yielded from the Effect context. The dependency-builder remains the reference for `CommandFactory.run`/decorators, not for DI style.    |

---

## 3. Proposed design

### 3.1 Bootstrap with `CommandFactory.run`

**Decision:** `apps/cli/src/main.ts` calls nest-commander's `CommandFactory.run` with the CLI root module. It creates the Nest application context (the same `NestFactory.createApplicationContext` path the rest of this report relies on), builds the Commander tree from `@Command` metadata, runs the selected command, and closes the context in a `finally` block.

```ts
#!/usr/bin/env bun
import 'reflect-metadata'

import { CommandFactory } from './runtime/effect-command'
import { cliModule } from './cli.module'
import { initialDeployerConfig } from './runtime/config'
import {
    commanderErrorHandler,
    serviceErrorHandler,
} from './runtime/commander-errors'
import { CLI_VERSION } from './version'

/**
 * The mode is initialised from env/profile here. `--env` and
 * `--image-source` are parsed later by the global @Option methods and
 * applied by EffectCommandRunner before execute() runs (see §5).
 */
const CliModule = cliModule(initialDeployerConfig(process.env))

async function bootstrap(): Promise<void> {
    try {
        await CommandFactory.run(CliModule, {
            // A DI/bootstrap failure must reject so this catch can report it;
            // Nest's default would call process.exit(1) inside the library.
            abortOnError: false,
            // Nest logging must not write to stdout: --json owns stdout.
            logger: false,
            // Commander's --version is served from the same version string.
            version: CLI_VERSION,
            // exitOverride: map Commander errors, do not let Commander call
            // process.exit while a command is still unwinding.
            errorHandler: commanderErrorHandler,
            serviceErrorHandler,
        })
    } catch (error: unknown) {
        process.exitCode = 1
        process.stderr.write(
            `deployer: ${error instanceof Error ? error.message : String(error)}\n`
        )
    }

    // CommandFactory closed the Nest context. Exit explicitly so a pool or
    // socket created by a command cannot keep the process alive. Commands
    // themselves never call process.exit; they set process.exitCode.
    process.exit(process.exitCode ?? 0)
}

void bootstrap()
```

`CommandFactory.run` is the archive's and the dependency-builder's existing pattern:

- `tooling/dependency-builder/src/main.ts:45-63` calls `CommandFactory.run(DependencyBuilderModule, { logger, errorHandler })`.
- `archive/apps/api/tier/bff/src/cli.ts:45-107` calls `CommandFactory.run(CLIModule, { abortOnError: false, errorHandler })`, treats `commander.helpDisplayed` as success, and then exits with `process.exit(process.exitCode ?? 0)`.
- nest-commander's `CommandFactory` calls `NestFactory.createApplicationContext` internally and closes it in `finally` (`nest-commander/src/command.factory.js:12-25`). There is no separate `app.close()` in our code.

**Error handler.** `CommandFactory.run` passes the `errorHandler` to Commander as `exitOverride`. The handler must not return: Commander calls `process.exit` after the callback returns (`commander/lib/command.js:525-537`). We throw after recording the exit code, then `serviceErrorHandler` consumes the rejected parse.

```ts
// apps/cli/src/runtime/commander-errors.ts
import { InvalidArgumentError } from 'commander'

export function commanderExitCode(error: Error): 0 | 2 {
    const code = (error as { readonly code?: string }).code
    return code === 'commander.helpDisplayed' || code === 'commander.version'
        ? 0
        : 2
}

export function commanderErrorHandler(error: Error): never {
    process.exitCode = commanderExitCode(error)
    // Throw so Commander's `_exit` never reaches its process.exit call.
    throw error
}

export function serviceErrorHandler(error: Error): void {
    const code = (error as { readonly code?: string }).code
    if (code === 'commander.helpDisplayed' || code === 'commander.version') {
        return
    }

    // A command that threw without setting a code is a generic failure.
    if (process.exitCode === undefined || process.exitCode === 0) {
        process.exitCode = 1
    }
    process.stderr.write(
        `deployer: ${error instanceof Error ? error.message : String(error)}\n`
    )
}

/** `@Option` parsers use Commander's own error type for invalid values. */
export function invalidOption(message: string): never {
    throw new InvalidArgumentError(message)
}
```

Why `abortOnError: false`: with the default, a failing provider during Nest bootstrap calls `process.exit(1)` inside Nest, so `CommandFactory.run` never rejects and our catch cannot print a useful message. The archive had exactly this bug (`archive/apps/api/tier/bff/src/cli.ts:50-57`).

Why `logger: false`: nest-commander/Nest otherwise writes boot and command logs to stdout. `--json` requires stdout to contain exactly one document. Bootstrap failures are printed by our catch; command progress uses `CliOutput` on stderr.

**Shutdown.** `CommandFactory.run` closes the context after the command. That triggers Nest's `onModuleDestroy`/`onApplicationShutdown`, and `EffectRuntime.onApplicationShutdown` closes layer scopes in reverse build order, disposes the `ManagedRuntime`, and clears scoped contexts (`effect-runtime.ts:149-170`). We do not call `app.enableShutdownHooks()`: the command's signal handling interrupts the Effect before `CommandFactory` closes the context (§3.9).

### 3.2 The thin adapter: `EffectCommandRunner`

The adapter lives in `apps/cli/src/runtime/effect-command.ts` (extract it to `@deployer/nest-commander` only if a second app needs it). It re-exports the nest-commander surface so command files import one module:

```ts
// apps/cli/src/runtime/effect-command.ts
export { Command, Option, SubCommand, CommandFactory } from 'nest-commander'
```

It then provides `EffectCommandRunner` and the runtime bootstrap. The base class has the command body contract and the single async boundary:

```ts
import {
    Inject,
    Injectable,
    Module,
    type OnModuleDestroy,
    type OnModuleInit,
} from '@nestjs/common'
import { CommandRunner } from 'nest-commander'
import { Effect } from 'effect'

import type { Command } from 'commander'

import { Actor } from '@n0safe-labs/effect-core'
import { handle, provideRequest } from '@deployer/effect-orpc'
import { EffectHost, type EffectHostShape } from '@deployer/nest-effect'

import { CliOutput, makeCliOutput } from './cli-output'
import { CliSignals } from './cli-signals'
import { DeploymentMode } from './deployment-mode'
import { cliRequest } from './request'
import { outcomeOf } from './outcome'
import { CLI_VERSION } from '../version'

export type CommandError =
    | import('./errors').CliError
    | import('@n0safe-labs/effect-core').DomainError
    | import('@orpc/client').ORPCError<string, unknown>

export type CommandResult<T = unknown> = {
    readonly data: T
    readonly human: string
    /** Nonzero for a report that ran successfully but found a problem. */
    readonly exitCode?: 0 | 1 | 2 | 3 | 4 | 5 | 6
}

export abstract class EffectCommandRunner<
    Requirements = never,
> extends CommandRunner {
    /** Set once by EffectCommandRuntimeBootstrap, never by a command. */
    private static host: EffectHostShape | undefined

    static setHost(host: EffectHostShape): void {
        EffectCommandRunner.host = host
    }

    static clearHost(): void {
        EffectCommandRunner.host = undefined
    }

    /** The command body. No Promise, no async, no constructor dependencies. */
    abstract execute(
        args: string[],
        options: Record<string, unknown>
    ): Effect.Effect<CommandResult, CommandError, Requirements>

    /**
     * The only async boundary in a command. It reads the process-scoped
     * runtime set by EffectCommandRuntimeBootstrap, runs the Effect, and maps
     * the Exit to process.exitCode.
     */
    async run(args: string[], options: Record<string, unknown>): Promise<void> {
        const host = EffectCommandRunner.host
        if (host === undefined) {
            process.exitCode = 1
            process.stderr.write(
                'deployer: EffectHost is not available; EffectCommandModule is not loaded\n'
            )
            return
        }

        try {
            process.exitCode = await host.run(
                Effect.gen({ self: this }, function* () {
                    const mode = yield* DeploymentMode
                    mode.apply(options)

                    const command = this.commandPath()
                    const output = makeCliOutput({
                        command,
                        options,
                        environment: mode.report(),
                        version: CLI_VERSION,
                    })
                    const signals = new CliSignals()

                    const exit = yield* this.execute(args, options).pipe(
                        Effect.provideService(CliOutput, output),
                        handle(
                            (cause, correlationId) =>
                                output.defect(cause, correlationId),
                            { passThroughFailures: true }
                        ),
                        provideRequest(cliRequest(command), () =>
                            Effect.succeed(Actor.system('cli'))
                        ),
                        Effect.raceFirst(signals.interrupt),
                        Effect.exit
                    )

                    return yield* Effect.promise(() =>
                        outcomeOf(exit, { output, signals })
                    )
                })
            )
        } catch (error: unknown) {
            process.exitCode = 1
            process.stderr.write(
                `deployer: ${error instanceof Error ? error.message : String(error)}\n`
            )
        }
    }

    /** `deployer projects list`, derived from the Commander parent chain. */
    protected commandPath(): string {
        const names: string[] = []
        let current: Command | null = this.command
        while (current !== null) {
            const name = current.name()
            if (name.length > 0) names.unshift(name)
            current = current.parent ?? null
        }
        return names.join(' ')
    }
}
```

The adapter also supplies the runtime bridge through a Nest lifecycle provider. This is the **only** place a command-related class is Nest-injected:

```ts
@Injectable()
export class EffectCommandRuntimeBootstrap
    implements OnModuleInit, OnModuleDestroy
{
    constructor(@Inject(EffectHost) private readonly host: EffectHostShape) {}

    onModuleInit(): void {
        EffectCommandRunner.setHost(this.host)
    }

    onModuleDestroy(): void {
        EffectCommandRunner.clearHost()
    }
}

@Module({ providers: [EffectCommandRuntimeBootstrap] })
export class EffectCommandModule {}
```

This is the preferred wrapper shape: the only thing wrapped is the `CommandFactory` lifecycle (set the host on module init, clear it on destroy), not each command's constructor. `CommandFactory.run` remains the bootstrap; `EffectCommandModule` is the runtime supplier, not a second command framework.

Why a static host instead of constructor injection on every command:

- `CommandFactory.run` builds the app and runs commands in one call; `EffectCommandRuntimeBootstrap.onModuleInit` runs after `EffectHost` exists and before `CommandFactory` parses `process.argv`. That is the one safe handoff point.
- Command classes remain zero-argument `@Injectable` providers, so nest-commander discovery works and no domain service leaks into Nest's constructor metadata.
- The host is process-scoped, and the CLI runs one command per process. `onModuleDestroy` clears it; tests set/clear it explicitly.
- If a future nest-commander version changes lifecycle order, the fallback is property injection of `EffectHost` on the base class only — still allowed because it is the runtime bridge, never a domain service. Constructor injection of `StatusService`, `DockerEngine`, or `BffClient` is rejected.

`CliModule` imports `EffectCommandModule`:

```ts
import { EffectCommandModule } from './runtime/effect-command'

// inside cliModule(config).imports:
EffectCommandModule
```

### 3.3 Command bodies are `Effect.gen` over `Context.Service`

The command class has no constructor. Its `execute` method is the whole body:

```ts
// apps/cli/src/commands/local/status.command.ts
import { Injectable } from '@nestjs/common'
import { Command, Option } from '../../runtime/effect-command'
import { Effect } from 'effect'

import { CliOutput } from '../../runtime/cli-output'
import { CliCommand } from '../cli-command'
import { statusInput, type StatusOptions } from './status.input'
import { StatusCommandService } from './status.service'
import { CommandUsageError } from '../../runtime/errors'
import type { StatusReport } from './status.types'

@Command({
    name: 'status',
    description: 'Show the node and platform state',
})
@Injectable()
// `CliCommand` is the global-@Option subclass of EffectCommandRunner (§3.6).
export class StatusCommand extends CliCommand<
    StatusCommandService | CliOutput
> {
    execute(
        args: string[],
        options: StatusOptions
    ): Effect.Effect<
        { readonly data: StatusReport; readonly human: string },
        | CommandUsageError
        | import('@deployer/node-state').LocalDatabaseError
        | import('@deployer/docker').DockerError,
        StatusCommandService | CliOutput
    > {
        return Effect.gen(function* () {
            const parsed = statusInput.safeParse({ args: {}, options })
            if (!parsed.success) {
                return yield* new CommandUsageError(parsed.error.issues)
            }

            // Effect DI: the use case is a tag, not a constructor parameter.
            const status = yield* StatusCommandService
            const output = yield* CliOutput

            const result = yield* status.run(parsed.data)
            yield* output.progress({
                step: 'status',
                state: 'done',
                message: result.data.state,
            })
            return result
        }).pipe(Effect.withSpan('cli.status'))
    }

    @Option({
        flags: '-w, --wide',
        description: 'Show the long-form report, including artifact sources',
    })
    parseWide(): boolean {
        return true
    }
}
```

The use case is a service tag with `static live`; it yields its own collaborators:

```ts
// apps/cli/src/commands/local/status.service.ts
import { Context, Effect } from 'effect'

import { DockerEngine } from '@deployer/docker'
import { NodeConfigRepository } from '@deployer/node-state'

import { deriveStatus, renderStatus } from './status.render'

import type { StatusInput } from './status.input'
import type { StatusReport } from './status.types'

export type StatusCommandServiceShape = {
    readonly run: (
        input: StatusInput
    ) => Effect.Effect<
        { readonly data: StatusReport; readonly human: string },
        | import('@deployer/node-state').LocalDatabaseError
        | import('@deployer/docker').DockerError,
        NodeConfigRepository | DockerEngine
    >
}

export class StatusCommandService extends Context.Service<
    StatusCommandService,
    StatusCommandServiceShape
>()('cli/commands/StatusCommandService') {
    static readonly live = class StatusCommandServiceImpl implements StatusCommandServiceShape {
        run(input: StatusInput): ReturnType<StatusCommandServiceShape['run']> {
            return Effect.gen(function* () {
                const config = yield* NodeConfigRepository
                const docker = yield* DockerEngine

                const row = yield* config.find()
                const engine = yield* docker.info().pipe(
                    Effect.map((info) => ({ reachable: true as const, info })),
                    Effect.catchTag('DockerUnavailable', () =>
                        Effect.succeed({ reachable: false as const })
                    )
                )

                const report = deriveStatus(row, engine)
                return {
                    data: report,
                    human: renderStatus(report, { wide: input.options.wide }),
                }
            }).pipe(Effect.withSpan('cli.status'))
        }
    }
}
```

This is the required service style: `Context.Service` tag, `static readonly live`, no `make*`, no `Ports` record, requirements yielded in the method that needs them (`docs/architecture/service-implementation-rule.md`). The command class is a thin adapter; its `execute` yields the use case, it does not construct it.

**Explicitly rejected:**

```ts
// DO NOT WRITE THIS
@Injectable()
export class StatusCommand extends EffectCommandRunner {
    constructor(
        @Inject(StatusCommandService)
        private readonly status: StatusCommandServiceShape,
        @Inject(DockerEngine) private readonly docker: DockerEngineShape
    ) {
        super()
    }
}
```

A command constructor that injects a domain service makes Nest, not Effect, the dependency resolver. It bypasses `R`, the requirement gate, and the service rule. The only allowed Nest injection in this design is `EffectCommandRuntimeBootstrap` injecting `EffectHost`.

### 3.4 Command modules only register commands; service modules provide Effect services

Command modules are the registration surface nest-commander discovers. They contain command classes and nothing else:

```ts
// apps/cli/src/commands/local/local-commands.module.ts
import { createModuleContext } from '@deployer/nest-effect'

import { DoctorCommand } from './doctor.command'
import { StartCommand } from './start.command'
import { StatusCommand } from './status.command'
import { StopCommand } from './stop.command'
import { VersionCommand } from './version.command'

export class LocalCommandsModule extends createModuleContext({
    // Nest-commander discovers the @Command/@SubCommand providers here.
    providers: [
        StatusCommand,
        StartCommand,
        StopCommand,
        DoctorCommand,
        VersionCommand,
    ],
}) {}
```

```ts
// apps/cli/src/commands/client/client-commands.module.ts
import { createModuleContext } from '@deployer/nest-effect'

import { DeploymentsCommand } from './deployments/deployments.command'
import { DeploymentsListCommand } from './deployments/deployments-list.command'
import { DeploymentsLogsCommand } from './deployments/deployments-logs.command'
import { DeploymentsTriggerCommand } from './deployments/deployments-trigger.command'
import { ProjectsCommand } from './projects/projects.command'
import { ProjectsListCommand } from './projects/projects-list.command'
import { ProjectsShowCommand } from './projects/projects-show.command'
import { LoginCommand } from './login.command'
// …services, nodes, users, health, logs, events, logout…

export class ClientCommandsModule extends createModuleContext({
    providers: [
        ProjectsCommand,
        ProjectsListCommand,
        ProjectsShowCommand,
        DeploymentsCommand,
        DeploymentsListCommand,
        DeploymentsLogsCommand,
        DeploymentsTriggerCommand,
        LoginCommand,
        // …
    ],
}) {}
```

```ts
// apps/cli/src/commands/setup/setup-commands.module.ts
import { createModuleContext } from '@deployer/nest-effect'

import { ConfigureCommand } from './configure.command'
import { JoinCommand } from './join.command'
import { StartSetupCommand } from './start.command'
import { UpgradeCommand } from './upgrade.command'

export class SetupCommandsModule extends createModuleContext({
    providers: [
        StartSetupCommand,
        ConfigureCommand,
        JoinCommand,
        UpgradeCommand,
    ],
}) {}
```

The Effect services live in separate modules. They are the only providers the effect runtime collects:

```ts
// apps/cli/src/local/local-services.module.ts
import { createModuleContext } from '@deployer/nest-effect'

import { LocalStateModule } from './local-state.module'
import { DoctorCommandService } from '../commands/local/doctor.service'
import { StartCommandService } from '../commands/local/start.service'
import { StatusCommandService } from '../commands/local/status.service'
import { StopCommandService } from '../commands/local/stop.service'

export class LocalServicesModule extends createModuleContext({
    imports: [LocalStateModule],
    providers: [
        { provide: StatusCommandService, useClass: StatusCommandService.live },
        { provide: StartCommandService, useClass: StartCommandService.live },
        { provide: StopCommandService, useClass: StopCommandService.live },
        { provide: DoctorCommandService, useClass: DoctorCommandService.live },
    ],
}) {}
```

```ts
// apps/cli/src/client/client-services.module.ts
import { createModuleContext } from '@deployer/nest-effect'

import { BffClientModule } from './bff-client.module'
import { CredentialsStore } from './credentials-store'
import { ProjectsListService } from '../commands/client/projects/projects-list.service'
import { ProjectsShowService } from '../commands/client/projects/projects-show.service'
import { DeploymentsLogsService } from '../commands/client/deployments/deployments-logs.service'

export class ClientServicesModule extends createModuleContext({
    imports: [BffClientModule],
    providers: [
        { provide: CredentialsStore, useClass: CredentialsStore.live },
        { provide: ProjectsListService, useClass: ProjectsListService.live },
        { provide: ProjectsShowService, useClass: ProjectsShowService.live },
        {
            provide: DeploymentsLogsService,
            useClass: DeploymentsLogsService.live,
        },
        // …
    ],
}) {}
```

`SetupServicesModule` follows the same shape for the session/tunnel services. `CliModule` imports the command modules **and** the service modules:

```ts
// apps/cli/src/cli.module.ts
import {
    assertRequirementsMet,
    createModuleContext,
} from '@deployer/nest-effect'
import { EffectHostModule, EffectRuntimeModule } from '@deployer/nest-effect'

import { ClientCommandsModule } from './commands/client/client-commands.module'
import { LocalCommandsModule } from './commands/local/local-commands.module'
import { SetupCommandsModule } from './commands/setup/setup-commands.module'
import { ClientServicesModule } from './client/client-services.module'
import { LocalServicesModule } from './local/local-services.module'
import { SetupServicesModule } from './setup/setup-services.module'
import { CliRuntimeModule } from './runtime/cli-runtime.module'
import { EffectCommandModule } from './runtime/effect-command'

import type { DeployerConfig } from './runtime/config'

export function cliModule(config: DeployerConfig) {
    class CliModule extends createModuleContext({
        imports: [
            EffectRuntimeModule,
            EffectHostModule,
            EffectCommandModule,
            CliRuntimeModule.forRoot(config),
            LocalCommandsModule,
            ClientCommandsModule,
            SetupCommandsModule,
            LocalServicesModule,
            ClientServicesModule,
            SetupServicesModule,
        ],
    }) {}

    return assertRequirementsMet(CliModule)
}
```

This split is the point:

- Command modules are the **Nest discovery surface**; they provide no domain services.
- Service modules are the **Effect DI surface**; they provide the `Context.Service` use cases and their collaborators.
- Command classes have no constructors, so Nest cannot become a second dependency graph for command behavior.
- `EffectRuntime` collects the service tags into the one `ManagedRuntime`; `EffectHost.run` resolves them inside `execute`.

### 3.5 Command groups: parent `@Command`, children `@SubCommand`

nest-commander's grouping mechanism is a parent command with `subCommands` and child classes decorated with `@SubCommand`. The parent is still an `@Injectable` `EffectCommandRunner` with no constructor; it exists so `deployer projects list` is a Commander group rather than a flat `projects-list` name.

```ts
// apps/cli/src/commands/client/projects/projects.command.ts
import { Injectable } from '@nestjs/common'
import { Effect } from 'effect'

import { Command, type CommandResult } from '../../runtime/effect-command'
import { CliCommand } from '../../cli-command'
import { ProjectsListCommand } from './projects-list.command'
import { ProjectsShowCommand } from './projects-show.command'

@Command({
    name: 'projects',
    description: 'Inspect projects',
    subCommands: [ProjectsListCommand, ProjectsShowCommand],
})
@Injectable()
export class ProjectsCommand extends CliCommand {
    execute(): Effect.Effect<CommandResult> {
        // Bare `deployer projects`: print the group's help and fail usage.
        this.command.outputHelp()
        return Effect.succeed({
            data: undefined,
            human: '',
            exitCode: 2,
        })
    }
}
```

```ts
// apps/cli/src/commands/client/projects/projects-list.command.ts
import { Injectable } from '@nestjs/common'
import {
    SubCommand,
    Option,
    type CommandResult,
    type CommandError,
} from '../../../runtime/effect-command'
import { Effect } from 'effect'

import { CliOutput } from '../../../runtime/cli-output'
import { CliCommand } from '../../cli-command'
import { invalidOption } from '../../../runtime/commander-errors'
import { CommandUsageError } from '../../../runtime/errors'
import {
    projectsListInput,
    type ProjectsListOptions,
} from './projects-list.input'
import { renderProjectTable } from './projects-list.render'
import { ProjectsListService } from './projects-list.service'

type ProjectsListOutput = {
    readonly data: readonly { readonly id: string; readonly name: string }[]
}

@SubCommand({
    name: 'list',
    description: 'List projects',
})
@Injectable()
export class ProjectsListCommand extends CliCommand<
    ProjectsListService | CliOutput
> {
    execute(
        args: string[],
        options: ProjectsListOptions
    ): Effect.Effect<
        CommandResult<ProjectsListOutput>,
        CommandError,
        ProjectsListService | CliOutput
    > {
        return Effect.gen(function* () {
            const parsed = projectsListInput.safeParse({ args: {}, options })
            if (!parsed.success) {
                return yield* new CommandUsageError(parsed.error.issues)
            }

            const projects = yield* ProjectsListService
            const output = yield* CliOutput
            const page = yield* projects.list(parsed.data.options.limit)
            yield* output.log({
                level: 'info',
                message: `projects: ${String(page.data.length)}`,
            })
            return { data: page, human: renderProjectTable(page) }
        })
    }

    @Option({
        flags: '-n, --limit <count>',
        description: 'Maximum projects to return',
    })
    parseLimit(value: string): number {
        const parsed = Number(value)
        if (!Number.isInteger(parsed) || parsed <= 0) {
            throw invalidOption('--limit expects a positive integer')
        }
        return parsed
    }
}
```

`@SubCommand` is nest-commander's child decorator; it is the correct form for `projects list`. Top-level commands use `@Command`. The class references in `subCommands` are the registration link; no separate group registry exists. Nested groups are possible by giving a `@SubCommand` its own `subCommands` array, but the CLI surface should stay two levels deep (resource + verb) per report 01.

**Scope modules vs Commander groups.** `LocalCommandsModule`/`ClientCommandsModule`/`SetupCommandsModule` are Nest modules grouped by runtime scope (what the process may reach). `ProjectsCommand`/`ProjectsListCommand` are Commander groups inside the client module. The two axes are independent; this is why the module layout does not need one Nest module per resource.

### 3.6 Global options, `@Option` parsing, and Zod

Global flags are declared once in an abstract `CliCommand` base class that extends `EffectCommandRunner`. nest-commander's discovery walks the prototype chain, so inherited `@Option` methods are registered on every command; the help test in §3.10 proves it.

```ts
// apps/cli/src/commands/cli-command.ts
import { Option, EffectCommandRunner } from '../runtime/effect-command'
import z from 'zod/v4'

import { invalidOption } from '../runtime/commander-errors'

export interface GlobalOptions {
    json?: boolean
    quiet?: boolean
    verbose?: boolean
    env?: 'production' | 'local'
    imageSource?: 'registry' | 'local-build'
    api?: string
    orchestrator?: string
    setupUrl?: string
    relay?: string
    registry?: string
    correlationId?: string
}

const environment = z.enum(['production', 'local'])
const imageSource = z.enum(['registry', 'local-build'])

/** One shared fragment; every command input extends it. */
export const globalOptions = z.object({
    json: z.boolean().default(false),
    quiet: z.boolean().default(false),
    verbose: z.boolean().default(false),
    env: environment.optional(),
    imageSource: imageSource.optional(),
    api: z.string().url().optional(),
    orchestrator: z.string().url().optional(),
    setupUrl: z.string().url().optional(),
    relay: z.string().url().optional(),
    registry: z.string().min(1).optional(),
    correlationId: z.string().min(1).max(128).optional(),
})

export abstract class CliCommand<
    Requirements = never,
> extends EffectCommandRunner<Requirements> {
    @Option({
        flags: '--json',
        description: 'Machine-readable output on stdout',
    })
    parseJson(): boolean {
        return true
    }

    @Option({ flags: '--quiet', description: 'Suppress non-error output' })
    parseQuiet(): boolean {
        return true
    }

    @Option({
        flags: '--verbose',
        description: 'Verbose diagnostics on stderr',
    })
    parseVerbose(): boolean {
        return true
    }

    @Option({
        flags: '--env <environment>',
        description: 'Delivery environment: production | local',
    })
    parseEnv(value: string): 'production' | 'local' {
        const parsed = environment.safeParse(value)
        if (!parsed.success) {
            invalidOption('--env expects production or local')
        }
        return parsed.data
    }

    @Option({
        flags: '--image-source <source>',
        description: 'Artifact source: registry | local-build',
    })
    parseImageSource(value: string): 'registry' | 'local-build' {
        const parsed = imageSource.safeParse(value)
        if (!parsed.success) {
            invalidOption('--image-source expects registry or local-build')
        }
        return parsed.data
    }

    @Option({ flags: '--api <url>', description: 'BFF base URL' })
    parseApi(value: string): string {
        return value
    }

    @Option({ flags: '--orchestrator <url>', description: 'Orchestrator URL' })
    parseOrchestrator(value: string): string {
        return value
    }

    @Option({ flags: '--setup-url <url>', description: 'Setup UI URL' })
    parseSetupUrl(value: string): string {
        return value
    }

    @Option({ flags: '--relay <url>', description: 'Relay URL' })
    parseRelay(value: string): string {
        return value
    }

    @Option({ flags: '--registry <url>', description: 'Registry prefix' })
    parseRegistry(value: string): string {
        return value
    }

    @Option({
        flags: '--correlation-id <id>',
        description: 'Correlation id for this invocation',
    })
    parseCorrelationId(value: string): string {
        return value
    }
}
```

**`@Option` is the Commander layer; Zod is the semantic layer.** `@Option` methods parse individual tokens and may reject an invalid enum immediately (`InvalidArgumentError`, mapped to exit 2). The command's `execute` then validates the complete typed object with one Zod schema, exactly as a contract procedure validates its input before the handler. This catches cross-field rules (`--quiet` with `--json`, a required argument combination) that a per-flag parser cannot see.

```ts
// apps/cli/src/commands/local/status.input.ts
import z from 'zod/v4'

import { globalOptions } from '../cli-command'

export const statusInput = z
    .object({
        args: z.object({}),
        options: globalOptions.extend({
            wide: z.boolean().default(false),
        }),
    })
    .refine((value) => !(value.options.json && value.options.quiet), {
        path: ['options', 'quiet'],
        message: '--json and --quiet are mutually exclusive',
    })

export type StatusOptions = z.infer<typeof statusInput>['options']
export type StatusInput = z.infer<typeof statusInput>
```

A command with arguments:

```ts
@Command({
    name: 'trigger',
    description: 'Trigger a deployment',
    arguments: '<serviceId>',
    argsDescription: { serviceId: 'Service id' },
})
@Injectable()
export class DeploymentsTriggerCommand extends CliCommand<
    DeploymentsTriggerService | CliOutput
> {
    execute(
        args: string[],
        options: DeploymentsTriggerOptions
    ): Effect.Effect<
        CommandResult,
        CommandUsageError,
        DeploymentsTriggerService | CliOutput
    > {
        return Effect.gen(function* () {
            const parsed = deploymentsTriggerInput.safeParse({
                args: { serviceId: args[0] },
                options,
            })
            if (!parsed.success) {
                return yield* new CommandUsageError(parsed.error.issues)
            }
            // …yield DeploymentsTriggerService and run…
        })
    }

    @Option({
        flags: '-e, --environment <name>',
        description: 'Environment name',
        defaultValue: 'production',
    })
    parseEnvironment(value: string): string {
        return value
    }
}
```

`@Option`'s `defaultValue` is for help and Commander's default; the Zod schema still declares the authoritative default. Do not put business logic in an `@Option` parser: parsers run before the full option set is known, produce one string error, and cannot express a cross-field rule.

### 3.7 Clients, transports, streams

The CLI must not invent a second client layer. The BFF client is the existing `ServiceClientRegistry` + `BaseClient` recipe with CLI-specific origin and credentials. A use case yields `BffClient`; the command's `execute` yields the use case.

```ts
// apps/cli/src/client/bff-procedures.ts
import { BaseClient } from '@deployer/service-client'

import { bffContract } from '@deployer/bff-contracts'

import type { ServiceClientBinder } from '@deployer/service-client'

export class BffProcedures extends BaseClient<typeof bffContract> {
    constructor(binder: ServiceClientBinder) {
        super(binder, { service: 'bff', contract: bffContract })
    }
}
```

```ts
// apps/cli/src/client/bff-client.ts
import { Context, Effect } from 'effect'

import { ServiceClientRegistry } from '@deployer/service-client'

import { BffProcedures } from './bff-procedures'
import { CredentialsStore } from './credentials-store'
import { CliError } from '../runtime/errors'
import { DeploymentMode } from '../runtime/deployment-mode'

import type { EffectClient } from '@orpc/effect'
import type { ContractRouterClient } from '@orpc/contract'
import type { BffContract } from '@deployer/bff-contracts'

export type BffClientShape = {
    readonly client: () => Effect.Effect<
        EffectClient<ContractRouterClient<BffContract>>,
        CliError,
        DeploymentMode | CredentialsStore
    >
}

export class BffClient extends Context.Service<BffClient, BffClientShape>()(
    'cli/BffClient'
) {
    static readonly live = class BffClientImpl implements BffClientShape {
        private readonly clients = new Map<
            string,
            EffectClient<ContractRouterClient<BffContract>>
        >()

        client(): ReturnType<BffClientShape['client']> {
            return Effect.gen({ self: this }, function* () {
                const mode = yield* DeploymentMode
                const credentials = yield* CredentialsStore
                yield* credentials.ensureLoaded()
                const origin = mode.endpoints.bffUrl

                const cached = this.clients.get(origin)
                if (cached !== undefined) return cached

                const registry = new ServiceClientRegistry({
                    resolveOrigin: () => origin,
                    // Read per request: one cached client serves every command,
                    // and the token can change after `deployer login`.
                    headers: () => credentials.headers(),
                    timeoutMs: mode.timeouts.bffMs,
                })

                const client = new BffProcedures(registry).effect
                this.clients.set(origin, client)
                return client
            })
        }
    }
}
```

This reuses:

- `ServiceClientRegistry`'s one-client-per-`(service, contract)` cache, per-request headers, `OpenAPILink` + `makeServiceFetch` deadline/retry policy, and `reviveDates` interceptor (`service-client.registry.ts:184-248`);
- `BaseClient.effect` → `bindEffect` → `createEffectClient` (`base-client.ts:71-73`; `service-client.registry.ts:150-170`);
- the contract package's types; no hand-written request/response types.

**Streams.** A command that tails logs yields the client call, which is an Effect of an `AsyncIterable` for an `eventIterator` contract, and consumes it with `Stream.fromAsyncIterable`:

```ts
const client = yield * bff.client()
const chunks = yield * client.deployments.logs({ params: { id } })
yield *
    Stream.fromAsyncIterable(
        chunks,
        (cause) => new CliStreamError({ cause })
    ).pipe(
        Stream.runForEach((chunk) =>
            output.log({ level: 'info', message: chunk.message })
        )
    )
```

`ServiceClientRegistry.bindEffect` returns the decoded `AsyncIterable`; `Stream.fromAsyncIterable` is enough for `eventIterator`/`streamed()` contracts. If a command specifically wants the plugin's typed Effect `Stream` conversion, build the BFF link directly with `OpenAPILink({ plugins: [new StreamLinkPlugin(contract, onError)] })` + `createORPCClient` + `createEffectClient`; that is the same stack, but the registry is preferred for unary calls because it also owns date revival and the deadline/retry policy. The transport is the same event iterator either way (`00-stack-alignment.md` §4); the plugin only chooses the caller's shape. The CLI must not add a second SSE parser like `commands.ts:219-295`.

**The relay/tunnel.** The relay is an oRPC WebSocket RPC peer. The CLI dials out with `RPCLink` and `createEffectClient`, reusing `openWebSocketConnection`:

```ts
// apps/cli/src/client/tunnel-client.ts
import { createORPCClient } from '@orpc/client'
import { createEffectClient } from '@orpc/effect'

import { openWebSocketConnection } from '@deployer/mesh-client'

import type { ContractRouterClient, RouterContract } from '@orpc/contract'
import type { EffectClient } from '@orpc/effect'

export function openTunnel<C extends RouterContract>(options: {
    /** Type witness: the caller supplies the relay contract. */
    readonly contract: C
    readonly url: string
    readonly credential: string
}): {
    readonly client: EffectClient<ContractRouterClient<C>>
    readonly close: () => Promise<void>
} {
    const connection = openWebSocketConnection({
        url: options.url,
        credential: options.credential,
        reconnectDelayMs: 2_000,
        maxAttempts: 3,
    })

    const client = createEffectClient(
        createORPCClient<ContractRouterClient<C>>(connection.link)
    )

    return { client, close: connection.close }
}
```

- Server side: `RPCHandler` from `@orpc/server/websocket`, or the hardened `attachMeshWebSocket` gateway (`packages/mesh/server/src/mesh-websocket.ts:1-20, 120`). Report 08 owns the relay/CLI contract and the tunnel lifecycle.
- The credential travels in the `Authorization` upgrade header, never a query parameter (`websocket-link.ts:11-16`).
- No `ws.on('message')` switch, no custom frame envelope, no second event bus.

**What is deliberately not re-implemented:** auth/actor headers, deadlines, safe retries, date revival, domain-error normalization, SSE framing, WebSocket keepalive/drain, and the effect client's interruption semantics. All of them already exist in `@deployer/service-client`, `@deployer/effect-orpc`, `@deployer/orpc-utils`, and `@orpc/effect`.

### 3.8 Output, logging, progress, and `implementation.log`

`EffectCommandRunner.run` creates one `CliOutput` per invocation and provides it to `execute`. Every result, failure, progress line, and defect goes through that service; command and use-case code never writes to `process.stdout` directly.

```ts
// apps/cli/src/runtime/cli-output.ts
import { Cause, Context, Effect } from 'effect'

import type { DeploymentModeReport } from './deployment-mode'

export type OutputMode = 'human' | 'json' | 'quiet'

export type CommandResult<T = unknown> = {
    readonly data: T
    readonly human: string
    /** Nonzero for a report that ran successfully but found a problem. */
    readonly exitCode?: 0 | 1 | 2 | 3 | 4 | 5 | 6
}

export type ProgressEvent = {
    readonly step: string
    readonly state: 'start' | 'done' | 'failed' | 'skipped'
    readonly message?: string
}

export type LogEntry = {
    readonly level: 'debug' | 'info' | 'warn' | 'error'
    readonly message: string
    readonly fields?: Readonly<Record<string, unknown>>
}

export type CliFailure = {
    readonly code: string
    readonly message: string
    readonly details?: unknown
    readonly correlationId?: string
}

export type CliOutputShape = {
    readonly command: string
    readonly mode: OutputMode
    readonly version: string
    readonly environment: DeploymentModeReport
    readonly result: <T>(result: CommandResult<T>) => Effect.Effect<void>
    readonly progress: (event: ProgressEvent) => Effect.Effect<void>
    readonly log: (entry: LogEntry) => Effect.Effect<void>
    readonly failure: (failure: CliFailure) => Effect.Effect<void>
    /** Synchronous by design: `handle`'s defect logger is a void callback. */
    readonly defect: (
        cause: Cause.Cause<unknown>,
        correlationId: string
    ) => void
}

export class CliOutput extends Context.Service<CliOutput, CliOutputShape>()(
    'cli/Output'
) {
    static readonly live = class CliOutputImpl implements CliOutputShape {
        // stdout: result; stderr: progress/log/failure/defect
    }
}

/** Pure factory: no Nest provider, no constructor injection. */
export function makeCliOutput(options: {
    readonly command: string
    readonly options: {
        readonly json?: boolean
        readonly quiet?: boolean
        readonly verbose?: boolean
    }
    readonly environment: DeploymentModeReport
    readonly version: string
}): CliOutputShape {
    return new CliOutput.live({
        command: options.command,
        mode: options.options.quiet
            ? 'quiet'
            : options.options.json
              ? 'json'
              : 'human',
        version: options.version,
        environment: options.environment,
        stdout: process.stdout,
        stderr: process.stderr,
        isTty: process.stderr.isTTY === true,
        color: process.env.NO_COLOR === undefined,
    })
}
```

The three output channels remain separate:

| Channel                  | Destination                               | Content                                                                  | `--json`                                     |
| ------------------------ | ----------------------------------------- | ------------------------------------------------------------------------ | -------------------------------------------- |
| **Result**               | stdout                                    | one `CommandResult` (human text or one JSON envelope)                    | exactly one JSON document                    |
| **Diagnostics/progress** | stderr (and optional log file)            | `Effect.log`, spans, progress, warnings                                  | NDJSON on stderr or suppressed; never stdout |
| **Product events**       | configurator event iterator (oRPC SSE/WS) | `implementation.progress`, `implementation.log`, `implementation.failed` | unchanged; UI still receives them            |

**Effect logging and spans.** Use `Effect.logInfo`/`logWarning`/`logError`, `Effect.annotateLogs({ command, environment, correlationId })`, and `Effect.withSpan('cli.<command>')`. Install a logger layer that writes to **stderr**:

```ts
// apps/cli/src/runtime/cli-logger.ts
import { Logger } from 'effect'

export function cliLoggerLayer(mode: 'human' | 'json' | 'quiet') {
    if (mode === 'json') {
        return Logger.layer([Logger.withConsoleError(Logger.formatJson)])
    }
    return Logger.layer([Logger.withConsoleError(Logger.formatSimple)])
}
```

`Logger.withConsoleError` is essential: the default console logger writes to stdout, which would corrupt `--json`. Report 15 owns the final structured record shape and destinations (`15-observability-testing.md` §3.2).

**Human progress.** `CliOutput.progress` renders a step/state/message. On a TTY it may use a spinner (`ora` with `stream: process.stderr`); when `process.stderr.isTTY !== true`, `--json`, `--quiet`, or `CI=true`, it prints plain lines or nothing. A spinner must never be started in JSON mode.

**`implementation.log`.** The configurator schema already exists (`packages/configurator-protocol/src/events.ts:55-62`). The CLI adapter is a curated product-event sink, not a pipe to Docker:

```ts
// apps/cli/src/runtime/implementation-log.ts
import { Context, Effect } from 'effect'

import { implementationLogSchema } from '@deployer/configurator-protocol'

import type { z } from 'zod/v4'

export type ImplementationLogEvent = z.infer<typeof implementationLogSchema>

/** The producer supplies the payload; the session publisher owns eventId/sequence. */
export type ImplementationLogInput = Omit<
    ImplementationLogEvent,
    'eventId' | 'sequence'
>

export type ImplementationLogSinkShape = {
    readonly publish: (
        event: ImplementationLogInput
    ) => Effect.Effect<void, never, never>
}

export class ImplementationLogSink extends Context.Service<
    ImplementationLogSink,
    ImplementationLogSinkShape
>()('cli/ImplementationLogSink') {
    static readonly live = class ImplementationLogSinkImpl implements ImplementationLogSinkShape {
        publish(event: ImplementationLogInput) {
            return Effect.sync(() => {
                process.stderr.write(`${event.level}: ${event.message}\n`)
            })
        }
    }
}
```

The setup/implementation command yields `ImplementationScope` (operation id + revision) and calls `sink.publish({ type: 'implementation.log', operationId, revision, level, message })`. The live implementation composes the stderr writer with the session publisher (report 06/08's adapter), which assigns `eventId`/`sequence` and forwards the event over the oRPC event iterator; the browser receives it through the same contract as every other setup event. **It never writes to stdout**, so `--json` remains a single document. The line is stripped of ANSI, truncated (report 15 recommends 2 KiB per line and a bounded event), and redacted before it reaches the relay.

### 3.9 Exit codes, errors, interruption, and `--quiet`

**Decision:** `EffectCommandRunner.run` sets `process.exitCode`; it never calls `process.exit`. The top-level bootstrap calls `process.exit(process.exitCode ?? 0)` only after `CommandFactory.run` has closed the context, as the archive does.

| Code  | Meaning                         | Triggers                                                                                                |
| ----- | ------------------------------- | ------------------------------------------------------------------------------------------------------- |
| `0`   | success                         | `Exit` success with `result.exitCode` absent or `0`                                                     |
| `1`   | generic failure                 | unknown typed failure, defect, `not_found`, `conflict`, `forbidden`                                     |
| `2`   | invalid usage                   | Commander error, Zod issue, `CommandUsageError`, `--json` + `--quiet`, invalid `--env`/`--image-source` |
| `3`   | configuration required          | `INACTIVE` / no `node_config`; command returns `exitCode: 3`                                            |
| `4`   | platform unhealthy              | `DEGRADED`/`FAILED`, `BAD_GATEWAY`, health report failure                                               |
| `5`   | engine/dependency unavailable   | `DockerUnavailable`, `FAILED_DEPENDENCY`, registry/artifact missing                                     |
| `6`   | authentication required/expired | `UNAUTHORIZED`, missing/expired credential                                                              |
| `130` | interrupted by SIGINT           | `Cause.hasInterruptsOnly` after SIGINT                                                                  |
| `143` | terminated by SIGTERM           | `Cause.hasInterruptsOnly` after SIGTERM                                                                 |

Report 01 owns the final public table; this report owns the mapping mechanism. The table is a `Record`, so a new `ORPCError` code cannot be silently omitted.

```ts
// apps/cli/src/runtime/exit-codes.ts
import { Cause, Exit } from 'effect'

import { CliError } from './errors'

import type { ORPCError } from '@orpc/client'

export type ExitCode = 0 | 1 | 2 | 3 | 4 | 5 | 6 | 130 | 143

const BY_ORPC_CODE: Record<string, ExitCode> = {
    BAD_REQUEST: 2,
    UNAUTHORIZED: 6,
    FORBIDDEN: 1,
    NOT_FOUND: 1,
    CONFLICT: 1,
    FAILED_DEPENDENCY: 5,
    BAD_GATEWAY: 4,
    INTERNAL_SERVER_ERROR: 1,
}

export function exitCodeFor(error: unknown): ExitCode {
    if (error instanceof CliError) return error.exitCode
    if (isOrpcError(error)) return BY_ORPC_CODE[error.code] ?? 1
    return 1
}

export function exitCodeForExit(
    exit: Exit.Exit<unknown, unknown>,
    signal: NodeJS.Signals | undefined
): ExitCode {
    if (Exit.isSuccess(exit)) return 0
    if (Cause.hasInterruptsOnly(exit.cause)) {
        return signal === 'SIGTERM' ? 143 : 130
    }
    const failure = Cause.findErrorOption(exit.cause)
    if (failure._tag === 'Some') return exitCodeFor(failure.value)
    return 1
}

function isOrpcError(value: unknown): value is ORPCError<string, unknown> {
    return (
        typeof value === 'object' &&
        value !== null &&
        'code' in value &&
        typeof (value as { code: unknown }).code === 'string'
    )
}
```

```ts
// apps/cli/src/runtime/outcome.ts
import { Cause, Effect, Exit } from 'effect'

import { exitCodeForExit } from './exit-codes'

import type { CliOutputShape } from './cli-output'
import type { CliSignalsShape } from './cli-signals'

export async function outcomeOf(
    exit: Exit.Exit<unknown, unknown>,
    options: {
        readonly output: CliOutputShape
        readonly signals: CliSignalsShape
    }
): Promise<number> {
    if (Exit.isSuccess(exit)) {
        const result = exit.value as {
            readonly data: unknown
            readonly human: string
            readonly exitCode?: number
        }
        await Effect.runPromise(options.output.result(result))
        return result.exitCode ?? 0
    }

    const code = exitCodeForExit(exit, options.signals.received())
    const failure = Cause.findErrorOption(exit.cause)
    await Effect.runPromise(
        options.output.failure(
            failure._tag === 'Some'
                ? toCliFailure(failure.value)
                : { code: 'INTERNAL_ERROR', message: 'internal error' }
        )
    )
    return code
}
```

`toCliFailure` maps a `CliError`/`ORPCError`/unknown to the envelope's `{ code, message, details, correlationId }`; a defect never exposes its cause, only the correlation id.

**Cause handling.** `Exit.isSuccess` → render the result; `Cause.hasInterruptsOnly` → 130/143; `Cause.findErrorOption` → typed error → table; otherwise a defect → 1, with `Cause.pretty` only under `--verbose` (and redacted). A cause that contains both a failure and an interrupt is treated as a failure; cleanup finished, but the command did fail.

**Signals.** `CliSignals` is a plain helper, not a Nest provider. `EffectCommandRunner.run` creates one per invocation:

```ts
export type CliSignalsShape = {
    readonly interrupt: Effect.Effect<never>
    readonly received: () => NodeJS.Signals | undefined
}

export class CliSignals implements CliSignalsShape {
    // installs SIGINT/SIGTERM on construction of the interrupt effect,
    // completes a Deferred, removes listeners in a finalizer
}
```

`EffectCommandRunner` races `execute` against `signals.interrupt`; `Effect.raceFirst` interrupts the losing branch, so the use case's `Effect.acquireRelease` finalizers and any in-flight `createEffectClient` call are aborted. After the first signal, a second SIGINT within a short grace window (for example 5 s) force-exits 130 after flushing stderr; this is the only `process.exit` inside the command path, and it is a watchdog, not a control-flow primitive.

**`--quiet` and errors.** `--quiet` suppresses result and progress output but not a fatal error line. If the operator truly wants no stderr, they can redirect it; a silent nonzero exit with no message is hostile to debugging. The final decision belongs to report 01.

**Commander errors.** `commanderErrorHandler` sets 0 for help/version and 2 for every other Commander error, then throws. `serviceErrorHandler` ignores help/version, keeps an already-set 2, and sets 1 for an uncaught action error. This is the only path that maps a `CommanderError` to an exit code; command classes never see it.

### 3.10 Testing: nest-commander + Effect without spawning a process

| Layer                    | What is tested                                                    | How                                                                                                                                                                                                                                                                                                                |
| ------------------------ | ----------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| **Adapter host**         | `EffectCommandRunner` runs the Effect and sets `process.exitCode` | `EffectCommandRunner.setHost(fakeHost)` where `fakeHost.run` runs the program; `new StatusCommand()` (zero arguments); `await command.run([], options)`; assert `process.exitCode`; `clearHost()` in `afterEach`.                                                                                                  |
| **Command `execute`**    | Business logic and typed failures                                 | `new StatusCommand().execute([], options)` with `Effect.provideService(StatusCommandService, fake)` and `Effect.provideService(CliOutput, fakeOutput)`; run with `Effect.runPromise(Effect.exit(...))`; assert on the typed failure class/`_tag`. No Nest.                                                         |
| **`@Option` parsers**    | Primitive coercion and invalid values                             | Call `command.parseLimit('10')`, `command.parseEnv('local')`; expect a value or `InvalidArgumentError`.                                                                                                                                                                                                            |
| **Discovery/help**       | Every `@Command`/`@SubCommand` is registered and listed           | Temporarily set `process.argv = ['node', 'deployer', '--help']`; capture `process.stdout.write`; call `CommandFactory.run(TestModule, { logger: false, errorHandler: helpErrorHandler })`; assert `status`, `projects list`, etc. appear. This boots a small test module, not a process.                           |
| **Nest wiring**          | Every provider constructs; requirements resolve                   | `const module = await Test.createTestingModule({ imports: [cliModule(testConfig)] }).compile()`; `expect(assertEveryProviderResolves(module)).toEqual([])` (`packages/nest/effect/src/testing.ts:108-156`). Call `module.init()` to run `EffectHost.onApplicationBootstrap`; call `module.close()` in `afterEach`. |
| **No constructor DI**    | Command classes do not inject domain services                     | `expect(StatusCommand.length).toBe(0)`; `Reflect.getMetadata('design:paramtypes', StatusCommand)` is empty/undefined; a source check has no `constructor(` in `*.command.ts`.                                                                                                                                      |
| **Exit codes**           | Every error kind and cause variant                                | `describe.each` over `[effect, expected]`; build the `Exit` with `Effect.runPromise(Effect.exit(effect.pipe(handle(...), provideRequest(...))))`; assert `exitCodeForExit`. Include success, `CliError`, `ORPCError('UNAUTHORIZED')`, `DockerUnavailable`, `Effect.die`, `Effect.interrupt`.                       |
| **JSON output**          | One document on stdout, no logs                                   | Fake streams; run `CliOutput.result`; `JSON.parse(stdout)`; assert `stderr` is empty in JSON mode and the envelope has `environment`/`data`.                                                                                                                                                                       |
| **`implementation.log`** | Event shape and fan-out                                           | Fake `ImplementationLogSink`/session publisher; run a program that logs inside `ImplementationScope`; assert `implementationLogSchema.safeParse(event).success` and that stdout received only the final result.                                                                                                    |
| **Startup budget**       | `--help` does not import the world                                | Measure `CommandFactory.run(TestModule, help)` in a benchmark; assert a budget (for example < 500 ms in CI). This is the replacement for the old metadata-only fast path.                                                                                                                                          |

`CommandFactory.run` closes the context in `finally`, so a test that calls it does not leak the app. It reads `process.argv`; save/restore it. It uses a fresh Commander instance per app, so there is no Commander singleton leak. `EffectCommandRuntimeBootstrap` clears the static host in `onModuleDestroy`; tests also call `EffectCommandRunner.clearHost()` defensively.

---

## 4. Dual-mode impact

### 4.1 Terminology: two different "local"s

The brief uses "local" for two orthogonal things. This report uses distinct names to avoid a design bug:

| Concept                  | Type                    | Values                      | Meaning                                                                                         |
| ------------------------ | ----------------------- | --------------------------- | ----------------------------------------------------------------------------------------------- |
| **Delivery environment** | `DeploymentEnvironment` | `production` \| `local`     | Where artifacts and endpoints come from. Selected by `DEPLOYER_ENV`.                            |
| **Artifact source**      | `ImageSource`           | `registry` \| `local-build` | How images/tools resolve. Selected by `DEPLOYER_IMAGE_SOURCE`, defaulting from the environment. |
| **Command scope**        | `CommandScope`          | `local` \| `client`         | Whether a command needs a running platform/BFF. This is **not** `DEPLOYER_ENV`.                 |

`deployer status` is a **local-scope** command; it may run with `DEPLOYER_ENV=production` or `local`, and it reports which. `deployer projects list` is a **client-scope** command; it can also run in either delivery environment. The two axes must never be collapsed into one boolean.

### 4.2 Initial mode at boot, flags applied before `execute`

`CommandFactory.run` boots Nest before Commander parses the command line. The `DeploymentMode` service therefore starts from env/profile at module construction, then `EffectCommandRunner.run` applies the parsed global flags **once**, before `execute` runs:

```ts
// apps/cli/src/runtime/config.ts
import { resolveDeployerConfig } from '@deployer/env'

export function initialDeployerConfig(env: NodeJS.ProcessEnv) {
    // No argv here: Commander has not parsed yet. The flags are applied by
    // EffectCommandRunner.run before execute() reads DeploymentMode.
    return resolveDeployerConfig({
        env,
        profile: readProfile(),
    })
}
```

This is the one place where boot order matters. There is no pre-scan of the command line, no second parser, and no `program.ts`. `--env`/`--image-source`/`--api`/`--orchestrator`/`--setup-url`/`--relay`/`--registry` are declared once on the `CliCommand` base (§3.6); Commander parses them after boot; `EffectCommandRunner.run` calls `mode.apply(options)`; every use case that yields `DeploymentMode` sees the updated value. `apply` re-resolves the mode profile's default endpoints when `--env`/`--image-source` changes, then overlays explicit endpoint flags; `--api` without `--env` therefore changes only the BFF URL, while `--env local` changes the default endpoint set. `--help`/`--version` never run `execute`, so they show the env/profile-derived values (or no mode at all); that is acceptable and documented.

`.env` is special because it must be loaded before Nest constructs providers. `main.ts` may call a tiny `loadDotenvIfLocal(process.env)` before `CommandFactory.run`; report 12 owns the exact rule (`.env` is not a fifth source and is loaded only when local is already resolved or `--env-file` is explicit). This is a bootstrap concern, not a command registry.

### 4.3 `DeploymentMode` is an Effect service

```ts
// apps/cli/src/runtime/deployment-mode.ts
import { Context } from 'effect'

export type DeploymentModeShape = {
    readonly environment: 'production' | 'local'
    readonly imageSource: 'registry' | 'local-build'
    readonly origin: 'flag' | 'env' | 'profile' | 'default'
    readonly endpoints: {
        readonly bffUrl: string
        readonly orchestratorUrl: string
        readonly setupUiUrl: string
        readonly relayUrl?: string
        readonly registryUrl?: string
    }
    readonly timeouts: {
        readonly bffMs: number
        readonly orchestratorMs: number
    }
    /** Called once from EffectCommandRunner.run with the parsed global flags. */
    readonly apply: (options: {
        readonly env?: 'production' | 'local'
        readonly imageSource?: 'registry' | 'local-build'
        readonly api?: string
        readonly orchestrator?: string
        readonly setupUrl?: string
        readonly relay?: string
        readonly registry?: string
    }) => void
    readonly report: () => DeploymentModeReport
}

export type DeploymentModeReport = {
    readonly environment: DeploymentModeShape['environment']
    readonly imageSource: DeploymentModeShape['imageSource']
    readonly origin: DeploymentModeShape['origin']
    readonly endpoints: DeploymentModeShape['endpoints']
    readonly releaseVersion?: string
    readonly localStack?: 'compose-prod' | 'compose-dev' | 'native'
}

export class DeploymentMode extends Context.Service<
    DeploymentMode,
    DeploymentModeShape
>()('cli/DeploymentMode') {
    static readonly live = class DeploymentModeImpl implements DeploymentModeShape {
        // Mutable process-scoped config: one command per process, and
        // EffectCommandRunner.run() is the only writer after construction.
    }
}
```

The mode is provided globally by `CliRuntimeModule.forRoot(initialConfig)`:

```ts
// apps/cli/src/runtime/cli-runtime.module.ts
import { declareModule } from '@deployer/nest-effect'

import { DeploymentMode } from './deployment-mode'

export class CliRuntimeModule {
    static forRoot(config: DeployerConfig) {
        return declareModule(
            {
                module: CliRuntimeModule,
                global: true,
                providers: [
                    {
                        provide: DeploymentMode,
                        useValue: new DeploymentMode.live(config),
                    },
                ],
                exports: [DeploymentMode],
            },
            {
                provides: [DeploymentMode],
                exports: [DeploymentMode],
                global: true,
            }
        )
    }
}
```

`declareModule` carries the tag in the import type (`create-module-context.ts:335-375`). `CliModule`'s `assertRequirementsMet` subtracts this global from every use-case service's requirements.

`DeployerConfig` is report 12's resolved config; it includes the per-environment `profiles` map used by `apply`. The implementation is value-shaped:

```ts
environment = config.env
imageSource = config.imageSource
origin = config.origin
endpoints = config.endpoints
timeouts = config.timeouts

apply(options) {
    // Re-resolve the mode profile's defaults before overlaying flags.
    const profile = config.profiles[options.env ?? this.environment]
    if (options.env !== undefined) { this.environment = options.env; this.origin = 'flag' }
    if (options.imageSource !== undefined) { this.imageSource = options.imageSource; this.origin = 'flag' }
    this.endpoints = {
        ...profile.endpoints,
        ...(options.api === undefined ? {} : { bffUrl: options.api }),
        ...(options.orchestrator === undefined ? {} : { orchestratorUrl: options.orchestrator }),
        ...(options.setupUrl === undefined ? {} : { setupUiUrl: options.setupUrl }),
        ...(options.relay === undefined ? {} : { relayUrl: options.relay }),
        ...(options.registry === undefined ? {} : { registryUrl: options.registry }),
    }
    this.timeouts = profile.timeouts
}

report() {
    return {
        environment: this.environment,
        imageSource: this.imageSource,
        origin: this.origin,
        endpoints: this.endpoints,
        releaseVersion: config.releaseVersion,
        localStack: config.localStack,
    }
}
```

### 4.4 One resolver, one lifecycle seam, no command fork

- **Artifacts:** `ArtifactResolver` (report 12) yields `DeploymentMode` and returns an `ArtifactPlan` with the image map, `build`/`pull` flags, Compose file/project/profiles, and problems. The registry branch fails closed; the local-build branch invokes the production Dockerfiles with `:local` tags. Commands never choose "build vs pull".
- **Runtime:** `PlatformLifecycle` (report 03) yields `DeploymentMode` and delegates to `ComposeRuntime` for `local`/`compose-*` or the orchestrator/swarm path for `production`. The command calls `start()`/`stop()` once; the seam is inside the service.
- **Session transport:** `SessionTransport` yields `DeploymentMode`; it returns the relay tunnel when `endpoints.relayUrl` is present and the direct local session API otherwise. This is a service selection, not a command branch. Reports 08/09 own the transports.

The rule: **a command may yield a mode-aware service; it may not contain `if (mode === …)`.** The only branches live in `ArtifactResolver`, `PlatformLifecycle`, and `SessionTransport`, and each branch is a private helper of that service.

### 4.5 Reporting the mode in human and `--json` output

Every `CliOutput` carries the mode report, so every result envelope includes it:

```ts
export type CliEnvelope<T> = {
    readonly schemaVersion: 1
    readonly ok: boolean
    readonly command: string
    readonly cliVersion: string
    readonly protocolVersion: number
    readonly environment: DeploymentModeReport
    readonly data?: T
    readonly error?: {
        readonly code: string
        readonly message: string
        readonly details?: unknown
        readonly correlationId?: string
    }
}
```

Human output starts with one banner, printed only when not `--quiet` and not `--json`:

```text
Deployer 0.2.0 (protocol 1) · local · images: local-build (source: env)
```

`status --json` includes:

```json
{
    "schemaVersion": 1,
    "ok": true,
    "command": "status",
    "cliVersion": "0.2.0",
    "protocolVersion": 1,
    "environment": {
        "environment": "local",
        "imageSource": "local-build",
        "origin": "env",
        "endpoints": {
            "bffUrl": "http://127.0.0.1:3001",
            "orchestratorUrl": "http://127.0.0.1:3100"
        },
        "localStack": "compose-dev"
    },
    "data": {
        "state": "HEALTHY",
        "artifacts": [
            {
                "key": "bff",
                "source": "local-build",
                "reference": "deployer-svc-bff:local"
            }
        ]
    }
}
```

`start`/`upgrade` render an artifact table with `key`, `source`, `reference`, `pinned`, and `present`; `doctor` adds the endpoint source (`flag`/`env`/`profile`/`default`) and a warning for `production` + `local-build`. The mode is never inferred from a URL in the output; it is the resolved `DeploymentModeReport`.

### 4.6 Compose remains the local runtime, unchanged

- `ComposeRuntime` is a `Context.Service` with `static live`; it yields `ArtifactResolver` and `CommandRunner` and invokes `docker compose` with the `ArtifactPlan.compose` values: `file`, `project`, `profiles`, `build`, `pull`, `env` (report 12 §3.4). It **does not write, rewrite, or generate** the Compose files. The files remain the source of truth, and the setup container remains a valid Compose service.
- `DEPLOYER_LOCAL_STACK=compose-prod` uses the production Compose topology with locally built production images; `compose-dev` uses the dev stack; `native` runs the turbo dev stack and points the CLI at loopback. The command surface is identical.
- In local mode the hosted relay is optional: `SessionTransport` uses the direct local session API (report 09) when `relayUrl` is absent. No command code changes; the transport service is the seam.
- The CLI must not add a mandatory Compose service, must not require a new volume, and must not require the hosted relay. Report 15's `compose-config`/`compose-contract`/`compose-start-order` tests are the proof; report 12 owns the env/stack matrix.

### 4.7 What the CLI must not do in either mode

- Read `DEPLOYER_MODE`/`ORCHESTRATOR_MODE` as the delivery environment. They already mean `swarm|compose` in the orchestrator (`12-local-dev-env.md` C1); aliasing them would found a swarm in local mode.
- Silently fall back from `production`/`registry` to local artifacts. A missing registry or manifest is a clear failure (exit 5) naming the missing variable.
- Fork the command tree, the protocol, or the setup state machine by mode. Only the resolver/transport composition changes.
- Rewrite the Compose files at runtime or make the setup container optional in local mode.

---

## 5. Contracts and schemas

### 5.1 No new oRPC contracts for the command surface

Local commands (`status`, `start`, `stop`, `doctor`, `version`) are not wire procedures. They read local state and the engine through Effect services. Client commands reuse the existing BFF contract; setup commands reuse the session/configurator contract; the tunnel reuses the relay contract.

| Surface         | Contract                                                | Transport                                         | Owner      |
| --------------- | ------------------------------------------------------- | ------------------------------------------------- | ---------- |
| Client commands | `bffContract` (`packages/contracts/bff/index.ts:72-95`) | `OpenAPILink` over HTTP; event iterators over SSE | 04         |
| Setup session   | session/configurator contract                           | HTTP unary + event iterator/SSE                   | 06, 09     |
| Relay/tunnel    | relay contract                                          | oRPC WebSocket RPC (`RPCHandler`/`RPCLink`)       | 06, 07, 08 |
| Local commands  | none                                                    | local Effect services                             | 03         |

The CLI adds **zero** endpoints. If a command needs a capability the BFF does not expose, the procedure is added to the owning contract and both the web app and the CLI get it (`docs/architecture/11-cli-as-a-client.md:93-95`).

### 5.2 CLI-internal schemas

These are not wire contracts; they live under `apps/cli/src` and are validated with `zod/v4`.

```ts
// apps/cli/src/commands/cli-command.ts — shared global fragment
export const globalOptions = z.object({
    json: z.boolean().default(false),
    quiet: z.boolean().default(false),
    verbose: z.boolean().default(false),
    env: z.enum(['production', 'local']).optional(),
    imageSource: z.enum(['registry', 'local-build']).optional(),
    api: z.string().url().optional(),
    orchestrator: z.string().url().optional(),
    setupUrl: z.string().url().optional(),
    relay: z.string().url().optional(),
    registry: z.string().min(1).optional(),
    correlationId: z.string().min(1).max(128).optional(),
})

// One schema per command input:
z.object({
    args: z.object({/* command arguments */}),
    options: globalOptions.extend({/* command options */}),
})
```

Rules:

- One `globalOptions` fragment, extended per command. Do not duplicate the global flags in every command's Zod schema.
- `@Option` methods remain the Commander declaration and the primitive coercion; the Zod schema is the semantic validator of the complete object.
- Coercion and defaults live in the schema, not in the command body: `z.coerce.number().int().positive()` for counts, `z.enum` for choices, `.default()` for documented defaults.
- The schema parses the **Commander result**, not the raw `argv`. Commander/nest-commander remain the tokenizer; Zod is the semantic validator.
- A usage error fails with `CommandUsageError` (a `CliError` with `exitCode: 2`), rendered by `CliOutput.failure` in both human and JSON modes.

### 5.3 Error taxonomy

```ts
// apps/cli/src/runtime/errors.ts
import { Data } from 'effect'

import type { ExitCode } from './exit-codes'

export class CliError extends Data.TaggedError('CliError')<{
    readonly code: string
    readonly exitCode: ExitCode
    readonly reason: string
    readonly hint?: string
    readonly details?: unknown
    readonly cause?: unknown
}> {
    override get message(): string {
        return this.reason
    }
}

export class CommandUsageError extends CliError {
    constructor(
        readonly issues: readonly {
            path: (string | number)[]
            message: string
        }[]
    ) {
        super({
            code: 'USAGE',
            exitCode: 2,
            reason: 'invalid command input',
            details: { issues },
        })
    }
}
```

Domain errors remain the platform's `domainError` classes. The boundary maps them to `ORPCError`; the exit table maps the code. The CLI does not define a parallel domain-error catalog.

| Source                   | Error type             | Mapped by                                       | Exit                    |
| ------------------------ | ---------------------- | ----------------------------------------------- | ----------------------- |
| Commander/nest-commander | `CommanderError`       | `commanderErrorHandler` + `serviceErrorHandler` | 0 help/version, 2 other |
| `@Option` parser         | `InvalidArgumentError` | Commander → `commanderErrorHandler`             | 2                       |
| Zod input                | `CommandUsageError`    | `EffectCommandRunner.run` → `outcomeOf`         | 2                       |
| Local domain             | `DomainError`          | `handle`/`catchDomainErrors` → `ORPCError`      | §3.9 table              |
| Client/server            | `ORPCError`            | `handle` passes it through                      | §3.9 table              |
| CLI-specific             | `CliError`             | `exitCodeFor`                                   | `error.exitCode`        |
| Defect                   | `Cause.die`            | `handle` hides it; `outcomeOf`                  | 1                       |
| Interrupt                | `Cause.interrupt`      | `Effect.exit` + `signals`                       | 130/143                 |

### 5.4 `--json` envelope

The envelope schema is CLI-internal but stable enough to document and test:

```ts
export const cliEnvelopeSchema = z.object({
    schemaVersion: z.literal(1),
    ok: z.boolean(),
    command: z.string(),
    cliVersion: z.string(),
    protocolVersion: z.number().int(),
    environment: z.object({
        environment: z.enum(['production', 'local']),
        imageSource: z.enum(['registry', 'local-build']),
        origin: z.enum(['flag', 'env', 'profile', 'default']),
        endpoints: z.object({
            bffUrl: z.string(),
            orchestratorUrl: z.string(),
            setupUiUrl: z.string(),
            relayUrl: z.string().optional(),
            registryUrl: z.string().optional(),
        }),
        releaseVersion: z.string().optional(),
        localStack: z
            .enum(['compose-prod', 'compose-dev', 'native'])
            .optional(),
    }),
    data: z.unknown().optional(),
    error: z
        .object({
            code: z.string(),
            message: z.string(),
            details: z.unknown().optional(),
            correlationId: z.string().optional(),
        })
        .optional(),
})
```

`ok` is `exitCode === 0`. A failing `--json` command still writes one envelope with `ok: false` and the error; it never writes a human line to stdout. `data` is the command's domain result, not a pre-rendered string.

### 5.5 `implementation.log` and protocol version

No schema change is needed. `implementationLogSchema` already has `type`, `eventId`, `sequence`, `operationId`, `revision`, `level`, `message` (`packages/configurator-protocol/src/events.ts:55-62`). The CLI produces the payload; the session publisher assigns `eventId`/`sequence` and frames it over the oRPC event iterator. `PROTOCOL_VERSION` (`packages/configurator-protocol/src/version.ts:1`) is reported in `deployer version` and in the `--json` envelope; the CLI does not invent a second version.

---

## 6. Module/file layout

```text
apps/cli/
  package.json                    # add nest-commander; bin -> dist/main.js in release
  tsconfig.json                   # experimentalDecorators: true; decorators are required
  vitest.config.mts
  src/
    main.ts                       # CommandFactory.run(CliModule, {...}); errorHandler; process.exit
    cli.module.ts                 # cliModule(config): root module, imports command/service modules
    version.ts
    runtime/
      effect-command.ts           # re-exports nest-commander; EffectCommandRunner; EffectCommandModule
      cli-output.ts               # CliOutput tag, makeCliOutput, CommandResult, channels
      cli-signals.ts              # plain CliSignals helper (no Nest provider)
      cli-logger.ts               # Effect Logger layer -> stderr
      deployment-mode.ts          # DeploymentMode tag + mutable process-scoped config
      cli-runtime.module.ts       # global DeploymentMode only
      commander-errors.ts         # errorHandler, serviceErrorHandler, invalidOption
      config.ts                   # initialDeployerConfig(env), readProfile, .env bootstrap
      exit-codes.ts               # ORPCError/Cause -> ExitCode
      errors.ts                   # CliError, CommandUsageError
      outcome.ts                  # Exit -> CliOutput + exit code
      implementation-log.ts       # curated implementation.log sink
      request.ts                  # cliRequest(command) -> RequestContextInput
    commands/
      cli-command.ts              # abstract CliCommand extends EffectCommandRunner; global @Option
      local/
        local-commands.module.ts  # LocalCommandsModule: command classes only
        status.command.ts         # @Command @Injectable, no constructor
        status.input.ts           # Zod schema + StatusOptions/StatusInput
        status.service.ts         # Context.Service + static live
        status.render.ts
        start.command.ts
        start.service.ts
        stop.command.ts
        stop.service.ts
        doctor.command.ts
        doctor.service.ts
        version.command.ts
      client/
        client-commands.module.ts # ClientCommandsModule: command classes only
        projects/
          projects.command.ts     # @Command parent, subCommands
          projects-list.command.ts# @SubCommand leaf
          projects-list.input.ts
          projects-list.render.ts
          projects-list.service.ts
          projects-show.command.ts
          projects-show.service.ts
        deployments/
          deployments.command.ts
          deployments-list.command.ts
          deployments-trigger.command.ts
          deployments-logs.command.ts
        login.command.ts
        logout.command.ts
        health.command.ts
        logs.command.ts
        events.command.ts
      setup/
        setup-commands.module.ts  # SetupCommandsModule: command classes only
        start.command.ts
        configure.command.ts
        join.command.ts
        upgrade.command.ts
    local/
      local-state.module.ts       # lazy SQLite/Docker state
      local-services.module.ts    # LocalServicesModule: Effect use cases
      compose-runtime.ts
      platform-lifecycle.ts
      artifacts.ts
    client/
      bff-client.module.ts
      bff-client.ts
      bff-procedures.ts
      credentials-store.ts
      device-flow.ts
      tunnel-client.ts
      client-services.module.ts   # ClientServicesModule: Effect use cases
    setup/
      session-api.ts
      setup-services.module.ts    # SetupServicesModule: Effect use cases
      implementation-scope.ts
    __tests__/
      adapter.spec.ts
      command.spec.ts
      options.spec.ts
      discovery.spec.ts
      exit-codes.spec.ts
      cli-module.spec.ts
      status.service.spec.ts
      bff-client.spec.ts
      implementation-log.spec.ts
      credentials.spec.ts
      device-flow.spec.ts
      mesh.spec.ts
```

Deleted or replaced by this design:

- `apps/cli/src/main.ts` hand-wired `new Command()` — replaced by `CommandFactory.run`.
- `apps/cli/src/api.ts` — replaced by `client/bff-client.ts`; no raw `fetch` for contracted calls.
- `apps/cli/src/commands.ts` — replaced by command classes + `Context.Service` use cases.
- There is **no** `program.ts`, `commands/descriptor.ts`, `commands/manifest.ts`, or `COMMAND_BINDINGS`. The `@Command`/`@SubCommand` decorators and the module `providers` are the registry.
- There is **no** `cli-output.factory.ts` and **no** `CliOutputFactory` Nest provider. `makeCliOutput` is a pure function called by `EffectCommandRunner`.
- There is **no** `CliSignals` Nest provider. It is a plain helper created by `EffectCommandRunner`.
- `docs/architecture/11-cli-as-a-client.md:196` path `apps/api/cli` — corrected to `apps/cli` in the same change.

No changes are required in `packages/nest/effect`, `packages/effect/orpc`, `packages/service-client`, or `packages/transport/orpc` for this design. `EffectHost.run(Effect.exit(...))` uses the existing API; `ServiceClientRegistry`/`BaseClient` already expose `effect`; `handle`/`provideRequest` already exist.

Outside `apps/cli`, this report touches only integration points owned by other reports:

| Path                                  | Change                                                                            | Owner         |
| ------------------------------------- | --------------------------------------------------------------------------------- | ------------- |
| `packages/config/env/src/deployer.ts` | New `deployerEnvSchema` / `resolveDeployerConfig`                                 | 12            |
| `packages/contracts/bff/**`           | None; the CLI reuses `bffContract`                                                | 04            |
| `packages/configurator-protocol/**`   | None for `implementation.log`; the session contract is report 06's                | 06            |
| `packages/nest/effect/**`             | None; `EffectHost`, `createModuleContext`, `assertRequirementsMet` are used as-is | 02 (consumer) |
| `packages/effect/orpc/**`             | None; `handle`/`provideRequest` are used as-is                                    | 02 (consumer) |
| `packages/service-client/**`          | None; `ServiceClientRegistry`/`BaseClient` are used as-is                         | 02 (consumer) |
| `apps/api/tier/orchestrator/**`       | None; the CLI reaches it through the session API / contracts                      | 09            |
| `apps/setup/**`                       | None; the setup container remains a valid Compose service in local mode           | 05, 12, 14    |

---

## 7. Configuration/env

Report 12 owns the full schema and precedence. This report consumes one resolved object; command code does not read env, and global flags are declared once on `CliCommand`.

| Variable / flag                                | Default                                           | Local-dev value                             | Production value          | Owner |
| ---------------------------------------------- | ------------------------------------------------- | ------------------------------------------- | ------------------------- | ----- |
| `DEPLOYER_ENV` / `--env`                       | `production`                                      | `local`                                     | `production`              | 12    |
| `DEPLOYER_IMAGE_SOURCE` / `--image-source`     | `registry` in production, `local-build` in local  | `local-build`                               | `registry`                | 12    |
| `DEPLOYER_LOCAL_STACK`                         | `compose-dev` in local dev; ignored in production | `compose-prod` \| `compose-dev` \| `native` | —                         | 12    |
| `DEPLOYER_API_URL` / `--api`                   | derived from mode/profile                         | `http://127.0.0.1:3001`                     | platform BFF URL          | 04/12 |
| `DEPLOYER_ORCHESTRATOR_URL` / `--orchestrator` | `http://127.0.0.1:3100` in local                  | same                                        | platform orchestrator URL | 12    |
| `DEPLOYER_SETUP_UI_URL` / `--setup-url`        | mode-derived                                      | local Compose setup URL                     | hosted setup URL          | 12    |
| `DEPLOYER_RELAY_URL` / `--relay`               | mode-derived; optional in local                   | optional                                    | hosted relay URL          | 12    |
| `DEPLOYER_REGISTRY_URL` / `--registry`         | unset                                             | optional                                    | required for `registry`   | 12    |
| `DEPLOYER_TOKEN`                               | unset                                             | optional                                    | optional                  | 04    |
| `NO_COLOR`                                     | unset                                             | set to disable ANSI                         | set in CI                 | 02    |
| `CI`                                           | unset                                             | set in CI                                   | set in CI                 | 02    |

Precedence, exactly as report 12:

```text
--flag  >  process env  >  saved profile  >  derived default
```

- The saved profile is `~/.config/deployer/config.json` (0600, non-secret); the credential file is separate (`credentials.json`, 0600). The existing `Credentials.apiUrl` is the last source for `DEPLOYER_API_URL`, after flag/env/profile; it never overrides an explicit value (`12-local-dev-env.md` §3.3).
- `.env` is not a fifth source. It is loaded only when `DEPLOYER_ENV=local` is already resolved or `--env-file` is explicit; values sit below process env. Production does not read `.env`. Because nest-commander boots before Commander parses, the `.env` load happens in the bootstrap helper (`main.ts`/`config.ts`), not in a command.
- `DEPLOYER_MODE`/`ORCHESTRATOR_MODE` are **not** read by the CLI as the delivery environment. They remain the orchestrator's `swarm|compose` switch.
- `--json` + `--quiet` is a usage error. `--verbose` is independent; it only changes stderr diagnostics.
- Global flags are declared **once** in `CliCommand`, not repeated in every command. `EffectCommandRunner.run` applies them to `DeploymentMode` before `execute`.

The only CLI-local config this report adds is `DEPLOYER_CORRELATION_ID` (optional; same as `--correlation-id`) and the output flags. They are parsed by the global `@Option` methods and never written to the profile.

---

## 8. End-to-end flows

### 8.1 `deployer --help` / `deployer status --help`

1. `main.ts` imports `reflect-metadata`, `CommandFactory` from the adapter, and `CliModule`.
2. `CommandFactory.run` creates the Nest application context. `EffectCommandRuntimeBootstrap.onModuleInit` sets the `EffectHost` on `EffectCommandRunner`. `CommandRunnerService.onModuleInit` discovers every `@Command` and `@SubCommand` provider and builds the Commander tree from the decorators.
3. Commander sees `--help`; it writes help to stdout and throws a `CommanderError` with `code: 'commander.helpDisplayed'`.
4. `commanderErrorHandler` sets `process.exitCode = 0` and throws; `serviceErrorHandler` ignores the display error.
5. `CommandFactory.run` closes the context; `main.ts` exits 0.
6. This path **does** boot Nest. The graph must stay small; a startup budget test guards it.

### 8.2 A local command (`deployer status --json`)

1. `CommandFactory.run` boots `CliModule`, runs `EffectCommandRuntimeBootstrap`, discovers `StatusCommand`, and parses `status --json`.
2. `EffectCommandRunner.run` reads `EffectHost` from the adapter, yields `DeploymentMode`, applies `--json`/`--env`/`--image-source`/endpoint flags, and creates `CliOutput`.
3. `StatusCommand.execute` checks `statusInput.safeParse`; a failure fails with `CommandUsageError` and never reaches the domain services.
4. `execute` yields `StatusCommandService` (a `Context.Service`) and `CliOutput`; the service yields `NodeConfigRepository` and `DockerEngine`; `deriveStatus` computes the report.
5. The base boundary (`provideRequest` + `handle` + signal race + `Effect.exit`) maps the result; `CliOutput.result` writes one JSON envelope to stdout.
6. `outcomeOf` sees `Exit.Success` and returns 0; `EffectCommandRunner.run` sets `process.exitCode = 0`.
7. `CommandFactory.run` closes the context; `main.ts` exits 0.

### 8.3 A client command (`deployer projects list --json`)

1. `CommandFactory.run` discovers `ProjectsCommand` (parent) and `ProjectsListCommand` (`@SubCommand`); Commander routes to `projects list`.
2. `EffectCommandRunner.run` creates `CliOutput` and applies global flags to `DeploymentMode`.
3. `ProjectsListCommand.execute` validates input, yields `ProjectsListService` and `CliOutput`; the service yields `BffClient`.
4. `bff.client()` yields `DeploymentMode` and `CredentialsStore`, builds or reuses a `ServiceClientRegistry` for the BFF origin, and returns `BffProcedures.effect` (`createEffectClient`).
5. The typed oRPC call runs. On success, `CliOutput.result` writes the envelope. On `ORPCError('UNAUTHORIZED')`, `handle` passes it through; `outcomeOf` maps it to exit 6; the envelope has `ok: false`.
6. `CommandFactory.run` closes the context; `main.ts` exits 6. The command body had no `fetch` and no domain `await`.

### 8.4 First run / setup with `implementation.log`

1. `deployer start` (local scope) boots `CliModule` and runs `StartCommand`.
2. `StartCommand.execute` yields `StartCommandService` and `CliOutput`; the service yields `PlatformLifecycle` and `SessionTransport`.
3. In local mode the session transport uses the direct local session API; in production it dials the relay with `RPCLink` and `createEffectClient`.
4. The session applies a configuration; the implementation runner yields `ImplementationScope` (`operationId`, `revision`) and `ImplementationLogSink`.
5. Each curated line is redacted/truncated and published as `implementation.log` over the session's oRPC event iterator. The browser receives it through the same contract as progress events.
6. The CLI's stdout carries only the final human result (or one JSON envelope). Progress and logs go to stderr; the UI gets its own event stream.
7. On success, `EffectCommandRunner.run` sets exit 0; on a failed step, `implementation.failed` is published and the command sets the mapped exit code (3/4/5/6).

### 8.5 Ctrl-C during a command

1. `EffectCommandRunner.run` created a `CliSignals` for this invocation; it installs `SIGINT`/`SIGTERM` listeners.
2. The user presses Ctrl-C. The signal completes a `Deferred`; `signals.interrupt` wins `Effect.raceFirst`.
3. The command fiber is interrupted. `Effect.acquireRelease` finalizers run: an in-flight `createEffectClient` call is aborted, a tunnel closes, a session is closed, a spinner is stopped.
4. `handle` re-fails the interrupt; `Effect.exit` captures `Cause.hasInterruptsOnly`; `outcomeOf` returns 130 (or 143 for SIGTERM).
5. `EffectCommandRunner.run` sets `process.exitCode`; `CommandFactory.run` closes the context; `main.ts` exits 130. A second SIGINT during the grace window force-exits 130 after stderr is flushed.

### 8.6 Local development (`DEPLOYER_ENV=local`, Compose unchanged)

1. The developer runs the existing Compose stack (`docker-compose.dev.yml` / `docker-compose.services.dev.yml`) as today; the CLI does not rewrite it or add a service.
2. `DEPLOYER_ENV=local` and `DEPLOYER_IMAGE_SOURCE=local-build` (or the `--env local --image-source local-build` flags) resolve to local endpoints: BFF `127.0.0.1:3001`, orchestrator `127.0.0.1:3100`, setup UI/relay optional.
3. `deployer status` reports `environment: local`, `imageSource: local-build`, `localStack`, and the endpoint origins. `deployer start` uses `ComposeRuntime`/`PlatformLifecycle` to drive the existing stack; `ArtifactResolver` returns `build: true` with the production Dockerfiles and `:local` tags.
4. A client command (`projects list`) uses the same `BffClient` and the same contract as production; only the origin differs. No command code branches on `DEPLOYER_ENV`.
5. `deployer doctor` warns about `production` + `local-build` (if forced) and reports each endpoint's source.

### 8.7 Relay reconnect

1. `TunnelClient` opens `openWebSocketConnection` with the relay URL and tunnel credential; `createEffectClient` wraps the `RPCLink`.
2. The relay closes the socket. `RPCLink` reconnects with the configured attempts/delay; waiting calls either retry or fail with a typed transport error.
3. The session contract's snapshot/sequence replay restores the UI state; the CLI re-publishes buffered `implementation.log` events after the snapshot. Reports 06/08 own the protocol and replay buffer; the CLI runtime only guarantees that the effect client is interruptible and that the connection is closed on shutdown.

### 8.8 Join, restart, upgrade

| Flow        | Command                               | Runtime path                                                                                                                                                                                                                                | Mode-sensitive seam                                                                                                                  |
| ----------- | ------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------ |
| **Join**    | `deployer join <url>`                 | Local root. `JoinCommand.execute` yields `JoinCommandService`; the service yields `SessionTransport` and `PlatformLifecycle`; the configurator runs the same session implementation as first-run; the orchestrator performs the swarm join. | `SessionTransport` selects relay vs direct session; `ArtifactResolver` supplies the node-agent/setup images.                         |
| **Restart** | `deployer start` on a configured node | Local root. `StartCommand.execute` yields `StartCommandService`; the service yields `PlatformLifecycle.start()`; no configurator session is created; the services are converged in dependency order.                                        | `PlatformLifecycle` selects Compose or the orchestrator/swarm path; `status` output reports the mode and artifact source.            |
| **Upgrade** | `deployer upgrade`                    | Local root. `UpgradeCommand.execute` yields `UpgradeCommandService`; the service yields `ArtifactResolver` and `PlatformLifecycle.upgrade(plan)`; the plan pins the target release and records the previous one.                            | `ArtifactResolver` must resolve `registry` or `local-build` **before** any Docker call; a missing manifest fails closed with exit 5. |

Each command is the same `EffectCommandRunner`/`Context.Service` shape and the same `EffectHost.run` boundary as the flows above. The lifecycle details, ordering, and rollback rules are report 03/11's; this report only fixes where the mode enters the Effect graph and where the exit code comes from.

---

## 9. Failure modes

| Failure                           | Symptom                                            | Handling                                                                                                                                                                   | Exit                                                        |
| --------------------------------- | -------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------- |
| Nest provider missing             | `CommandFactory.run` rejects naming a token        | `abortOnError: false` lets the catch in `main.ts` report it; this is a wiring defect.                                                                                      | 1                                                           |
| Requirement gate hole             | TypeScript error at `assertRequirementsMet(root)`  | Compile-time failure; cannot ship.                                                                                                                                         | —                                                           |
| Runtime bridge missing            | `EffectCommandRunner.run` finds no host            | The command sets exit 1 and prints "EffectCommandModule is not loaded"; a test asserts the adapter is imported.                                                            | 1                                                           |
| Nest boot hangs in `onModuleInit` | No output, process waits                           | Keep the command graph light and lazy; a startup budget test fails before this ships. A boot timeout in the test harness is the backstop.                                  | 1                                                           |
| Invalid `@Option` value           | `InvalidArgumentError`                             | Commander `errorHandler` maps to 2; no command runs.                                                                                                                       | 2                                                           |
| Invalid Zod input                 | `CommandUsageError`                                | `execute` fails; `handle` passes it; `outcomeOf` renders the issues.                                                                                                       | 2                                                           |
| Unknown command/option            | Commander error                                    | `commanderErrorHandler` sets 2; `serviceErrorHandler` prints; no command runs.                                                                                             | 2                                                           |
| Domain error                      | `ORPCError` from `handle`                          | `exitCodeFor` table; message is `publicMessage()`; cause stays in logs.                                                                                                    | 1/2/4/5/6                                                   |
| Client 401/expired                | `ORPCError('UNAUTHORIZED')`                        | Print "run `deployer login`"; no retry loop.                                                                                                                               | 6                                                           |
| Client 403                        | `ORPCError('FORBIDDEN')`                           | Print the public message; do not prompt for login.                                                                                                                         | 1                                                           |
| Docker missing                    | `DockerUnavailable`                                | `doctor`/`status` can report it as a fact; `start` fails with an actionable message.                                                                                       | 5                                                           |
| Registry/manifest missing         | `ArtifactResolver` problem                         | Fail closed; name `DEPLOYER_REGISTRY_URL`/`DEPLOYER_RELEASE_MANIFEST_URL`; never fall back to local artifacts.                                                             | 5                                                           |
| Defect                            | `Cause.die`                                        | `handle` logs the cause and returns `INTERNAL_SERVER_ERROR` with a correlation id; human output prints the id, `--verbose` prints the pretty cause.                        | 1                                                           |
| Ctrl-C                            | Interrupt cause                                    | Finalizers run; 130 (SIGINT) / 143 (SIGTERM); second signal force-exits after grace.                                                                                       | 130/143                                                     |
| `EPIPE` on stdout/stderr          | `                                                  | head` closes the pipe                                                                                                                                                      | Treat as success; stop writing; do not print a stack trace. | 0   |
| `--json` + `--quiet`              | Contradictory output modes                         | `CommandUsageError` before the domain effect.                                                                                                                              | 2                                                           |
| TTY absent                        | No colors/spinner                                  | `isTty === false` disables spinner/ANSI; prompts require a TTY or `--yes`; the device-flow URL is still printed.                                                           | 0/2                                                         |
| Commander singleton leak          | Second command in one process sees stale state     | `CommandFactory.run` creates a fresh Command per app; commands are one per process; tests restore `process.argv` and exit code.                                            | —                                                           |
| `process.exit` truncates stdout   | Output lost on shutdown                            | Commands never call `process.exit`; the top-level exit happens after `CommandFactory.run` closes the context, and `CliOutput` writes synchronously.                        | —                                                           |
| Effect loaded twice               | `Context` key identity/runtime mismatch            | One `effect` version from the workspace catalog; do not bundle a second copy; `@deployer/*` packages peer the same catalog.                                                | —                                                           |
| Relay loss during setup           | Tunnel drops; UI stops receiving events            | `RPCLink` reconnects; the session contract replays snapshot + events after the last sequence; `implementation.log` is buffered with the session. Report 08 owns reconnect. | 4/1                                                         |
| CLI process loss                  | Browser waits; orchestrator state remains          | The relay marks the session disconnected; the orchestrator keeps the setup state and the CLI can resume by `operationId`. Report 07/09 own session persistence.            | 4                                                           |
| Browser refresh                   | UI loses in-memory state                           | The session snapshot is re-fetched; events after `snapshot.sequence` are applied. The CLI does not re-run the implementation. Report 06 owns replay.                       | 0                                                           |
| Ingress swap timeout              | A request in flight is neither answered nor closed | `makeServiceFetch`/`withServiceDeadline` bound every call; a timed-out call is not replayed (it may have been applied). Report 09 owns the swap.                           | 4                                                           |
| Duplicate apply                   | Two `implementation.start` for one revision        | The session/operation id is the idempotency key; the second apply is refused or returns the existing operation. Report 10 owns the state machine.                          | 1                                                           |
| Version mismatch                  | UI/protocol/CLI cannot agree                       | `negotiate(PROTOCOL_VERSION)` and the release manifest fail closed before applying; `deployer version` and `--json` report all three versions. Report 11 owns the matrix.  | 5                                                           |

---

## 10. Risks and mitigations

| Risk                                       | Why it matters                                                                                                                                                                                                                                                                               | Mitigation                                                                                                                                                                                                                                                                                                                                                                                        |
| ------------------------------------------ | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **Nest startup cost, now on `--help`**     | nest-commander builds the whole command tree from Nest providers at `onModuleInit`; there is no metadata-only fast path.                                                                                                                                                                     | Keep command modules to command classes only; service modules provide lazy clients/databases. `BffClient.client()` builds on first use; `LocalState` opens on first use. No connection work in constructors or `onModuleInit`. Add a `--help` startup budget test and treat a regression as a defect. If the graph grows, split modules and use lazy providers, not a second descriptor registry. |
| **Static runtime bridge**                  | `EffectCommandRunner` holds the `EffectHost` in a static field, set by `EffectCommandRuntimeBootstrap`.                                                                                                                                                                                      | One command per process; `onModuleDestroy` clears it; tests set/clear it explicitly. If a future nest-commander lifecycle makes the handoff unreliable, property-inject `EffectHost` on the base class only; never constructor-inject a domain service.                                                                                                                                           |
| **`@Injectable` vs `noInjectableService`** | The repo bans `@Injectable` for Effect services; nest-commander requires it on command classes for discovery.                                                                                                                                                                                | Command classes are Nest discovery adapters, not domain services; they have no constructors. Add a narrow lint override/ledger for `apps/cli/src/commands/**/*.command.ts`; keep every use case as `Context.Service` + `static live`. Operator approval is an open question.                                                                                                                      |
| **Bun decorators / tsconfig resolution**   | Nest-commander relies on `@Command`/`@Option` class/method decorators; Bun reads `tsconfig.json` from `$cwd`, not the entry file. The dependency-builder AGENTS records the failure: from the wrong cwd, nest-commander throws `undefined is not an object (evaluating 'descriptor.value')`. | Set `experimentalDecorators: true` in `apps/cli/tsconfig.json`. Command classes have no constructor metadata to emit, and the only Nest-injected class (`EffectCommandRuntimeBootstrap`) uses an explicit `@Inject(EffectHost)`. Run the CLI from its own package directory (`bin`/`start` do this); a test boots `CommandFactory.run` from the package cwd.                                      |
| **Commander singleton / help path**        | nest-commander creates one `Command` per application; a module-level command registry would leak state.                                                                                                                                                                                      | Do not export a `program` or a `Command`; let `CommandFactory` own the tree. Tests call `CommandFactory.run` with a fresh test module and restore `process.argv`/`process.exitCode`.                                                                                                                                                                                                              |
| **`process.exit`**                         | It can truncate stdout/stderr and skip Effect finalizers.                                                                                                                                                                                                                                    | Commands never call it; `EffectCommandRunner.run` sets `process.exitCode`. The top-level `process.exit(process.exitCode ?? 0)` runs after `CommandFactory.run` has closed the context and the command's Effect has finished. The signal watchdog is the only other exit.                                                                                                                          |
| **TTY detection**                          | Spinners, colors, and prompts behave differently when piped.                                                                                                                                                                                                                                 | `process.stderr.isTTY`/`process.stdout.isTTY` are read once into `CliOutput`; `--json`, `--quiet`, `CI`, and `NO_COLOR` disable decorations. Prompts require a TTY or `--yes`.                                                                                                                                                                                                                    |
| **Bun shebang/packaging**                  | The package currently ships `src/main.ts` with a Bun shebang; a Nest CLI needs decorators and `reflect-metadata`, and bundling can drop `design:paramtypes`.                                                                                                                                 | Keep the dev `bin` on `src/main.ts`; release builds `dist/main.js` with a Bun shebang and `--packages=external` (do not bundle `@nestjs/*`, `nest-commander`, or `effect`). Test the packed binary in CI on macOS/Linux.                                                                                                                                                                          |
| **One Effect instance**                    | Two copies of `effect` break `Context.Service` identity and the runtime's fiber refs.                                                                                                                                                                                                        | Keep `effect` on the workspace catalog; never bundle it into the CLI while packages load it externally. The DI smoke test catches a provider that resolves from a different copy as an unresolved token.                                                                                                                                                                                          |
| **Eager service modules**                  | nest-commander instantiates every provider at boot; a service with a heavy constructor or `onModuleInit` makes `--help` slow and may connect to a database for no reason.                                                                                                                    | Service modules provide `Context.Service` values; their constructors take no I/O. `LocalState`/`BffClient` are lazy. Add a startup budget test and a lint rule against `process`/network calls in constructors.                                                                                                                                                                                   |
| **Mode mutation**                          | `DeploymentMode.apply` mutates a process-scoped service after boot. A command that reads mode before `EffectCommandRunner.run` applies options sees the env/profile value.                                                                                                                   | `EffectCommandRunner.run` always applies options before calling `execute`. A test runs `status --env local` and asserts the envelope reports local.                                                                                                                                                                                                                                               |

---

## 11. Security

- **Credentials.** The existing `credentials.ts` writes `~/.config/deployer/credentials.json` with `0600` in a `0700` directory (`apps/cli/src/credentials.ts:53-63`). The BFF client reads headers per request from `CredentialsStore`; the token is never placed in a URL, a command line, or a log. `deployer login` remains the only writer.
- **`--json` redaction.** The envelope excludes tokens/cookies and raw request headers. `error.details` is passed through a redactor; `--verbose` causes are redacted for `authorization`, `cookie`, `set-cookie`, `token`, `password`, `secret`, `key`, and DSN passwords.
- **`implementation.log`.** Product events are curated: ANSI stripped, lines truncated (report 15 recommends 2 KiB), known secret fields redacted, and the event bounded. Raw Docker/container output is never forwarded to the UI; it stays in the local log file/`deployer logs` (report 15 §3.2).
- **Threat model.** The local operator is trusted with the node; the browser and relay are not trusted with plaintext secrets. The CLI accepts **no inbound connection**; the local session API binds loopback only and requires the session/claim, and the relay only receives the CLI's outbound tunnel. A compromised relay can drop or delay frames, but it cannot read sealed credentials or reach the orchestrator directly. Report 13 owns the full threat model.
- **Pairing.** The claim/pairing code identifies a session; it is single-use and time-boxed, and it is not a platform credential. A browser that presents it is paired to the CLI's session; it does not receive the CLI's credential or the node's tokens. Report 13 owns claim verification and sealing.
- **Relay visibility.** The relay sees session ids, connection metadata, event type/sequence, and opaque payloads; it must not see plaintext secret fields or raw credentials. The CLI tunnel authenticates with a tunnel credential in the `Authorization` upgrade header (`websocket-link.ts:11-16`), over TLS in production. Sealed secrets are report 13's design; the CLI runtime never logs or serializes them.
- **Local mode is not "insecure mode".** Local HTTP endpoints are allowed only on loopback; a remote orchestrator/BFF URL requires TLS and an explicit flag (report 12). `production` + `local-build` is refused unless explicitly allowed and is reported by `doctor`.
- **No `process.env` in commands.** A lint rule keeps env reads in `runtime/config.ts` and the credential/config stores, so a command cannot silently change its endpoint or mode.
- **Correlation ids are not secrets.** They are safe to show and log; they must not encode `session_id` or credentials (report 15 §3.2.2).

---

## 12. Migration and rollout

| Phase                                      | Change                                                                                                                                                                                                                                                                                                                                                                                                                             | Deletes                                                                                                                                      | Acceptance gate                                                                                                                                                                                                                     |
| ------------------------------------------ | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **P0 — adapter + nest-commander skeleton** | Add `nest-commander` and its Nest/reflect-metadata peers to `apps/cli`. Add `runtime/effect-command.ts` (`EffectCommandRunner`, `EffectCommandModule`, re-exports), `CliModule`, `CliRuntimeModule`, `CliOutput`, `CliSignals`, `ExitCode` mapping. Replace `main.ts` with `CommandFactory.run`. No command logic yet.                                                                                                             | The hand-wired `new Command()` block.                                                                                                        | `deployer --help` lists a placeholder command and exits 0; `--version` exits 0; `EffectCommandRuntimeBootstrap` sets the host; `CommandFactory.run` closes the context; `bun check` passes.                                         |
| **P1 — local commands**                    | Add `LocalCommandsModule` (commands only) and `LocalServicesModule` (use cases + `LocalStateModule`). Convert `status`, `version`, `doctor` to `@Command` classes whose `execute` yields services. Add adapter/command tests.                                                                                                                                                                                                      | The old `status`/`whoami`/`mesh` async functions as they are converted.                                                                      | `deployer status` works with no platform and no Docker; `doctor` exits 5 when Docker is absent; Ctrl-C exits 130; `--json` parses; `StatusCommand.length === 0` (no constructor).                                                   |
| **P2 — client commands**                   | Add `ClientCommandsModule` (commands only), `ClientServicesModule` (`BffClient`, credentials, use cases), `BffClientModule` (`ServiceClientRegistry` + `BaseClient` + `createEffectClient`), `CredentialsStore`, `DeviceFlow` Effect wrappers. Convert `login`, `whoami`, `projects`, `deployments`, `logs`, `events`, `services`, `nodes`, `users`, `health`. Add `@Command` parent + `@SubCommand` children for resource groups. | `apps/cli/src/api.ts`; `apps/cli/src/commands.ts` async transport functions; the hand-rolled `/terminal/stream` parser.                      | A client command works against a real BFF with `OpenAPILink`; a 401 exits 6; a stream is consumed as an `AsyncIterable`/`Stream`; no `fetch(` in command code.                                                                      |
| **P3 — setup/tunnel**                      | Add `SetupCommandsModule` (commands only), `SetupServicesModule`, `SessionTransport`, `SessionApi` (node:http + oRPC `RPCHandler`), `TunnelClient` (`RPCLink` + `createEffectClient`), `ImplementationLogSink`, `ImplementationScope`. Convert `start`, `configure`, `join`, `upgrade`.                                                                                                                                            | The old setup `fetch`/SSE paths in the CLI.                                                                                                  | Local first-run works with the direct session API; relay mode works with the hosted relay; `implementation.log` reaches the UI; stdout stays clean under `--json`.                                                                  |
| **P4 — dual mode**                         | Add `DeploymentMode.apply`, `ArtifactResolver` integration (report 12), `PlatformLifecycle`/`ComposeRuntime` (report 03). `production` fails closed without registry/manifest; `local` drives the existing Compose stack.                                                                                                                                                                                                          | Any hard-coded `localhost:3001`/`DEPLOYER_API_URL` fallback in command code.                                                                 | `status`/`start`/`stop`/`upgrade`/`doctor` report environment + artifact source; `DEPLOYER_ENV=production` with no registry exits 5 and does not use local artifacts; `DEPLOYER_ENV=local` leaves the Compose files byte-identical. |
| **P5 — cleanup**                           | Remove the old `main.ts` wiring, `api.ts`, `commands.ts`; update `docs/architecture/11-cli-as-a-client.md:193-215` to `apps/cli`; add the lint exception for command classes; add the startup budget test.                                                                                                                                                                                                                         | All replaced paths; no `program.ts`, no `COMMAND_BINDINGS`, no descriptor registry, no `CliOutputFactory`, no command constructor injection. | `rg "from './api'                                                                                                                                                                                                                   | from './commands'" apps/cli`is empty;`rg "new Command\\(" apps/cli/src`is empty;`rg "constructor\\(" apps/cli/src/commands`is empty;`rg "console.log" apps/cli/src`is empty;`assertRequirementsMet`compiles; the full`bun check` passes. |

Rollout is local-first: P1/P2 can ship behind the existing `deployer` binary; the hosted relay and registry are P3/P4. The old `apps/setup` remains until report 14's gates; this report does not delete it.

---

## 13. Open questions

| #   | Question                                                                        | Recommendation                                                                                                                                                                                                                                                                                                                        |
| --- | ------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 1   | May command classes be `@Injectable` despite `noInjectableService`?             | Yes, as a narrow discovery-adapter exception. They have no constructors and no domain dependencies; all behavior is Effect DI. Add an ESLint override/ledger for `apps/cli/src/commands/**/*.command.ts`; keep all use cases as `Context.Service` + `static live`. Operator approval required because the rule is currently absolute. |
| 2   | Is the nest-commander `--help` boot cost acceptable?                            | Yes for the CLI's command count, with a strict startup budget. There is no metadata-only fast path without a second registry, which the user rejected. Keep command modules thin and lazy-load clients/databases.                                                                                                                     |
| 3   | Static host on `EffectCommandRunner` or property-injected `EffectHost`?         | Static host set by `EffectCommandRuntimeBootstrap`: zero constructor injection on commands. If lifecycle order proves unreliable, property-inject `EffectHost` on the base class only; never constructor-inject a domain service.                                                                                                     |
| 4   | Should the adapter live in the app or a package?                                | Start at `apps/cli/src/runtime/effect-command.ts`. Extract to `@deployer/nest-commander` only when a second CLI/consumer exists; a package with one consumer is premature.                                                                                                                                                            |
| 5   | Should resource groups use `@SubCommand` or flat names?                         | Use `@Command` parent + `@SubCommand` children (`projects list`, `deployments logs`). It matches the command surface and nest-commander's model. Top-level verbs stay `@Command`.                                                                                                                                                     |
| 6   | Should `errorHandler` throw or call `process.exit`?                             | Throw after setting `process.exitCode`; let `serviceErrorHandler` consume the parse error and the top-level exit run after `CommandFactory.run`. `process.exit` in the handler would bypass the command's finalizers and truncate output.                                                                                             |
| 7   | Should `DeploymentMode` be mutable (`apply`) or pre-parsed from `argv`?         | Mutable process-scoped service applied by `EffectCommandRunner.run(options)`. It avoids a second argv parser and keeps `CommandFactory.run(CliModule, …)` as the only bootstrap. One command per process makes the mutation safe.                                                                                                     |
| 8   | Is `process.exit(process.exitCode ?? 0)` after `CommandFactory.run` acceptable? | Yes, matching `archive/apps/api/tier/bff/src/cli.ts:102-106`. Commands never call it; it is the top-level safeguard against a pool/socket keeping the process alive. Flush output before it.                                                                                                                                          |
| 9   | Do we need `nest-commander-testing`?                                            | Not required. Direct command instantiation with `EffectCommandRunner.setHost(fakeHost)` + `CommandFactory.run` against a small test module covers the same surface in-process. Add the helper package only if its API measurably simplifies the tests.                                                                                |
| 10  | Zod schemas or only `@Option` parsers?                                          | Both. `@Option` is the Commander declaration and primitive coercion; Zod validates the complete object (defaults, cross-field rules, structured issues). Use `InvalidArgumentError` for a single bad flag and Zod for the whole input.                                                                                                |

---

## 14. References

### Documents

- [`00-shared-brief.md`](./00-shared-brief.md) — mission, constraints, report format, dual-mode and stack-reuse requirements.
- [`00-stack-alignment.md`](./00-stack-alignment.md) — binding oRPC/Nest/Effect stack contract.
- [`docs/architecture/02-cli-onboarding.md`](../02-cli-onboarding.md) — `status`/`start` UX and first-run flow.
- [`docs/architecture/11-cli-as-a-client.md`](../11-cli-as-a-client.md) — command surface, client auth, exit codes, layout.
- [`docs/architecture/effect-orpc-conventions.md`](../effect-orpc-conventions.md) — service style, error mapping, testing recipes.
- [`docs/architecture/effect-host.md`](../effect-host.md) — `EffectHost` and the one place non-request Effect work starts.
- [`docs/architecture/service-implementation-rule.md`](../service-implementation-rule.md) — no `make*`, no `Ports` record, no forwarding.
- [`12-local-dev-env.md`](./12-local-dev-env.md) — `DEPLOYER_ENV`/`DEPLOYER_IMAGE_SOURCE`, precedence, artifact resolver, Compose matrix.
- [`15-observability-testing.md`](./15-observability-testing.md) — log record, `implementation.log` curation, e2e/acceptance matrix.

### Code

- `tooling/dependency-builder/src/main.ts:45-63` — `CommandFactory.run` with `errorHandler`.
- `tooling/dependency-builder/src/commands/build.command.ts:57-72, 74, 206-246` — `@Command` class extending `CommandRunner`, `run`, `@Option`; note its constructor injection is **not** copied.
- `tooling/dependency-builder/src/modules/dependency-builder.module.ts:20-29` — command listed in a Nest module's `providers`.
- `archive/apps/api/tier/bff/src/cli.ts:45-107` — `CommandFactory.run` with `abortOnError: false`, `errorHandler`, top-level `process.exit(process.exitCode ?? 0)`.
- `archive/apps/api/tier/bff/src/cli/cli.module.ts:18-80` — `createModuleContext` root with command providers.
- `archive/apps/api/tier/bff/src/cli/commands/migrate.command.ts:22-38` — `@Command` + `CommandRunner`; its constructor injection is **not** copied.
- `nest-commander/README.md` — `CommandRunner`, `@Command`, `@Option`, `CommandFactory.run`, error handling.
- `nest-commander/src/command-runner.interface.d.ts` — `CommandMetadata` (`subCommands`, `arguments`), `OptionMetadata`, `CommandRunner`.
- `nest-commander/src/command-runner.service.js:28-55, 92-96, 182-193` — discovery, Commander tree, `@SubCommand` wiring.
- `nest-commander/src/command.factory.js:12-25` — `createApplicationContext` and `app.close()`.
- `apps/cli/src/main.ts:23-172` — current hand-wired Commander and async actions.
- `apps/cli/src/commands.ts:10-440` — current async command functions.
- `apps/cli/src/api.ts:14-93` — current raw `fetch` transport.
- `apps/cli/src/credentials.ts:16-63` — credential store.
- `apps/cli/src/device-flow.ts:38-165` — device grant.
- `apps/cli/package.json:7-23` — bin and dependencies.
- `packages/nest/effect/src/effect-host.ts:21-45, 133-155` — `EffectHostShape`, tag, provider.
- `packages/nest/effect/src/effect-runtime.ts:64-170, 261-272` — context, run, shutdown, runtime.
- `packages/nest/effect/src/effect-host.module.ts:11-14` — global host module.
- `packages/nest/effect/src/collect-effect-layer.ts:26-52` — Effect-keyed provider collection.
- `packages/nest/effect/src/requirements.ts:175-199, 406-408` — `.effect()` requirements and `assertRequirementsMet`.
- `packages/nest/effect/src/create-module-context.ts:144-147, 241-249, 442-475` — visibility, requirements, module builders.
- `packages/nest/effect/src/effect-lifecycle.ts:50-64, 99-144, 153-165` — lifecycle shape and runner.
- `packages/nest/effect/src/testing.ts:15-17, 108-156` — `effectContext` and DI smoke.
- `packages/effect/orpc/src/handle.ts:82-131` — defect hiding, domain mapping, interruption.
- `packages/effect/orpc/src/map-domain-error.ts:14-32` — `ErrorKind` → oRPC code.
- `packages/effect/orpc/src/request-context.ts:118-147` — `provideRequest`.
- `packages/nest/effect/src/boundary.ts:39-68` — `.effect()` boundary.
- `packages/service-client/src/registry/service-client.registry.ts:117-170, 184-248` — client cache, `bindEffect`, `OpenAPILink`.
- `packages/service-client/src/client/base-client.ts:71-73` — `effect` getter.
- `apps/api/shared/src/server/service-client.ts:125-202, 276-305` — `ServiceClient` tag and `effectClientFor`.
- `packages/mesh/client/src/websocket-link.ts:46-117` — `RPCLink` + `openWebSocketConnection`.
- `packages/mesh/server/src/mesh-websocket.ts:1-20, 120` — `RPCHandler` gateway.
- `apps/dashboard/src/lib/orpc/index.ts:24-35` — `OpenAPILink` + `ObservableLinkPlugin` + `createORPCClient`.
- `apps/setup/src/lib/setup/orpc.ts:57-63` — `OpenAPILink` with a claim plugin.
- `packages/configurator-protocol/src/events.ts:55-62` — `implementation.log`.
- `packages/configurator-protocol/src/version.ts:1` — `PROTOCOL_VERSION`.
- `packages/node-state/src/nodes/node-config.repository.ts:342-359` — `NodeConfigRepository` tag/live/layer.
- `packages/docker/src/docker.layer.ts:32-48` — `DockerEngineLayer` / `DockerLayer`.
- `packages/docker/src/engine/docker-engine.ts:44-75` — `DockerEngine` shape.
- `apps/api/tier/health/src/modules/health/controllers/health.controller.ts:86-119` — reference `.effect()` handler.
- `apps/api/tier/fleet/src/app.module.ts:85-171` — reference root and `EffectHost.contextFor`.
- `apps/api/shared/src/server/bootstrap.ts:178-214, 241-243, 268-331` — HTTP bootstrap and `createApplicationContext` precedent.
