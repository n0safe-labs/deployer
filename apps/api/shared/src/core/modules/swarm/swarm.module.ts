/**
 * CORE MODULE: Swarm — the API's WIRING of the shared swarm primitives.
 *
 * The package (`@deployer/swarm`) owns the behaviour: init/join, membership,
 * participation policy, join grants, fleet read-models, master election. This
 * module owns the CONFIGURATION, resolving this app's environment into the
 * config services the package yields. That split is why a second Nest app can run
 * the same swarm code from its own variables — the package never reads an env var.
 *
 * WHY `providers: [SwarmLayer]`
 * The package exports ONE value, and `createModuleContext` expands it into the
 * holder plus one provider per service it builds. There is no provider list to
 * keep in sync here, and the layer's construction requirements are `inject`ed, so
 * a missing one fails the BOOT with Nest's own message instead of a runtime
 * `Service not found`. The two lists on `SwarmLayer` are checked against the
 * layer itself, so they cannot drift from it.
 *
 * DEPENDENCIES THE APP REGISTERS FIRST
 * `CoreDockerModule` (`@Global`) supplies `DockerService`; `NodeStateModule`
 * (`@Global`) supplies the node repositories, which read LOCAL SQLite — a file
 * that exists from the first millisecond, which is what keeps this module
 * setup-safe.
 *
 * It deliberately does NOT import the mesh module. The only thing the swarm
 * tree ever needed from mesh was `SystemMeshConfigService`, whose sole consumer
 * is `GlobalClusterNodesRepository` — which needs the GLOBAL POSTGRES and so
 * lives in `SwarmInventoryModule`, loaded after setup. Removing that edge is
 * what broke the former cycle:
 *
 *     MeshCoreModule → SetupModule → CoreInitializationModule → SwarmCoreModule
 *                                                              → MeshCoreModule
 *
 * `MeshNodeModule` is a different thing (the node's mesh AGENT, below Swarm): it
 * has no dependencies but env, so importing it here cannot create a cycle, and it
 * is what tells Swarm which address to bind (see `meshAddress` below).
 */

import { Effect } from 'effect'

import { DockerEngine, type DockerEngineShape } from '@deployer/docker'
import { splitManagedEnv } from '@deployer/env'
import { nodeDoorFromEnv } from '@deployer/mesh-client'
import {
    createModuleContext,
    effectHostProvider,
    serviceLifecycle,
} from '@deployer/nest-effect'
import {
    ClusterNodeRepository,
    NodeConfigRepository,
    type ClusterNodeRepositoryShape,
    type NodeConfigRepositoryShape,
} from '@deployer/node-state'

import {
    SwarmBootPolicyService,
    SwarmBootstrap,
    SwarmCluster,
    SwarmElectionConfigService,
    SwarmFleet,
    SwarmHostHooksService,
    SwarmJoinConfigService,
    SwarmJoinGrant,
    SwarmLayer,
    SwarmLeadership,
    SwarmLifecycle,
    SwarmParticipation,
    SwarmParticipationDefaultsService,
    type SwarmLifecycleShape,
} from '@deployer/swarm'

import { EnvModule, EnvService } from '../../../config/env/env.module'
import { CoreDockerModule } from '../docker/docker.module'
import { MeshNodeModule } from '../mesh-node/mesh-node.module'
import { NodeStateModule } from '../node-state/node-state.module'

/**
 * Whether the DEPLOYMENT owns every platform service (compose / operator).
 *
 * True for the plain `dev` profile, where all of `MANAGED_*_ENABLED` are `true`:
 * no supervisor registers, nothing is scheduled onto a cluster, and founding one
 * would mutate the developer's Docker engine for no purpose.
 *
 * Read from the SAME `splitManagedEnv` source the supervisors use, so this can
 * never disagree with them about who owns what.
 */
