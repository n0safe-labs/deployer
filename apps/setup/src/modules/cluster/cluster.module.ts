import {
    type InjectionToken,
    type OptionalFactoryDependency,
    type Provider,
} from '@nestjs/common'
import { Context, Effect } from 'effect'

import { DockerEngine, type DockerEngineShape } from '@deployer/docker'
import { nodeDoorFromEnv } from '@deployer/mesh-client'
import {
    createModuleContext,
    EffectHost,
    serviceLifecycle,
    type ServiceLifecycleShape,
} from '@deployer/nest-effect'
import {
    ClusterNodeRepository,
    NodeConfigRepository,
    type ClusterNodeRepositoryShape,
    type NodeConfigRepositoryShape,
} from '@deployer/node-state'
import {
    SwarmBootstrap,
    SwarmBootPolicyService,
    SwarmCluster,
    SwarmElectionConfigService,
    SwarmFleet,
    SwarmJoinConfigService,
    SwarmJoinGrant,
    SwarmLeadership,
    SwarmParticipation,
    SwarmParticipationDefaultsService,
    type SwarmBootstrapPorts,
    type SwarmBootstrapShape,
    type SwarmElectionConfig,
    type SwarmJoinConfig,
    type SwarmLeadershipPorts,
    type SwarmLeadershipShape,
    type SwarmParticipationDefaults,
} from '@deployer/swarm'

import { NodeStateModule } from '@/config/database/node-state.module'
import { DockerModule } from '@/config/docker/docker.module'
import { EnvModule, EnvService } from '@/config/env/env.module'
import { SetupHealthModule } from '@/modules/health/setup-health.module'
import { SetupPhaseService } from '@/modules/health/setup-phase.service'
import { SetupProgressModule } from '@/modules/progress/progress.module'
import { OrchestrationStreamService } from '@/modules/progress/services/orchestration-stream.service'

import {
    ClusterOrchestratorService,
    makeClusterOrchestratorService,
} from './services/cluster-orchestrator.service'
import {
    makeNodeAgentLauncherService,
    NodeAgentLauncherService,
} from './services/node-agent-launcher.service'
import {
    makeSwarmBootstrapService,
    SwarmBootstrapService,
} from './services/swarm-bootstrap.service'

/**
 * The swarm services' process-lifetime work, declared as a lifecycle in the shape: the boot convergence (a no-op
 * here: setup founds the cluster from its own flow) runs in `onModuleInit`, and the election loop is `run`, which the
 * runner forks after `onModuleInit` and interrupts on shutdown.
 */
export type SwarmLifecycleShape = ServiceLifecycleShape<
    | SwarmBootstrapPorts
    | SwarmLeadershipPorts
>

export class SwarmLifecycle extends Context.Service<
    SwarmLifecycle,
    SwarmLifecycleShape
>()('setup/SwarmLifecycle') {}

/**
 * Every swarm service under its own tag.
 *
 * No composition root any more: each service is stateless on construction and yields its
 * collaborators per call, so "one engine, one repository set" is guaranteed by the container rather
 * than by a factory that had to hand the same instances around. What this module still supplies is
 * the CONFIG — as services, because that is what the swarm package now yields.
 */
const swarmProviders = (config: {
    inject: (InjectionToken | OptionalFactoryDependency)[]
    configs: (...deps: never[]) => {
        readonly election: SwarmElectionConfig
        readonly join: SwarmJoinConfig
        readonly participation: SwarmParticipationDefaults
        readonly convergeOnBoot: boolean
    }
}): Provider[] => [
    {
        provide: SwarmElectionConfigService,
        useFactory: (...deps: never[]) => config.configs(...deps).election,
        inject: config.inject,
    },
    {
        provide: SwarmJoinConfigService,
        useFactory: (...deps: never[]) => config.configs(...deps).join,
        inject: config.inject,
    },
    {
        provide: SwarmParticipationDefaultsService,
        useFactory: (...deps: never[]) =>
            config.configs(...deps).participation,
        inject: config.inject,
    },
    {
        provide: SwarmBootPolicyService,
        useFactory: (...deps: never[]) => ({
            convergeOnBoot: config.configs(...deps).convergeOnBoot,
        }),
        inject: config.inject,
    },
    // Setup does not run the election loop, so the hooks stay empty and the service is still
    // registered — its `layer` would otherwise be the only thing able to build it.
    {
        provide: SwarmLeadership,
        useFactory: () =>
            new SwarmLeadership.live({
                metricsProvider: null,
                eventSink: null,
            }),
    },
    { provide: SwarmCluster, useFactory: () => new SwarmCluster.live() },
    { provide: SwarmFleet, useFactory: () => new SwarmFleet.live() },
    {
        provide: SwarmParticipation,
        useFactory: () => new SwarmParticipation.live(),
    },
    { provide: SwarmJoinGrant, useFactory: () => new SwarmJoinGrant.live() },
    { provide: SwarmBootstrap, useFactory: () => new SwarmBootstrap.live() },
    {
        provide: SwarmLifecycle,
        useFactory: (
            bootstrap: SwarmBootstrapShape,
            leadership: SwarmLeadershipShape
        ): SwarmLifecycleShape => ({
            // `onBoot` yields its collaborators; the runner executes it on the app runtime, which
            // resolves the tags from the container this module registered.
            onModuleInit: () => bootstrap.onBoot,
            run: () => leadership.evaluateNow(),
        }),
        inject: [SwarmBootstrap, SwarmLeadership],
    },
    serviceLifecycle(SwarmLifecycle),
]

