import { Context, type Effect } from 'effect'

import type {
    NodeTelemetryIngestInput,
    NodeTelemetryIngestReceipt,
} from '@deployer/bff-contracts/modules/node-telemetry/node-telemetry'

import type { ServiceClientRegistry } from '@/clients/service-registry'

/** The typed fleet client used for reads; bound to the one BFF registry. */
export class NodeTelemetryClientsPort extends Context.Service<
    NodeTelemetryClientsPort,
    Pick<ServiceClientRegistry, 'effectFor'>
>()('bff/NodeTelemetryClientsPort') {}

export type NodeTelemetryForwardActor = {
    readonly source: string
    readonly deliveryId: string | null
    readonly subject: string | null
}

/** Service-to-service ingest forwarding with a re-signed `aud: fleet` system-actor claim. */
export type NodeTelemetryIngestForwarderShape = {
    readonly ingest: (
        actor: NodeTelemetryForwardActor,
        input: NodeTelemetryIngestInput
    ) => Effect.Effect<NodeTelemetryIngestReceipt, unknown>
}

export class NodeTelemetryIngestForwarder extends Context.Service<
    NodeTelemetryIngestForwarder,
    NodeTelemetryIngestForwarderShape
>()('bff/NodeTelemetryIngestForwarder') {}
