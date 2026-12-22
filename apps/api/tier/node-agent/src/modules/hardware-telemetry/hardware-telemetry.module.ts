import { Effect } from 'effect'

import { apiServiceUrl } from '@deployer/env'
import { createModuleContext, serviceLifecycle } from '@deployer/nest-effect'
import { nodeAgentVersion } from '@deployer/node-agent-container'
import { DEFAULT_ORGANIZATION_ID } from '@deployer/shared/core/modules/tenant/tenant-context'

import { AgentLocalModule } from '../../local/agent-local.module'
import { AgentStore } from '../../local/agent-store/agent-store'
import { NodeIdentity } from '../mesh/services/node-identity.service'
import { NodeState } from '../node/services/node-state/node-state.service'

import { HardwareTelemetryCollector } from './hardware-telemetry.collector'
import {
    HardwareTelemetryIdentity,
    HardwareTelemetryPublisher,
} from './hardware-telemetry.publisher'
import {
    createAuthenticatedNodeTelemetryTransport,
    HardwareTelemetryTransport,
} from './hardware-telemetry.transport'
import {
    HARDWARE_TELEMETRY_INTERVAL_MS,
    type HardwareTelemetryIdentityValue,
} from './hardware-telemetry.types'

const stateWithDeps = (
    nodeState: NodeState['Service'],
    store: AgentStore['Service'],
    identity: NodeIdentity['Service']
) =>
    nodeState
        .state()
        .pipe(
            Effect.provideService(AgentStore, store),
            Effect.provideService(NodeIdentity, identity)
        )

/**
 * Node hardware/telemetry collector + publisher (H09 F2).
 *
 * Imports `AgentLocalModule` for NodeState/AgentStore/NodeIdentity. Register
 * this module in `NodeAgentServiceModule`'s imports (snippet in the H09
 * integration report); the lifecycle loop publishes immediately and every
 * `HARDWARE_TELEMETRY_INTERVAL_MS` (5 minutes) using the node's platform
 * secret to sign the `aud: fleet` system-actor claim.
 */
export class HardwareTelemetryModule extends createModuleContext({
    imports: [AgentLocalModule],
    providers: [
        {
            provide: HardwareTelemetryCollector,
            useFactory: () => new HardwareTelemetryCollector.live(),
        },
        {
            provide: HardwareTelemetryIdentity,
            inject: [NodeState, AgentStore, NodeIdentity],
            useFactory: (
                nodeState: NodeState['Service'],
                store: AgentStore['Service'],
                identity: NodeIdentity['Service']
            ) => ({
                resolve: () =>
                    stateWithDeps(nodeState, store, identity).pipe(
                        Effect.map(
                            (state): HardwareTelemetryIdentityValue | null => {
                                const nodeId = state.config?.nodeId
                                if (nodeId === null || nodeId === undefined) {
                                    return null
                                }
                                return {
                                    nodeId,
                                    organizationId: DEFAULT_ORGANIZATION_ID,
                                    agentVersion:
                                        nodeAgentVersion() || 'undeclared',
                                    endpoint: apiServiceUrl('fleet'),
                                }
                            }
                        ),
                        Effect.catch(() => Effect.succeed(null))
                    ),
            }),
        },
        {
            provide: HardwareTelemetryTransport,
            inject: [NodeState, AgentStore, NodeIdentity],
            useFactory: (
                nodeState: NodeState['Service'],
                store: AgentStore['Service'],
                identity: NodeIdentity['Service']
            ) =>
                createAuthenticatedNodeTelemetryTransport({
                    getSecret: () =>
                        stateWithDeps(nodeState, store, identity).pipe(
                            Effect.map(
                                (state) => state.config?.platformSecret ?? null
                            ),
                            Effect.catch(() => Effect.succeed(null))
                        ),
                }),
        },
        {
            provide: HardwareTelemetryPublisher,
            useFactory: () =>
                new HardwareTelemetryPublisher.live({
                    intervalMs: HARDWARE_TELEMETRY_INTERVAL_MS,
                }),
        },
        serviceLifecycle(HardwareTelemetryPublisher),
    ],
    exports: [
        HardwareTelemetryCollector,
        HardwareTelemetryIdentity,
        HardwareTelemetryPublisher,
    ],
}) {}
