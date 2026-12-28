import { Module } from '@nestjs/common'
import { oc } from '@orpc/contract'
import { OpenAPIGenerator } from '@orpc/openapi'
import { ZodToJsonSchemaConverter } from '@orpc/zod'

import {
    SocketFiles,
    SocketProbe,
    UnixAuthProvider,
    UnixContextBuilder,
    UnixTransport,
} from '@deployer/effect-unix'
import type { UnixTransportDeps } from '@deployer/effect-unix'
import {
    declareModule,
    EffectHost,
    effectHostProvider,
    serviceLifecycle,
} from '@deployer/nest-effect'
import {
    runtimeConfigContract,
    runtimeDiscoveryContract,
    runtimeFlagsContract,
    runtimeJobsContract,
    runtimeLogsContract,
    runtimeMetaContract,
    runtimeMetricsContract,
} from '@deployer/runtime-app-contracts'

import { RuntimeController } from '../runtime/controllers/runtime.controller'
import { RuntimeModule } from '../runtime/runtime.module'

import { RuntimeContextBuilder } from './context-builder'
import { TokenVerifier } from './token-verifier'

import type { AnyRouter } from '@orpc/server'

/**
 * The contract router this socket serves.
 *
 * The contracts package deliberately exports its modules individually (no
 * combined root router), so the composition happens here, in the app that
 * serves it — the same `oc.router({...})` the SDK and node agent compose.
 */
export const runtimeAppContract = oc.router({
    meta: runtimeMetaContract,
    discovery: runtimeDiscoveryContract,
    config: runtimeConfigContract,
    flags: runtimeFlagsContract,
    logs: runtimeLogsContract,
    metrics: runtimeMetricsContract,
    jobs: runtimeJobsContract,
})

/**
 * The socket path, read from the environment at factory time.
 *
 * Exported so a spec can resolve the same default the binding uses;
 * `RUNTIME_EXAMPLE_SOCKET` overrides it (a spec sets it before compiling
 * the Nest module, and the factory below reads it then).
 */
export function socketPathFromEnv(): string {
    return (
        // eslint-disable-next-line turbo/no-undeclared-env-vars -- runtime socket path, not a build variable
        process.env.RUNTIME_EXAMPLE_SOCKET ??
        '/run/deployer-runtime/runtime.sock'
    )
}

/** The implemented router token: the controller procedures, assembled below. */
export const RUNTIME_ROUTER = Symbol('example-nest-runtime:router')

/**
 * The app-owned Unix transport binding.
 *
 * WHY app-owned: no Nest socket code lives in `packages/*`, so this module
 * is the whole binding — auth, context, socket lifecycle ports, router and
 * the transport itself. The transport is the server: there is no Nest
 * `listen()`, and `serviceLifecycle(UnixTransport)` makes Nest init/destroy
 * bind and drain the socket.
 *
 * WHY plain `@Module` + `declareModule`, static (not a `forRoot` dynamic
 * module): the root imports this module bare and configuration comes from
 * the environment inside the factories, so the providers live on the class.
 * This is the `AppLifecycleModule`/`SupervisorsModule` const precedent
 * (an internal `*NestModule` class handed to `declareModule`), with its
 * providers on the class instead of behind `forRoot`.
 */
@Module({
    imports: [RuntimeModule],
    providers: [
        effectHostProvider(),
        {
            // `TokenVerifier` implements `UnixAuthProviderShape` directly, so
            // `useClass` suffices (the health precedent's
            // `{ provide: Tag, useClass: Tag.live }` form) — no factory is
            // needed to adapt a Promise face onto the Effect shape. Its
            // constructor defaults read `RUNTIME_EXAMPLE_TOKEN` and
            // `RUNTIME_EXAMPLE_TOKEN_NO_LOGS` when Nest instantiates it.
            provide: UnixAuthProvider,
            useClass: TokenVerifier,
        },
        {
            // App-wide context via the host; see `context-builder.ts` for why
            // the transport, not a per-controller scope, builds it. The class
            // injects `EffectHost` itself, so `useClass` suffices.
            provide: UnixContextBuilder,
            useClass: RuntimeContextBuilder,
        },
        {
            provide: SocketProbe,
            useClass: SocketProbe.live,
        },
        {
            provide: SocketFiles,
            useClass: SocketFiles.live,
        },
        {
            provide: RUNTIME_ROUTER,
            useFactory: (controller: RuntimeController) => {
                const router: AnyRouter = {
                    meta: {
                        info: controller.info(),
                        whoami: controller.whoami(),
                    },
                    discovery: {
                        resolve: controller.resolve(),
                        list: controller.list(),
                    },
                    config: {
                        get: controller.config(),
                    },
                    flags: {
                        evaluate: controller.flags(),
                    },
                    logs: {
                        query: controller.logs(),
                        stream: controller.stream(),
                    },
                    metrics: {
                        snapshot: controller.metrics(),
                    },
                    jobs: {
                        list: controller.jobs(),
                        listRuns: controller.jobRuns(),
                        enqueue: controller.jobEnqueue(),
                        get: controller.jobGet(),
                    },
                }
                return router
            },
            inject: [RuntimeController],
        },
        {
            provide: UnixTransport,
            // WHY an async factory: `OpenAPIGenerator.generate` is async, and
            // the spec must exist before the transport is constructed — the
            // transport serves it verbatim and never generates one at
            // runtime. It is generated from the contract router
            // (`runtimeAppContract`), not the implemented router, so the
            // document describes the contract surface this socket serves.
            useFactory: async (
                host: EffectHost['Service'],
                auth: UnixAuthProvider['Service'],
                contextBuilder: UnixContextBuilder['Service'],
                probe: SocketProbe['Service'],
                files: SocketFiles['Service'],
                router: AnyRouter
            ) => {
                const spec: unknown = await new OpenAPIGenerator({
                    converters: [new ZodToJsonSchemaConverter()],
                }).generate(runtimeAppContract, {
                    base: {
                        info: { title: 'Deployer runtime', version: '1' },
                    },
                })

                const deps: UnixTransportDeps = {
                    options: {
                        path: socketPathFromEnv(),
                        mode: 0o660,
                        openapi: {
                            router,
                            prefix: '/api',
                            spec,
                            specPath: '/openapi.json',
                        },
                    },
                    ports: {
                        // Via `host.run`, not `runUnwrapped`, so request
                        // effects execute with the app container and clock.
                        run: (effect) => host.run(effect),
                        auth,
                        contextBuilder,
                        probe,
                        files,
                    },
                }

                // NOT `useClass`: `UnixTransport.live`'s constructor needs
                // these assembled deps. Bind/close run through
                // `serviceLifecycle(UnixTransport)` below, on the host.
                return new UnixTransport.live(deps)
            },
            inject: [
                EffectHost,
                UnixAuthProvider,
                UnixContextBuilder,
                SocketProbe,
                SocketFiles,
                RUNTIME_ROUTER,
            ],
        },
        // Nest init binds the socket; Nest destroy drains and unlinks it.
        serviceLifecycle(UnixTransport),
    ],
    exports: [UnixTransport],
})
class RuntimeTransportNestModule {}

// The claims are the type-level boundary: `provides` is validated against
// Nest's own provider metadata when this file is imported, and `exports` is
// what importers see. Only `UnixTransport` crosses — the auth/context/
// probe/files ports and `EffectHost` are this module's internal wiring
// (the `SupervisorsModule` claim likewise omits the `EffectHost` it
// provides), so they are not claimed.
export const RuntimeTransportModule = declareModule(
    RuntimeTransportNestModule,
    { provides: [UnixTransport], exports: [UnixTransport] }
)
