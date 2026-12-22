import { oc } from '@orpc/contract'
import { openapi } from '@orpc/openapi'

import { standard, standardDomainErrorContracts } from '@deployer/orpc-utils'

import {
    nodeTelemetryIngestInputSchema,
    nodeTelemetryIngestReceiptSchema,
    nodeTelemetryNodeIdParamsSchema,
    nodeTelemetryReadSchema,
    nodeTelemetryRecentSchema,
    nodeTelemetrySnapshotsQuerySchema,
} from './schemas'

const ingestOps = standard.zod(
    nodeTelemetryIngestReceiptSchema,
    'nodeTelemetryIngest'
)
const readOps = standard.zod(nodeTelemetryReadSchema, 'nodeTelemetryRead')
const recentOps = standard.zod(nodeTelemetryRecentSchema, 'nodeTelemetryRecent')

/** Service-to-service ingest: authenticated by a signed system-actor claim, never a session. */
export const nodeTelemetryIngestContract = ingestOps
    .create()
    .path('/ingest')
    .input((b) => b.body(nodeTelemetryIngestInputSchema))
    .output(nodeTelemetryIngestReceiptSchema)
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

/** Latest inventory snapshot for one node, with explicit availability/staleness. */
export const nodeTelemetryInventoryContract = readOps
    .read()
    .path('/{nodeId}')
    .input((b) => b.params(nodeTelemetryNodeIdParamsSchema))
    .output(nodeTelemetryReadSchema)
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

/** Recent snapshots for one node, newest first. */
export const nodeTelemetrySnapshotsContract = recentOps
    .list()
    .path('/{nodeId}/snapshots')
    .input((b) =>
        b
            .params(nodeTelemetryNodeIdParamsSchema)
            .query(nodeTelemetrySnapshotsQuerySchema)
    )
    .output(nodeTelemetryRecentSchema)
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

/** The fleet service's node hardware/telemetry procedures. */
export const nodeTelemetryContract = oc
    .meta(openapi({ tags: ['Node telemetry'], prefix: '/node-telemetry' }))
    .router({
        ingest: nodeTelemetryIngestContract,
        inventory: nodeTelemetryInventoryContract,
        snapshots: nodeTelemetrySnapshotsContract,
    })

export type NodeTelemetryContract = typeof nodeTelemetryContract
