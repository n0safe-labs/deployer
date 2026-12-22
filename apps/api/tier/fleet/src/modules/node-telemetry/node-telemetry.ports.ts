import { Context, Effect } from 'effect'

import type {
    NodeTelemetryIngestInput,
    NodeTelemetryIngestReceipt,
    NodeTelemetryRead,
    NodeTelemetryRecent,
} from '@deployer/fleet-contracts/modules/node-telemetry/schemas'
import type {
    NodeTelemetryIngestInsert,
    NodeTelemetryIngestRow,
    NodeTelemetrySnapshotInsert,
    NodeTelemetrySnapshotRow,
} from '@deployer/schema/global/fleet/node-telemetry'

import type {
    FleetConflict,
    FleetInvalid,
    FleetNotFound,
    FleetUnauthorized,
    FleetUpstreamFailed,
} from '@/core/fleet.errors'

import type { FleetDatabasePort } from '../fleet/repositories/fleet.repository'

/** The verified system-actor claim fields the ingest service reads (never the payload). */
export type NodeTelemetryAgentActor = {
    readonly source: string
    readonly deliveryId: string | null
    readonly subject: string | null
    readonly aud: string
}

export type NodeTelemetryFreshnessResult = {
    readonly availability: 'inventory' | 'unknown'
    readonly freshness: 'fresh' | 'stale' | 'unknown'
    readonly staleReason: string | null
}

export type NodeTelemetryNodeRecord = {
    readonly nodeId: string
    readonly status: 'active' | 'suspect' | 'draining' | 'revoked'
}

export type NodeTelemetryRepositoryShape = {
    readonly findNodeByNodeId: (
        nodeId: string
    ) => Effect.Effect<
        NodeTelemetryNodeRecord | null,
        unknown,
        FleetDatabasePort
    >
    readonly findSnapshotByIdempotencyKey: (
        organizationId: string,
        idempotencyKey: string
    ) => Effect.Effect<
        NodeTelemetrySnapshotRow | null,
        unknown,
        FleetDatabasePort
    >
    readonly findLatestSnapshot: (
        organizationId: string,
        nodeId: string
    ) => Effect.Effect<
        NodeTelemetrySnapshotRow | null,
        unknown,
        FleetDatabasePort
    >
    readonly listSnapshots: (
        organizationId: string,
        nodeId: string,
        limit: number
    ) => Effect.Effect<
        readonly NodeTelemetrySnapshotRow[],
        unknown,
        FleetDatabasePort
    >
    readonly existsSnapshotOutsideOrganization: (
        organizationId: string,
        nodeId: string
    ) => Effect.Effect<boolean, unknown, FleetDatabasePort>
    readonly insertSnapshot: (
        values: NodeTelemetrySnapshotInsert
    ) => Effect.Effect<
        NodeTelemetrySnapshotRow | null,
        unknown,
        FleetDatabasePort
    >
    readonly insertIngest: (
        values: NodeTelemetryIngestInsert
    ) => Effect.Effect<NodeTelemetryIngestRow, unknown, FleetDatabasePort>
}

export class NodeTelemetryRepository extends Context.Service<
    NodeTelemetryRepository,
    NodeTelemetryRepositoryShape
>()('fleet/NodeTelemetryRepository') {}

export type NodeTelemetryServiceShape = {
    readonly ingest: (
        actor: NodeTelemetryAgentActor,
        input: NodeTelemetryIngestInput
    ) => Effect.Effect<
        NodeTelemetryIngestReceipt,
        | FleetUnauthorized
        | FleetNotFound
        | FleetConflict
        | FleetInvalid
        | FleetUpstreamFailed,
        FleetDatabasePort
    >
    readonly read: (
        organizationId: string,
        nodeId: string
    ) => Effect.Effect<
        NodeTelemetryRead,
        FleetInvalid | FleetNotFound | FleetUpstreamFailed,
        FleetDatabasePort
    >
    readonly snapshots: (
        organizationId: string,
        nodeId: string,
        limit?: number
    ) => Effect.Effect<
        NodeTelemetryRecent,
        FleetInvalid | FleetNotFound | FleetUpstreamFailed,
        FleetDatabasePort
    >
}

export class NodeTelemetryService extends Context.Service<
    NodeTelemetryService,
    NodeTelemetryServiceShape
>()('fleet/NodeTelemetryService') {}
