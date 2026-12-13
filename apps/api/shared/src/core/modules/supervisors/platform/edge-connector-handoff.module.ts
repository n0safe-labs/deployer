/**
 * EdgeConnectorHandoffModule — the ONE supervisor fleet contributes.
 *
 * ── WHY FLEET STILL HAS A SUPERVISOR ──────────────────────────────────────
 * In the compose-managed dev stack, compose owns the `edge-connector` process
 * and fleet owns the handoff volume (`deployer-edge-connector-spec`). The edge
 * connector supervisor is what writes the connector spec into that volume;
 * moving it to the orchestrator would leave the compose connector idle because
 * the orchestrator neither mounts the volume nor sees the handoff directory.
 *
 * This module therefore registers ONLY the edge connector, and only when
 * `MANAGED_EDGE_CONNECTOR_HANDOFF_DIR` is set. In a swarm stack the variable is
 * unset, the registration is deactivated, and the orchestrator's
 * `SupervisorsPlatformModule` owns the swarm connector. One process owns the
 * handoff; one process owns the swarm service.
 */
import { DockerEngine, type DockerEngineShape } from '@deployer/docker'
import { createGlobalModule } from '@deployer/nest-effect'

import { EnvModule, EnvService } from '../../../../config/env/env.module'
import { CoreDockerModule } from '../../docker/docker.module'
import {
    EdgeProviderRegistry,
    type EdgeProviderRegistryShape,
} from '../../edge/edge-provider.registry'
import { CoreEdgeModule } from '../../edge/edge.module'
import { deactivatedSupervisor } from '../../managed-services'
import {
    ClusterSettings,
    type ClusterSettingsShape,
} from '../../mesh-node/cluster-settings/cluster-settings'
import { CorePlatformIngressModule } from '../../platform-ingress/platform-ingress.module'
import {
    IngressLanesService,
    type IngressLanesServiceShape,
} from '../../platform-ingress/services/ingress-lanes/ingress-lanes.service'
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

import { makeEdgeConnectorRegistration } from './edge-connector/edge-connector.supervisor'

const EDGE_CONNECTOR_SUPERVISORS = Symbol('EDGE_CONNECTOR_SUPERVISORS')

export const EdgeConnectorHandoffModule = createGlobalModule({
    imports: [
        CoreDockerModule,
        CorePlatformIngressModule,
        CoreEdgeModule,
        CoreReachabilityModule,
        EnvModule,
    ],
    providers: supervisorProviders({
        token: EDGE_CONNECTOR_SUPERVISORS,
        inject: [
            DockerEngine,
            EnvService,
            SupervisorEventBus,
            IngressLanesService,
            ClusterSettings,
            NodeNetworkConfigRepository,
            EdgeProviderRegistry,
            PublicEdgeService,
        ],
        build: (
            engine: DockerEngineShape,
            env: EnvService,
            bus: SupervisorEventBusFacade,
            lanes: IngressLanesServiceShape,
            settings: ClusterSettingsShape,
            nodeConfigs: NodeNetworkConfigRepositoryShape,
            edges: EdgeProviderRegistryShape,
            edge: PublicEdgeServiceShape
        ) => {
            const registration = makeEdgeConnectorRegistration({
                engine,
                env,
                lanes,
                settings,
                nodeConfigs,
                edges,
                edge,
                bus,
            })
            const handoff = process.env.MANAGED_EDGE_CONNECTOR_HANDOFF_DIR
            return [
                handoff === undefined || handoff === ''
                    ? deactivatedSupervisor(registration)
                    : registration,
            ]
        },
    }),
})
