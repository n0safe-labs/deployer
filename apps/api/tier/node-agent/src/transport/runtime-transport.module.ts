import { Module } from '@nestjs/common'
import { ConfigService } from '@nestjs/config'
import { oc } from '@orpc/contract'
import { Effect } from 'effect'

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
    runtimeAccessLogRouterContract,
    runtimeConfigContract,
    runtimeDatabasesContract,
    runtimeDiscoveryContract,
    runtimeEventsContract,
    runtimeFlagsContract,
    runtimeHealthContract,
    runtimeJobsContract,
    runtimeLogsContract,
    runtimeMetaContract,
    runtimeMetricsContract,
    runtimePeerContract,
    runtimeProcessesContract,
    runtimeSchedulesContract,
    runtimeSecretsContract,
    runtimeStorageContract,
    runtimeUsageContract,
} from '@deployer/runtime-app-contracts'
import { generateOpenApiDocument } from '@deployer/runtime-protocol'

import {
    type NodeAgentEnv,
    resolveDataDir,
    resolveRuntimeSocketPath,
    resolveSocketOwnership,
    runtimeEnabled,
} from '../config/node-agent.env'
import {
    openRuntimeGovernanceStore,
    RuntimeGovernanceStore,
} from '../local/runtime-audit-store/runtime-audit-store'
import { NodeState } from '../modules/node/services/node-state/node-state.service'
import { RuntimeAccessLogController } from '../modules/runtime/controllers/runtime-access-log.controller'
import { RuntimeAuditAdminController } from '../modules/runtime/controllers/runtime-audit-admin.controller'
import { RuntimePeerController } from '../modules/runtime/controllers/runtime-peer.controller'
import { RuntimeController } from '../modules/runtime/controllers/runtime.controller'
import { RuntimeModule } from '../modules/runtime/runtime.module'
import { RuntimeAccessLogService } from '../modules/runtime/services/runtime-access-log.service'
import { RuntimeAuditService } from '../modules/runtime/services/runtime-audit.service'
import { RuntimeConfigService } from '../modules/runtime/services/runtime-config.service'
import { RuntimeContextBuilder } from '../modules/runtime/services/runtime-context-builder.service'
import { RuntimeDatabasesService } from '../modules/runtime/services/runtime-databases.service'
import { RuntimeDeploymentService } from '../modules/runtime/services/runtime-deployment.service'
import { DisabledRuntimeTransport } from '../modules/runtime/services/runtime-disabled-transport'
import { RuntimeDiscoveryHealth } from '../modules/runtime/services/runtime-discovery-health.service'
import { RuntimeDomainGateway } from '../modules/runtime/services/runtime-domain-gateway.service'
import { RuntimeEventsService } from '../modules/runtime/services/runtime-events.service'
import { RuntimeFlagsService } from '../modules/runtime/services/runtime-flags.service'
import { RuntimeGovernanceGateway } from '../modules/runtime/services/runtime-governance-gateway.service'
import {
    resolveRuntimeGovernanceSchedule,
    RuntimeGovernanceScheduler,
} from '../modules/runtime/services/runtime-governance.scheduler'
import { RuntimeHealthService } from '../modules/runtime/services/runtime-health.service'
import { RuntimeIdempotencyService } from '../modules/runtime/services/runtime-idempotency.service'
import { RuntimeJobsService } from '../modules/runtime/services/runtime-jobs.service'
import { RuntimeLogsService } from '../modules/runtime/services/runtime-logs.service'
import { RuntimeMetricsService } from '../modules/runtime/services/runtime-metrics.service'
import { RuntimePeerGateway } from '../modules/runtime/services/runtime-peer-gateway.service'
import { RuntimePeerService } from '../modules/runtime/services/runtime-peer.service'
import { RuntimePolicyService } from '../modules/runtime/services/runtime-policy.service'
import { RuntimeProcessesService } from '../modules/runtime/services/runtime-processes.service'
import { RuntimeQuotaPolicyService } from '../modules/runtime/services/runtime-quota-policy.service'
import { RuntimeQuotaService } from '../modules/runtime/services/runtime-quota.service'
import { RuntimeSchedulesService } from '../modules/runtime/services/runtime-schedules.service'
import { RuntimeSecretsService } from '../modules/runtime/services/runtime-secrets.service'
import { RuntimeStorageService } from '../modules/runtime/services/runtime-storage.service'
import {
    meterRuntimeQuota,
    RuntimeUsageMeter,
} from '../modules/runtime/services/runtime-usage-meter.service'
import { RuntimeUsageService } from '../modules/runtime/services/runtime-usage.service'
import { WorkloadTokenVerifier } from '../modules/runtime/services/workload-token-verifier.service'
import { RuntimeTraceRegistry } from '../observability/runtime-trace'