function isFullyDeploymentManaged(env: EnvService): boolean {
    const managed = splitManagedEnv(env)
    return (
        managed.traefik.enabled &&
        managed.redis.enabled &&
        managed.localDb.enabled
    )
}

export class SwarmCoreModule extends createModuleContext({
    // NodeStateModule supplies NodeConfigRepository + ClusterNodeRepository
    // (pure LOCAL SQLite reads — available before setup and before any global
    // Postgres, which is why the swarm core is setup-safe).
    //
    // CoreDockerModule is IMPORTED, not merely assumed: it is @Global, but a global module's
    // providers exist in the container only once something in the app imports it. Swarm's layer
    // requires `DockerEngine`, so that something has to be here.
    imports: [NodeStateModule, CoreDockerModule, EnvModule, MeshNodeModule],
    providers: [
        // ── THE WHOLE SWARM WIRING, IN ONE ENTRY ─────────────────────────────────
        // Expanded into a holder plus one provider per service the layer builds. The
        // layer's construction requirements are `inject`ed, so they must be visible
        // HERE: the engine and both repositories come from global modules, the rest
        // are the config services below.
        SwarmLayer,

        // ── THE CONFIG THIS APP DECIDES ──────────────────────────────────────────
        {
            provide: SwarmElectionConfigService,
            inject: [EnvService],
            useFactory: (env: EnvService) => ({
                evalStableMs: env.get('SWARM_ELECTION_EVAL_STABLE_MS'),
                evalVolatileMs: env.get('SWARM_ELECTION_EVAL_VOLATILE_MS'),
                cooldownMs: env.get('SWARM_ELECTION_COOLDOWN_MS'),
                deltaMaster: env.get('SWARM_ELECTION_DELTA_MASTER'),
                heartbeatTtlMs: env.get('SWARM_HEARTBEAT_TTL_MS'),
                masterGraceMs: env.get('SWARM_MASTER_GRACE_MS'),
            }),
        },
        {
            // Joiners are handed the addresses the managers advertise (read from the
            // engine), so there is no address list to configure.
            provide: SwarmJoinConfigService,
            inject: [EnvService],
            useFactory: (env: EnvService) => ({
                quorumMax: env.get('SWARM_QUORUM_MAX'),
            }),
        },
        {
            provide: SwarmParticipationDefaultsService,
            inject: [EnvService],
            useFactory: (env: EnvService) => ({
                // ── SWARM RIDES THE MESH ─────────────────────────────────────
                // This node's mesh address, from its mesh agent — but only once the
                // kernel interface carries it: Swarm cannot bind an address the host
                // does not have. Until then the package binds loopback, and
                // re-anchors onto the mesh the first time a joiner needs it.
                meshAddress: Effect.promise(async () => {
                    const status = await nodeDoorFromEnv(env).status()
                    return status?.interfaceUp === true
                        ? status.meshAddress
                        : null
                }),
                swarmManaged: !isFullyDeploymentManaged(env),
            }),
        },
        {
            provide: SwarmBootPolicyService,
            useValue: { convergeOnBoot: true },
        },
        {
            provide: SwarmHostHooksService,
            useValue: {
                convergeOnBoot: true,
                metricsProvider: null,
                eventSink: null,
            },
        },

        // The swarm services' process-lifetime work: the boot convergence runs before
        // serving, then the election loop for the life of the context.
        serviceLifecycle(SwarmLifecycle),
    ],
    // Re-exported so an importer sees what the swarm services YIELD, not just the services: the
    // config tags travel with the adapter's exports, and a module that names a port needs them.
    exports: [
        SwarmCluster,
        SwarmFleet,
        SwarmParticipation,
        SwarmJoinGrant,
        SwarmBootstrap,
        SwarmLeadership,
        SwarmElectionConfigService,
        SwarmJoinConfigService,
        SwarmParticipationDefaultsService,
        SwarmBootPolicyService,
        SwarmHostHooksService,
    ],
}) {}