/**
 * This node's mesh address for the swarm package, once the interface carries it.
 *
 * A plain function rather than an injected service: the package's options are
 * built in a factory, before this module's providers exist.
 */
async function nodeAgentAddress(env: EnvService): Promise<string | null> {
    const status = await nodeDoorFromEnv(env).status()
    return status?.interfaceUp === true ? status.meshAddress : null
}

/**
 * The cluster half of setup: found or join the swarm, then apply the node
 * policy.
 *
 * WHY `forRoot`-CONFIGURED IMPORTS RATHER THAN RE-DECLARED PROVIDERS
 * `@deployer/nest-docker`, `@deployer/nest-nodes` and `@deployer/nest-swarm` each own their
 * wiring through `forRoot`/`forRootAsync`. This module supplies this app's
 * VALUES through those entry points and declares only its own two services.
 * Re-declaring the package providers here would be a second wiring of the same
 * classes — and a missing provider is a runtime DI failure, not a compile
 * error, which is exactly why the packages own it.
 *
 * DEPENDENCY ORDER MATTERS
 * `DockerModule` and `NodeStateModule` provide the engine and the local SQLite
 * repositories. The swarm services resolve both at construction, so they are
 * imported first. The swarm config is resolved from `EnvService`, so this app's
 * variables never leak into the package.
 */
export class SetupClusterModule extends createModuleContext({
    imports: [
        EnvModule,
        DockerModule,
        // The app owns the file path and migrations dir: setup shares the API's
        // SQLite file, because setup WRITES the swarm participation decision that
        // the API READS.
        NodeStateModule,
        SetupHealthModule,
        // The swarm phase REPORTS on the operator's timeline, so it needs the
        // progress module. It is a leaf dependency (it imports only `EnvModule`),
        // which is what keeps `cluster/` from having to know about the wizard.
        SetupProgressModule,
    ],
    providers: [
        ...swarmProviders({
            inject: [EnvService],
            configs: (env: EnvService) => ({
                election: {
                    // Setup does not run the election loop — it only founds or joins.
                    // The values are still required by the contract, so they are passed
                    // through unchanged; the API app is what actually elects.
                    evalStableMs:
                        env.get('SWARM_ELECTION_EVAL_STABLE_MS') ?? 15_000,
                    evalVolatileMs:
                        env.get('SWARM_ELECTION_EVAL_VOLATILE_MS') ?? 5_000,
                    cooldownMs: env.get('SWARM_ELECTION_COOLDOWN_MS') ?? 60_000,
                    deltaMaster: env.get('SWARM_ELECTION_DELTA_MASTER') ?? 0.25,
                    heartbeatTtlMs: env.get('SWARM_HEARTBEAT_TTL_MS') ?? 30_000,
                    masterGraceMs: env.get('SWARM_MASTER_GRACE_MS') ?? 15_000,
                },
                // ── SWARM RIDES THE MESH ─────────────────────────────────────────────
                // The address Swarm binds is this node's mesh address, read from its mesh
                // agent when needed (the agent derives it from its own key). No env key
                // names it; with no mesh yet, the package binds loopback.
                participation: {
                    meshAddress: Effect.promise(() => nodeAgentAddress(env)),
                },
                // ── THE ENGINE IS CONVERGED BY THE SETUP FLOW, NOT AT BOOT ────────────
                // Whoever starts an app also decides whether it may touch the engine on
                // startup, and for THIS app the answer is no. `setup` FOUNDS the cluster
                // as part of the flow the operator triggers: converging in
                // `onModuleInit` meant every restart ran `docker swarm init` before
                // anything was asked for — and then converged a SECOND time from the
                // trigger, which is the "swarm is initialised when the setup app starts"
                // behaviour this flag removes.
                //
                // The trigger path is unaffected: `ClusterOrchestratorService` calls
                // `SwarmBootstrapService.bootstrap(...)` directly, so the swarm is still
                // founded while the wizard runs — which is when it must be, because the
                // API is scheduled onto that swarm immediately afterwards.
                convergeOnBoot: false,
                // Joiners are handed the addresses the managers advertise (from the
                // engine) — there is no address list to configure.
                join: { quorumMax: env.get('SWARM_QUORUM_MAX') ?? 3 },
            }),
        }),
        {
            provide: NodeAgentLauncherService,
            useFactory: makeNodeAgentLauncherService,
            inject: [DockerEngine, EnvService],
        },
        {
            provide: SwarmBootstrapService,
            useFactory: makeSwarmBootstrapService,
            inject: [
                SwarmCluster,
                SwarmParticipation,
                NodeAgentLauncherService,
                EffectHost,
            ],
        },
        {
            provide: ClusterOrchestratorService,
            useFactory: makeClusterOrchestratorService,
            inject: [
                SwarmBootstrapService,
                SetupPhaseService,
                OrchestrationStreamService,
            ],
        },
    ],
    // `ClusterOrchestratorService` is exported because the handover REACTS to the
    // cluster result: it subscribes to `stream$` rather than polling a phase,
    // which is what keeps this app event-driven and makes the dependency
    // direction explicit (handover imports cluster, never the reverse).
    exports: [
        SwarmBootstrapService,
        ClusterOrchestratorService,
        NodeAgentLauncherService,
    ],
}) {}
