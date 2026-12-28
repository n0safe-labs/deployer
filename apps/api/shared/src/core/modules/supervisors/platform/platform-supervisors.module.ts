/**
 * SupervisorsPlatformModule — registers the PLATFORM supervisors.
 *
 * All supervisor definitions live under `supervisors/` (folder layout); each is a `make…Registration`
 * function that builds the Effect `Supervisor` from its spec and decides whether it registers:
 *   - platform/traefik.supervisor.ts          → Traefik ingress (every node)
 *   - platform/edge-connector.supervisor.ts   → the public edge's connector (any tunnel provider)
 *   - platform/managed-web.supervisor.ts      → managed web app
 *   - platform/redis.supervisor.ts            → Redis (API-supervised)
 *   - platform/swarm-app-wiring.supervisor.ts → keeps this container on the swarm overlay
 *   - node-agent/node-agent.supervisor.ts     → the node's mesh agent as a swarm GLOBAL service (opt-in,
 *                                               `NODE_AGENT_SWARM_MODE=true`; default is the host container)
 *
 * There is no failover proxy and no WireGuard sidecar any more: the node's mesh agent owns the loopback
 * door (which falls back to the API/web when Traefik does not answer) and the WireGuard interface — see
 * docs/edge-mesh-architecture.md.
 *
 * These consume the platform HELPER services (hostname, ingress lanes, app-instance, platform-config)
 * provided by CorePlatformIngressModule — the helpers stay in platform-ingress/services (one-way
 * dependency: platform helps → supervisors use).
 */

import { DockerEngine, type DockerEngineShape } from '@deployer/docker'
import { createGlobalModule } from '@deployer/nest-effect'
import { platformSecretRingOf } from '@deployer/node-state'

import { EnvModule, EnvService } from '../../../../config/env/env.module'
import { CoreDockerModule } from '../../docker/docker.module'
import {
    EdgeProviderRegistry,
    type EdgeProviderRegistryShape,
} from '../../edge/edge-provider.registry'
import { CoreEdgeModule } from '../../edge/edge.module'
import {
    ManagedServices,
    ManagedServicesModule,
    deactivatedSupervisor,
    selectManagedSupervisor,
    type ManagedServicesShape,
} from '../../managed-services'
import {
    ClusterSettings,
    type ClusterSettingsShape,
} from '../../mesh-node/cluster-settings/cluster-settings'
import {
    NodeConfigSnapshot,
    type NodeConfigSnapshotShape,
} from '../../node-state/node-config.snapshot'
import {
    NodeSecretsProjectionReader,
    projectionPurposeRing,
} from '../../node-state/node-secrets-projection'
import { derivePurposeKeyRing } from '../../node-state/purpose-keys'
import { CorePlatformIngressModule } from '../../platform-ingress/platform-ingress.module'
import {
    AppInstanceService,
    type AppInstanceServiceShape,
} from '../../platform-ingress/services/app-instance.service'
import { HostnameService } from '../../platform-ingress/services/hostname/hostname.service'
import {
    IngressLanesService,
    type IngressLanesServiceShape,
} from '../../platform-ingress/services/ingress-lanes/ingress-lanes.service'
import {
    PlatformConfigService,
    type PlatformConfigServiceShape,
} from '../../platform-ingress/services/platform-config.service'
import {
    PlatformWebTargetService,
    type PlatformWebTargetServiceShape,
} from '../../platform-ingress/services/platform-web-target/platform-web-target.service'
import { CoreReachabilityModule } from '../../reachability/core-reachability.module'
import {
    NodeNetworkConfigRepository,
    type NodeNetworkConfigRepositoryShape,
} from '../../reachability/repositories/node-network-config.repository'
import {
    PublicEdgeService,
    type PublicEdgeServiceShape,
} from '../../reachability/services/public-edge.service'
import {
    supervisorProviders,
    SupervisorEventBus,
    type SupervisorEventBusFacade,
} from '../../supervision/index'
import { makeNodeAgentSwarmRegistration } from '../node-agent/node-agent.supervisor'

import { makeEdgeConnectorRegistration } from './edge-connector/edge-connector.supervisor'
import { makeManagedWebRegistration } from './managed-web/managed-web.supervisor'
import { makeRedisRegistration } from './redis/redis.supervisor'
import { makeSwarmAppWiringRegistration } from './swarm-app-wiring/swarm-app-wiring.supervisor'
import { makeTraefikRegistration } from './traefik/traefik.supervisor'

const PLATFORM_SUPERVISORS = Symbol('PLATFORM_SUPERVISORS')

export const SupervisorsPlatformModule = createGlobalModule({
    imports: [
        CoreDockerModule,
        CorePlatformIngressModule,
        CoreEdgeModule,
        CoreReachabilityModule,
        EnvModule,
        ManagedServicesModule,
    ],
    providers: supervisorProviders({
        token: PLATFORM_SUPERVISORS,
        inject: [
            DockerEngine,
            EnvService,
            ManagedServices,
            SupervisorEventBus,
            HostnameService,
            IngressLanesService,
            ClusterSettings,
            PlatformWebTargetService,
            EdgeProviderRegistry,
            PlatformConfigService,
            AppInstanceService,
            PublicEdgeService,
            NodeNetworkConfigRepository,
            NodeConfigSnapshot,
            NodeSecretsProjectionReader,
        ],
        build: (
            engine: DockerEngineShape,
            env: EnvService,
            managed: ManagedServicesShape,
            bus: SupervisorEventBusFacade,
            hostnameService: HostnameService,
            lanes: IngressLanesServiceShape,
            settings: ClusterSettingsShape,
            webTarget: PlatformWebTargetServiceShape,
            edges: EdgeProviderRegistryShape,
            platformConfig: PlatformConfigServiceShape,
            appInstances: AppInstanceServiceShape,
            edge: PublicEdgeServiceShape,
            nodeConfigs: NodeNetworkConfigRepositoryShape,
            nodeConfig: NodeConfigSnapshotShape,
            projectionReader: NodeSecretsProjectionReader
        ) => {
            const ingressSecret = (): string | null => {
                const projection = projectionReader.currentProjection()
                if (projection !== null) {
                    return (
                        projectionPurposeRing(projection, 'ingress')?.current ??
                        null
                    )
                }
                const root = platformSecretRingOf(nodeConfig.current())
                return root === null
                    ? null
                    : derivePurposeKeyRing(root, 'ingress').current
            }
            const traefik = makeTraefikRegistration({
                engine,
                hostnameService,
                env,
                managed,
                lanes,
                settings,
                webTarget,
                platformConfig,
                edges,
                bus,
                ingressSecret,
            }).registration

            return [
                selectManagedSupervisor(managed, 'traefik', {
                    deployment: deactivatedSupervisor(traefik),
                    platform: traefik,
                }),
                makeManagedWebRegistration({
                    engine,
                    env,
                    hostnameService,
                    platformConfig,
                    appInstances,
                    bus,
                }),
                makeRedisRegistration({ engine, env, managed, bus })
                    .registration,
                makeSwarmAppWiringRegistration({ engine, env, bus }),
                makeEdgeConnectorRegistration({
                    engine,
                    env,
                    lanes,
                    settings,
                    nodeConfigs,
                    edges,
                    edge,
                    bus,
                }),
                makeNodeAgentSwarmRegistration({ engine, env, bus })
                    .registration,
            ]
        },
    }),
})
