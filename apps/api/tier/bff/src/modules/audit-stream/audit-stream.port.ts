import { Context, Effect } from 'effect'

import type {
    DatabasePort,
    StorageFailure,
} from '@deployer/shared/core/modules/database/storage'

import type {
    AuditSiemAttemptStatus,
    AuditSiemConfig,
    AuditSiemKind,
    AuditSiemRetryPolicy,
    AuditSiemSource,
} from './audit-stream.rules'

/** Public read model of a sink. No credential field exists here. */
export type AuditSiemSinkRecord = {
    readonly id: string
    readonly organizationId: string | null
    readonly name: string
    readonly kind: AuditSiemKind
    readonly endpoint: string
    readonly config: AuditSiemConfig
    readonly sources: readonly AuditSiemSource[]
    readonly actionPrefixes: readonly string[]
    readonly resourceTypePrefixes: readonly string[]
    readonly hasCredential: boolean
    readonly enabled: boolean
    readonly retryPolicy: AuditSiemRetryPolicy
    readonly batchSize: number
    readonly lastTestAt: Date | null
    readonly lastTestStatus: 'ok' | 'failed' | null
    readonly lastTestError: string | null
    readonly createdBy: string | null
    readonly updatedBy: string | null
    readonly rowVersion: number
    readonly createdAt: Date
    readonly updatedAt: Date
}

/** Internal credential read, used only by the worker/connection test. */
export type AuditSiemSinkCredentialRecord = AuditSiemSinkRecord & {
    readonly credential: string | null
}

export type AuditSiemCheckpointRecord = {
    readonly sinkId: string
    readonly source: AuditSiemSource
    readonly lastDeliveredId: number
    readonly lastDeliveredAt: Date | null
    readonly leaseOwner: string | null
    readonly leaseExpiresAt: Date | null
    readonly nextAttemptAt: Date
    readonly consecutiveFailures: number
    readonly lastAttemptAt: Date | null
    readonly lastAttemptStatus: AuditSiemAttemptStatus | null
    readonly lastHttpStatus: number | null
    readonly lastError: string | null
    readonly createdAt: Date
    readonly updatedAt: Date
}

export type AuditSiemDeliveryRecord = {
    readonly id: string
    readonly sinkId: string
    readonly source: AuditSiemSource
    readonly batchKey: string
    readonly firstEventId: number
    readonly lastEventId: number
    readonly eventCount: number
    readonly attempt: number
    readonly status: AuditSiemAttemptStatus
    readonly httpStatus: number | null
    readonly error: string | null
    readonly startedAt: Date
    readonly finishedAt: Date
    readonly deliveredAt: Date | null
    readonly createdAt: Date
}

export type AuditSiemNewSink = {
    readonly organizationId: string | null
    readonly name: string
    readonly kind: AuditSiemKind
    readonly endpoint: string
    readonly config: AuditSiemConfig
    readonly sources: readonly AuditSiemSource[]
    readonly actionPrefixes: readonly string[]
    readonly resourceTypePrefixes: readonly string[]
    readonly credential: string | null
    readonly retryPolicy: AuditSiemRetryPolicy
    readonly batchSize: number
    readonly createdBy: string | null
    readonly now: Date
}

export type AuditSiemSinkPatch = {
    readonly name?: string
    readonly endpoint?: string
    readonly config?: AuditSiemConfig
    readonly sources?: readonly AuditSiemSource[]
    readonly actionPrefixes?: readonly string[]
    readonly resourceTypePrefixes?: readonly string[]
    readonly retryPolicy?: AuditSiemRetryPolicy
    readonly batchSize?: number
    readonly resetTest?: boolean
    readonly updatedBy: string
}

export type AuditSiemNewDelivery = {
    readonly source: AuditSiemSource
    readonly batchKey: string
    readonly firstEventId: number
    readonly lastEventId: number
    readonly eventCount: number
    readonly attempt: number
    readonly status: AuditSiemAttemptStatus
    readonly httpStatus: number | null
    readonly error: string | null
    readonly startedAt: Date
    readonly finishedAt: Date
    readonly deliveredAt: Date | null
}

export type AuditSiemVisibility = {
    readonly superAdmin: boolean
    readonly organizationIds: readonly string[]
    readonly kind?: AuditSiemKind
    readonly enabled?: boolean
}

