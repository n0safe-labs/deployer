import { Logger, Module } from '@nestjs/common'
import { ConfigService } from '@nestjs/config'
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
import type {
    UnixTransportDeps,
    UnixTransportShape,
} from '@deployer/effect-unix'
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

import {
    type NodeAgentEnv,
    resolveRuntimeSocketPath,
    resolveSocketOwnership,
    runtimeEnabled,
} from '../config/node-agent.env'
import { RuntimeController } from '../modules/runtime/controllers/runtime.controller'
import { RuntimeModule } from '../modules/runtime/runtime.module'
import { RuntimeContextBuilder } from '../modules/runtime/services/runtime-context-builder.service'
import { DisabledRuntimeTransport } from '../modules/runtime/services/runtime-disabled-transport'
import { WorkloadTokenVerifier } from '../modules/runtime/services/workload-token-verifier.service'

import type { AnyRouter } from '@orpc/server'

const logger = new Logger('RuntimeTransport')
const CAUSE_LIMIT = 300

const causeOf = (error: unknown): string =>
    (error instanceof Error ? error.message : String(error))
        .replace(/\b(Bearer|Basic)\s+[A-Za-z0-9._~+/=-]+/gi, '$1 [redacted]')
        .replace(
            /((?:authorization|token|secret)["']?\s*[:=]\s*["']?)[^\s"',}]+/gi,
            '$1[redacted]'
        )
        .replace(/\s+/g, ' ')
        .trim()
        .slice(0, CAUSE_LIMIT)

/** Logs the runtime door's lifecycle transition and builds it only when enabled, without logging its spec or tokens. */
export async function configureRuntimeTransport(options: {
    readonly socketPath: string
    readonly enabled: boolean
    readonly build: () => Promise<UnixTransportShape>
}): Promise<UnixTransportShape> {
    if (!options.enabled) {
        logger.log(
            `Runtime transport disabled: socket ${options.socketPath} not bound`
        )
        return new DisabledRuntimeTransport(options.socketPath)
    }

    logger.log(`Configuring runtime transport on ${options.socketPath}`)
    try {
        const transport = await options.build()
        logger.log(`Runtime transport configured on ${options.socketPath}`)
        return transport
    } catch (error) {
        logger.error(
            `Failed to configure runtime transport on ${options.socketPath}: ${causeOf(error)}`
        )
        throw error
    }
}

/**
 * The contract router this socket serves.
 *
 * The contracts package deliberately exports its modules individually (no
 * combined root router), so the composition happens here, in the app that
 * serves it — the same `oc.router({...})` the SDK and the example compose.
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

/** The implemented router token: the controller procedures, assembled below. */
export const RUNTIME_ROUTER = Symbol('node-agent-runtime:router')

/**
 * The app-owned workload runtime transport binding.
 *
 * WHY app-owned: no Nest socket code lives in `packages/*`, so this module
 * is the whole binding — auth, context, socket lifecycle ports, router and
 * the transport itself. The transport is the server: there is no Nest
 * `listen()` for this door, and `serviceLifecycle(UnixTransport)` makes Nest
 * init/destroy bind and drain the socket.
 *
 * WHY disabled by default, and why always imported: the door serves only
 * when the deployment sets `NODE_AGENT_RUNTIME_ENABLED=true` (or `1`). The
 * factory below swaps in `DisabledRuntimeTransport` otherwise, whose
 * lifecycle is a no-op, so this module is imported unconditionally — there
 * is no conditional-import precedent in `app.module.ts`, and the switch
 * lives where the socket path is already resolved.
 *
 * WHY plain `@Module` + `declareModule`, static (not a `forRoot` dynamic
 * module): the root imports this module bare and configuration comes from
 * the environment inside the factories, so the providers live on the class.
 * This is the example `nest-runtime` transport's idiom (an internal
 * `*NestModule` class handed to `declareModule`), with its providers on the
 * class instead of behind `forRoot`.
 */