import type { AnyRouter } from '@orpc/server'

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
    logs: runtimeLogsContract,
    config: runtimeConfigContract,
    flags: runtimeFlagsContract,
    metrics: runtimeMetricsContract,
    usage: runtimeUsageContract,
    health: runtimeHealthContract,
    storage: runtimeStorageContract,
    databases: runtimeDatabasesContract,
    secrets: runtimeSecretsContract,
    processes: runtimeProcessesContract,
    jobs: runtimeJobsContract,
    schedules: runtimeSchedulesContract,
    events: runtimeEventsContract,
    peer: runtimePeerContract,
    accessLog: runtimeAccessLogRouterContract,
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
    controllers: [RuntimeAuditAdminController],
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
            provide: RuntimeGovernanceStore,
            inject: [ConfigService],
            useFactory: (
                config: ConfigService<NodeAgentEnv, true>
            ): Promise<RuntimeGovernanceStore['Service']> =>
                openRuntimeGovernanceStore(
                    resolveDataDir({
                        NODE_AGENT_DATA_DIR: config.get('NODE_AGENT_DATA_DIR', {
                            infer: true,
                        }),
                    })
                ),
        },
        {
            provide: RuntimeTraceRegistry,
            useFactory: (): RuntimeTraceRegistry['Service'] =>
                new RuntimeTraceRegistry.live(),
        },
        {
            provide: RuntimeDomainGateway,
            useFactory: (): RuntimeDomainGateway['Service'] =>
                new RuntimeDomainGateway.live(),
        },
        {
            provide: RuntimeGovernanceGateway,
            useClass: RuntimeGovernanceGateway.live,
        },
        {
            provide: RuntimeQuotaPolicyService,
            useFactory: (): RuntimeQuotaPolicyService['Service'] =>
                new RuntimeQuotaPolicyService.live({
                    failureMode: 'fallback_default',
                }),
        },
        {
            provide: RuntimePeerGateway,
            useFactory: (): RuntimePeerGateway['Service'] =>
                new RuntimePeerGateway.live(),
        },
        {
            provide: RuntimePeerService,
            useFactory: (): RuntimePeerService['Service'] =>
                new RuntimePeerService.live(),
        },
        {
            provide: RuntimeAccessLogService,
            useFactory: (): RuntimeAccessLogService['Service'] =>
                new RuntimeAccessLogService.live(),
        },
        {
            provide: RuntimeGovernanceScheduler,
            useFactory: (): RuntimeGovernanceScheduler['Service'] =>
                new RuntimeGovernanceScheduler.live(
                    resolveRuntimeGovernanceSchedule(process.env)
                ),
        },
        serviceLifecycle(RuntimeGovernanceScheduler),
        {
            provide: RuntimeDiscoveryHealth,
            useFactory: (): RuntimeDiscoveryHealth['Service'] =>
                new RuntimeDiscoveryHealth.live(),
        },
        {
            provide: RuntimeAuditService,
            inject: [RuntimeGovernanceStore, RuntimeTraceRegistry],
            useFactory: (
                store: RuntimeGovernanceStore['Service'],
                traces: RuntimeTraceRegistry['Service']
            ): RuntimeAuditService['Service'] =>
                new RuntimeAuditService.live(store, traces),
        },
        {
            provide: RuntimeIdempotencyService,
            inject: [RuntimeGovernanceStore],
            useFactory: (
                store: RuntimeGovernanceStore['Service']
            ): RuntimeIdempotencyService['Service'] =>
                new RuntimeIdempotencyService.live(store),
        },
        {
            provide: RuntimeConfigService,
            useFactory: (): RuntimeConfigService['Service'] =>
                new RuntimeConfigService.live(),
        },
        {
            provide: RuntimeFlagsService,
            useFactory: (): RuntimeFlagsService['Service'] =>
                new RuntimeFlagsService.live(),
        },
        {
            provide: RuntimeDeploymentService,
            useFactory: (): RuntimeDeploymentService['Service'] =>
                new RuntimeDeploymentService.live(),
        },
        {
            provide: RuntimeUsageMeter,
            useFactory: (): RuntimeUsageMeter['Service'] =>
                new RuntimeUsageMeter.live(),
        },
        {
            provide: RuntimeQuotaService,
            inject: [
                RuntimeGovernanceStore,
                RuntimeUsageMeter,
                RuntimeDomainGateway,
                NodeState,
                RuntimeQuotaPolicyService,
            ],
            useFactory: (
                store: RuntimeGovernanceStore['Service'],
                meter: RuntimeUsageMeter['Service'],
                gateway: RuntimeDomainGateway['Service'],
                nodeState: NodeState['Service'],
                policies: RuntimeQuotaPolicyService['Service']
            ): RuntimeQuotaService['Service'] => {
                const quota = new RuntimeQuotaService.live(store, {
                    resolveConfig: (input) => policies.resolveConfig(input),
                })
                return meterRuntimeQuota(quota, meter, {
                    gateway,
                    nodeState,
                })
            },
        },
        {
            provide: RuntimeLogsService,
            useFactory: (): RuntimeLogsService['Service'] =>
                new RuntimeLogsService.live(),
        },
        {
            provide: RuntimeMetricsService,
            useFactory: (): RuntimeMetricsService['Service'] =>
                new RuntimeMetricsService.live(),
        },
        {
            provide: RuntimeHealthService,
            useFactory: (): RuntimeHealthService['Service'] =>
                new RuntimeHealthService.live(),
        },
        {
            provide: RuntimeStorageService,
            useFactory: (): RuntimeStorageService['Service'] =>
                new RuntimeStorageService.live(),
        },
        {
            provide: RuntimeDatabasesService,
            useFactory: (): RuntimeDatabasesService['Service'] =>
                new RuntimeDatabasesService.live(),
        },
        {
            provide: RuntimeSecretsService,
            useFactory: (): RuntimeSecretsService['Service'] =>
                new RuntimeSecretsService.live(),
        },
        {
            provide: RuntimeProcessesService,
            useFactory: (): RuntimeProcessesService['Service'] =>
                new RuntimeProcessesService.live(),
        },
        {
            provide: RuntimeJobsService,
            useFactory: (): RuntimeJobsService['Service'] =>
                new RuntimeJobsService.live(),
        },
        {
            provide: RuntimeSchedulesService,
            useFactory: (): RuntimeSchedulesService['Service'] =>
                new RuntimeSchedulesService.live(),
        },
        {
            provide: RuntimeEventsService,
            useFactory: (): RuntimeEventsService['Service'] =>
                new RuntimeEventsService.live(),
        },
        {
            provide: RuntimeUsageService,
            useFactory: (): RuntimeUsageService['Service'] =>
                new RuntimeUsageService.live(),
        },
        {
            provide: RuntimePolicyService,
            inject: [RuntimeDomainGateway, NodeState],
            useFactory: (
                gateway: RuntimeDomainGateway['Service'],
                nodeState: NodeState['Service']
            ): RuntimePolicyService['Service'] => {
                /* eslint-disable turbo/no-undeclared-env-vars -- runtime policy remote gate */
                const remote =
                    process.env.NODE_AGENT_RUNTIME_POLICY_REMOTE === 'true' ||
                    (process.env.NODE_AGENT_RUNTIME_POLICY_REMOTE !== 'false' &&
                        ((process.env.DEPLOYER_APP_ORIGIN_RUNTIME ?? '') !==
                            '' ||
                            process.env.NODE_ENV !== 'test'))
                /* eslint-enable turbo/no-undeclared-env-vars */
                return new RuntimePolicyService.live({
                    mode: 'enforce',
                    ...(remote
                        ? {
                              loadEffectivePolicy: (input) =>
                                  gateway
                                      .getPolicy({
                                          workload: input.workload,
                                          requestId: input.requestId,
                                          traceparent: null,
                                      })
                                      .pipe(
                                          Effect.provideService(
                                              NodeState,
                                              nodeState
                                          ),
                                          Effect.catch(() =>
                                              Effect.succeed(null)
                                          )
                                      ),
                          }
                        : {}),
                })
            },
        },
        {
            provide: RUNTIME_ROUTER,
            useFactory: (
                controller: RuntimeController,
                peerController: RuntimePeerController,
                accessLogController: RuntimeAccessLogController
            ) => {
                const router: AnyRouter = {
                    meta: {
                        info: controller.info(),
                        whoami: controller.whoami(),
                        deployment: controller.deployment(),
                    },
                    discovery: {
                        resolve: controller.resolve(),
                        list: controller.list(),
                        wait: controller.wait(),
                    },
                    logs: {
                        query: controller.logs(),
                        stream: controller.stream(),
                        emit: controller.logsEmit(),
                        history: controller.logsHistory(),
                        historyStream: controller.logsHistoryStream(),
                    },
                    config: {
                        get: controller.config(),
                        watch: controller.configWatch(),
                    },
                    flags: {
                        snapshot: controller.flags(),
                        evaluate: controller.flagEvaluate(),
                        watch: controller.flagsWatch(),
                    },
                    metrics: {
                        catalog: controller.metricsCatalog(),
                        series: controller.metricsSeries(),
                        scrape: controller.metricsScrape(),
                    },
                    usage: {
                        get: controller.usageGet(),
                    },
                    health: {
                        get: controller.healthGet(),
                        report: controller.healthReport(),
                    },
                    storage: {
                        volumes: controller.storageVolumes(),
                        presignGet: controller.storagePresignGet(),
                        presignPut: controller.storagePresignPut(),
                        credentialRedeem: controller.storageCredentialRedeem(),
                    },
                    databases: {
                        list: controller.databasesList(),
                        connectionHelper: controller.databaseConnectionHelper(),
                        rotateCredentials:
                            controller.databaseRotateCredentials(),
                        branches: {
                            list: controller.databaseBranchesList(),
                            create: controller.databaseBranchCreate(),
                            delete: controller.databaseBranchDelete(),
                        },
                    },
                    secrets: {
                        list: controller.secretsList(),
                        read: controller.secretRead(),
                        rotate: controller.secretRotate(),
                    },
                    processes: {
                        list: controller.processesList(),
                        get: controller.processesGet(),
                        create: controller.processesCreate(),
                        stop: controller.processesStop(),
                        restart: controller.processesRestart(),
                        logs: controller.processesLogs(),
                        exec: controller.processesExec(),
                        tasks: {
                            run: controller.processesTaskRun(),
                            get: controller.processesTaskGet(),
                        },
                    },
                    jobs: {
                        list: controller.jobsList(),
                        get: controller.jobsGet(),
                        create: controller.jobsCreate(),
                        await: controller.jobsAwait(),
                        cancel: controller.jobsCancel(),
                    },
                    schedules: {
                        list: controller.schedulesList(),
                        get: controller.schedulesGet(),
                        create: controller.schedulesCreate(),
                        update: controller.schedulesUpdate(),
                        delete: controller.schedulesDelete(),
                        pause: controller.schedulesPause(),
                        resume: controller.schedulesResume(),
                        runNow: controller.schedulesRunNow(),
                        runs: controller.schedulesRuns(),
                        getRun: controller.schedulesRunGet(),
                    },
                    events: {
                        publish: controller.eventsPublish(),
                        lifecycle: controller.eventsLifecycle(),
                    },
                    peer: {
                        assertion: peerController.peerAssertion(),
                        verify: peerController.peerVerify(),
                    },
                    accessLog: {
                        query: accessLogController.query(),
                    },
                }
                return router
            },
            inject: [
                RuntimeController,
                RuntimePeerController,
                RuntimeAccessLogController,
            ],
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
                audit: RuntimeAuditService['Service'],
                quota: RuntimeQuotaService['Service'],
                policy: RuntimePolicyService['Service'],
                router: AnyRouter,
                config: ConfigService<NodeAgentEnv, true>
            ) => {
                const socketPath = resolveRuntimeSocketPath({
                    NODE_AGENT_RUNTIME_SOCKET: config.get(
                        'NODE_AGENT_RUNTIME_SOCKET',
                        { infer: true }
                    ),
                })

                if (
                    !runtimeEnabled({
                        NODE_AGENT_RUNTIME_ENABLED: config.get(
                            'NODE_AGENT_RUNTIME_ENABLED',
                            { infer: true }
                        ),
                    })
                ) {
                    return new DisabledRuntimeTransport(socketPath)
                }

                const spec: unknown = await generateOpenApiDocument()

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
                        auditSink: audit,
                        rateLimiter: quota,
                        policy,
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
                RuntimeAuditService,
                RuntimeQuotaService,
                RuntimePolicyService,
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
