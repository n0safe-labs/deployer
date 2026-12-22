import { Context, Effect } from 'effect'

import {
    bffNodeTelemetryContract,
    type NodeTelemetryIngestInput,
    type NodeTelemetryIngestReceipt,
    type NodeTelemetryRead,
    type NodeTelemetryRecent,
} from '@deployer/bff-contracts/modules/node-telemetry/node-telemetry'
import { nodeTelemetryContract as fleetNodeTelemetryContract } from '@deployer/fleet-contracts/modules/node-telemetry/contracts'

import {
    NodeTelemetryClientsPort,
    NodeTelemetryIngestForwarder,
    type NodeTelemetryForwardActor,
} from './node-telemetry.port'

export type NodeTelemetryServiceShape = {
    readonly inventory: (
        nodeId: string
    ) => Effect.Effect<NodeTelemetryRead, unknown, NodeTelemetryClientsPort>
    readonly snapshots: (
        nodeId: string,
        limit?: number
    ) => Effect.Effect<NodeTelemetryRecent, unknown, NodeTelemetryClientsPort>
    readonly ingest: (
        actor: NodeTelemetryForwardActor,
        input: NodeTelemetryIngestInput
    ) => Effect.Effect<
        NodeTelemetryIngestReceipt,
        unknown,
        NodeTelemetryIngestForwarder
    >
}

/** Screen-shaped BFF facade over fleet's node telemetry contract. */
export class NodeTelemetryServiceImpl implements NodeTelemetryServiceShape {
    inventory(
        nodeId: string
    ): Effect.Effect<NodeTelemetryRead, unknown, NodeTelemetryClientsPort> {
        return Effect.gen(function* () {
            const clients = yield* NodeTelemetryClientsPort
            const fleet = clients.effectFor('fleet', fleetNodeTelemetryContract)
            return yield* fleet.inventory({ params: { nodeId } })
        })
    }

    snapshots(
        nodeId: string,
        limit = 20
    ): Effect.Effect<NodeTelemetryRecent, unknown, NodeTelemetryClientsPort> {
        return Effect.gen(function* () {
            const clients = yield* NodeTelemetryClientsPort
            const fleet = clients.effectFor('fleet', fleetNodeTelemetryContract)
            return yield* fleet.snapshots({
                params: { nodeId },
                query: { limit },
            })
        })
    }

    ingest(
        actor: NodeTelemetryForwardActor,
        input: NodeTelemetryIngestInput
    ): Effect.Effect<
        NodeTelemetryIngestReceipt,
        unknown,
        NodeTelemetryIngestForwarder
    > {
        return Effect.gen(function* () {
            const forwarder = yield* NodeTelemetryIngestForwarder
            return yield* forwarder.ingest(actor, input)
        })
    }
}

export class NodeTelemetryService extends Context.Service<
    NodeTelemetryService,
    NodeTelemetryServiceShape
>()('bff/NodeTelemetryService') {
    static readonly live = NodeTelemetryServiceImpl
}

// Keep the BFF contract referenced for consumers that want its route pair.
export { bffNodeTelemetryContract }