export type AuditSiemClaim = {
    readonly sink: AuditSiemSinkRecord
    readonly checkpoint: AuditSiemCheckpointRecord
}

export type AuditSiemRepositoryShape = {
    readonly listSinks: (
        visibility: AuditSiemVisibility
    ) => Effect.Effect<
        readonly AuditSiemSinkRecord[],
        StorageFailure,
        DatabasePort
    >
    readonly findSinkById: (
        id: string
    ) => Effect.Effect<AuditSiemSinkRecord | null, StorageFailure, DatabasePort>
    readonly findSinkCredentialById: (
        id: string
    ) => Effect.Effect<
        AuditSiemSinkCredentialRecord | null,
        StorageFailure,
        DatabasePort
    >
    readonly findSinkByName: (
        organizationId: string | null,
        name: string,
        excludeId?: string
    ) => Effect.Effect<AuditSiemSinkRecord | null, StorageFailure, DatabasePort>
    readonly insertSink: (
        input: AuditSiemNewSink
    ) => Effect.Effect<AuditSiemSinkRecord, StorageFailure, DatabasePort>
    readonly updateSink: (input: {
        readonly id: string
        readonly expectedRowVersion: number
        readonly patch: AuditSiemSinkPatch
    }) => Effect.Effect<
        AuditSiemSinkRecord | null,
        StorageFailure,
        DatabasePort
    >
    readonly setSinkEnabled: (input: {
        readonly id: string
        readonly enabled: boolean
        readonly expectedRowVersion: number
        readonly updatedBy: string
        readonly now: Date
    }) => Effect.Effect<
        AuditSiemSinkRecord | null,
        StorageFailure,
        DatabasePort
    >
    readonly deleteSink: (input: {
        readonly id: string
        readonly expectedRowVersion: number
    }) => Effect.Effect<boolean, StorageFailure, DatabasePort>
    readonly setSinkTestResult: (input: {
        readonly id: string
        readonly expectedRowVersion: number
        readonly status: 'ok' | 'failed'
        readonly testedAt: Date
        readonly error: string | null
        readonly updatedBy: string
    }) => Effect.Effect<
        AuditSiemSinkRecord | null,
        StorageFailure,
        DatabasePort
    >
    readonly rotateSinkCredential: (input: {
        readonly id: string
        readonly expectedRowVersion: number
        readonly credential: string
        readonly updatedBy: string
        readonly now: Date
    }) => Effect.Effect<
        AuditSiemSinkRecord | null,
        StorageFailure,
        DatabasePort
    >
    readonly ensureCheckpoints: (
        sinkId: string,
        sources: readonly AuditSiemSource[],
        now: Date
    ) => Effect.Effect<void, StorageFailure, DatabasePort>
    readonly listCheckpoints: (
        sinkId: string
    ) => Effect.Effect<
        readonly AuditSiemCheckpointRecord[],
        StorageFailure,
        DatabasePort
    >
    readonly claimDueCheckpoint: (input: {
        readonly now: Date
        readonly leaseOwner: string
        readonly leaseExpiresAt: Date
    }) => Effect.Effect<AuditSiemClaim | null, StorageFailure, DatabasePort>
    readonly idleCheckpoint: (input: {
        readonly sinkId: string
        readonly source: AuditSiemSource
        readonly leaseOwner: string
        readonly nextAttemptAt: Date
        readonly now: Date
    }) => Effect.Effect<boolean, StorageFailure, DatabasePort>
    readonly advanceCheckpointWithoutDelivery: (input: {
        readonly sinkId: string
        readonly source: AuditSiemSource
        readonly leaseOwner: string
        readonly expectedLastDeliveredId: number
        readonly lastDeliveredId: number
        readonly nextAttemptAt: Date
        readonly now: Date
    }) => Effect.Effect<boolean, StorageFailure, DatabasePort>
    readonly completeCheckpointSuccess: (input: {
        readonly sinkId: string
        readonly source: AuditSiemSource
        readonly leaseOwner: string
        readonly expectedLastDeliveredId: number
        readonly lastDeliveredId: number
        readonly attempt: number
        readonly httpStatus: number | null
        readonly deliveredAt: Date
        readonly delivery: AuditSiemNewDelivery
        readonly now: Date
    }) => Effect.Effect<boolean, StorageFailure, DatabasePort>
    readonly recordCheckpointFailure: (input: {
        readonly sinkId: string
        readonly source: AuditSiemSource
        readonly leaseOwner: string
        readonly expectedLastDeliveredId: number
        readonly consecutiveFailures: number
        readonly nextAttemptAt: Date
        readonly lastAttemptAt: Date
        readonly lastHttpStatus: number | null
        readonly lastError: string
        readonly delivery: AuditSiemNewDelivery
        readonly now: Date
    }) => Effect.Effect<boolean, StorageFailure, DatabasePort>
    readonly listDeliveries: (input: {
        readonly sinkId: string
        readonly source?: AuditSiemSource
        readonly limit: number
    }) => Effect.Effect<
        readonly AuditSiemDeliveryRecord[],
        StorageFailure,
        DatabasePort
    >
}