@Module({
    imports: [RuntimeModule],
    providers: [
        // Module-scoped duplication is intentional: `NodeAgentTransportModule`
        // provides its own `effectHostProvider()` in its module too, and both
        // hosts delegate to the same app-wide EffectRuntime context, so
        // services resolved through either host are the app's services.
        effectHostProvider(),
        {
            // `WorkloadTokenVerifier` stays shape-compatible without claiming
            // `UnixAuthProviderShape`: its `verify` requires `NodeState`,
            // `AgentStore` and `NodeIdentity` (`R`), a gap closed at runtime —
            // `host.run` executes the auth bridge in the app-wide context,
            // where the global `AgentLocalModule` exports all three. Nest's
            // `useClass` wiring is token-based, so no factory adapts it, and
            // the verifier needs no boot-time configuration: it reads the node
            // platform secret from `NodeState` per request.
            provide: UnixAuthProvider,
            useClass: WorkloadTokenVerifier,
        },
        {
            // App-wide context via the host; see
            // `runtime-context-builder.service.ts` for why the transport, not
            // a per-controller scope, builds it. The class injects
            // `EffectHost` itself, so `useClass` suffices.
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
                        enqueue: controller.jobsEnqueue(),
                        get: controller.jobsGet(),
                    },
                }
                return router
            },
            inject: [RuntimeController],
        },
        {
            provide: UnixTransport,
            // WHY ConfigService: the node-agent idiom (the mesh transport's
            // `config.get(name, { infer: true })` precedent). `AgentLocalModule`
            // registers `ConfigModule.forRoot({ isGlobal: true, validate:
            // parseNodeAgentEnv })`, so the validated env this factory reads
            // is the same parse the rest of the agent boots from — and a spec
            // that sets `process.env` before compiling the module sees its
            // values here too, since the config module reads `process.env`.
            //
            // WHY an async factory: `OpenAPIGenerator.generate` is async, and
            // the spec must exist before the transport is constructed — the
            // transport serves it verbatim and never generates one at
            // runtime. It is generated from the contract router
            // (`runtimeAppContract`), not the implemented router, so the
            // document describes the contract surface this socket serves.
            // A disabled door skips generation entirely.
            useFactory: async (
                host: EffectHost['Service'],
                auth: UnixAuthProvider['Service'],
                contextBuilder: UnixContextBuilder['Service'],
                probe: SocketProbe['Service'],
                files: SocketFiles['Service'],
                router: AnyRouter,
                config: ConfigService<NodeAgentEnv, true>
            ) => {
                const socketPath = resolveRuntimeSocketPath({
                    NODE_AGENT_RUNTIME_SOCKET: config.get(
                        'NODE_AGENT_RUNTIME_SOCKET',
                        { infer: true }
                    ),
                })
                const enabled = runtimeEnabled({
                    NODE_AGENT_RUNTIME_ENABLED: config.get(
                        'NODE_AGENT_RUNTIME_ENABLED',
                        { infer: true }
                    ),
                })

                return configureRuntimeTransport({
                    socketPath,
                    enabled,
                    build: async () => {
                        const spec: unknown = await new OpenAPIGenerator({
                            converters: [new ZodToJsonSchemaConverter()],
                        }).generate(runtimeAppContract, {
                            base: {
                                info: {
                                    title: 'Deployer runtime',
                                    version: '1',
                                },
                            },
                        })

                        const deps: UnixTransportDeps = {
                            options: {
                                path: socketPath,
                                mode: 0o660,
                                owner: resolveSocketOwnership({
                                    NODE_AGENT_SOCKET_UID: config.get(
                                        'NODE_AGENT_SOCKET_UID',
                                        { infer: true }
                                    ),
                                    NODE_AGENT_SOCKET_GID: config.get(
                                        'NODE_AGENT_SOCKET_GID',
                                        { infer: true }
                                    ),
                                }),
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
                })
            },
            inject: [
                EffectHost,
                UnixAuthProvider,
                UnixContextBuilder,
                SocketProbe,
                SocketFiles,
                RUNTIME_ROUTER,
                ConfigService,
            ],
        },
        // Nest init binds the socket; Nest destroy drains and unlinks it.
        // When the door is disabled the injected instance is the no-op
        // `DisabledRuntimeTransport`, so both stay no-ops.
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
// provides), so they are not claimed. `RUNTIME_ROUTER` and
// `runtimeAppContract` are exported from this file for specs, not claimed
// here: they are not Nest providers a consumer injects across the boundary.
export const RuntimeTransportModule = declareModule(
    RuntimeTransportNestModule,
    { provides: [UnixTransport], exports: [UnixTransport] }
)