export class AuditSiemRepository extends Context.Service<
    AuditSiemRepository,
    AuditSiemRepositoryShape
>()('bff/AuditSiemRepository') {}

/** One normalized, already-redacted audit event ready for export. */
export type AuditSiemEvent = {
    readonly id: number
    readonly source: AuditSiemSource
    readonly eventId: string
    readonly occurredAt: string
    readonly action: string
    readonly actorId: string | null
    readonly actorLabel: string | null
    readonly resourceType: string
    readonly resourceId: string | null
    readonly projectId: string | null
    readonly serviceId: string | null
    readonly summary: string | null
    readonly metadata: Record<string, unknown>
    readonly ip: string | null
    readonly userAgent: string | null
    readonly correlationId: string | null
    readonly requestId: string | null
    readonly traceparent: string | null
    readonly hash: string | null
}

export type AuditSiemEventBatchInput = {
    readonly sink: AuditSiemSinkRecord
    readonly source: AuditSiemSource
    readonly afterId: number
    readonly limit: number
}

export type AuditSiemLatestEventIdInput = {
    readonly source: AuditSiemSource
    readonly organizationId: string | null
}

export type AuditSiemEventSourceShape = {
    readonly readBatch: (
        input: AuditSiemEventBatchInput
    ) => Effect.Effect<readonly AuditSiemEvent[], StorageFailure, DatabasePort>
    readonly latestEventId: (
        input: AuditSiemLatestEventIdInput
    ) => Effect.Effect<number, StorageFailure, DatabasePort>
}

export class AuditSiemEventSource extends Context.Service<
    AuditSiemEventSource,
    AuditSiemEventSourceShape
>()('bff/AuditSiemEventSource') {}

/** Outbound wire request handed to the transport port. */
export type AuditSiemOutboundRequest =
    | {
          readonly kind: 'http'
          readonly url: string
          readonly method: 'POST'
          readonly headers: Readonly<Record<string, string>>
          readonly body: string
          readonly timeoutMs: number
      }
    | {
          readonly kind: 'syslog'
          readonly host: string
          readonly port: number
          readonly tls: boolean
          readonly lines: readonly string[]
          readonly timeoutMs: number
      }

export type AuditSiemTransportFailure =
    | {
          readonly kind: 'unreachable'
          readonly reason: string
      }
    | {
          readonly kind: 'auth_failed'
          readonly statusCode: number
          readonly reason: string
      }
    | {
          readonly kind: 'http_error'
          readonly statusCode: number
          readonly reason: string
      }

export type AuditSiemTransportResult =
    | {
          readonly ok: true
          readonly statusCode: number | null
          readonly body: string | null
      }
    | ({ readonly ok: false } & AuditSiemTransportFailure)

export type AuditSiemTransportShape = {
    readonly send: (
        request: AuditSiemOutboundRequest
    ) => Effect.Effect<AuditSiemTransportResult>
}

export class AuditSiemTransport extends Context.Service<
    AuditSiemTransport,
    AuditSiemTransportShape
>()('bff/AuditSiemTransport') {}

export type AuditSiemExecutionPolicy = {
    readonly leaseMs?: number
    readonly maxClaims?: number
    readonly idlePollMs?: number
    readonly now?: () => Date
    readonly leaseOwner?: () => string
}
