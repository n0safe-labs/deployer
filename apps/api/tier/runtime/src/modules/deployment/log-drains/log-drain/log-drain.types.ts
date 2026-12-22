import type {
    LogDrainDeliveryStatus,
    LogDrainFilter,
    LogDrainKind,
    LogDrainLevel,
} from '@deployer/runtime-contracts'

/**
 * The internal shapes of the log-drain pipeline.
 *
 * These are plain values: the repository maps rows to them, the batcher filters and
 * groups them, the payload builders render them, and the dispatcher records the
 * outcome. Nothing here is persisted as-is.
 */

/** Additive source/stream filters; older rows may omit them. */
export type LogDrainRecordFilter = LogDrainFilter & {
    readonly source?: string | null
    readonly stream?: string | null
}

export type LogDrainRecord = {
    readonly id: string
    /** Null for a service/container log line whose deployment is not labelled. */
    readonly deploymentId: string | null
    readonly serviceId: string | null
    readonly projectId: string | null
    readonly serviceName: string | null
    /** Null for a service/container log line whose environment is not labelled. */
    readonly environment: string | null
    readonly level: LogDrainLevel
    readonly message: string
    readonly phase: string | null
    readonly step: string | null
    readonly stage: string | null
    readonly timestamp: Date
    /** Additive structured-log metadata (app emit lines carry these). */
    readonly source?: string | null
    readonly stream?: string | null
    readonly fields?: Readonly<Record<string, unknown>> | null
    readonly traceId?: string | null
    readonly traceparent?: string | null
    readonly organizationId?: string | null
}

export type LogDrainDestination = {
    readonly id: string
    readonly name: string
    readonly kind: LogDrainKind
    readonly url: string
    readonly enabled: boolean
    /** Decrypted custom headers. Tests may inject a row shape directly. */
    readonly headers: Readonly<Record<string, string>> | null
    /** Decrypted bearer token. */
    readonly token: string | null
    readonly filters: LogDrainRecordFilter
    readonly batchSize: number
    readonly flushIntervalMs: number
    readonly createdAt: Date
    readonly updatedAt: Date
}

export type LogDrainDeliveryRecord = {
    readonly id: string
    readonly drainId: string
    readonly status: LogDrainDeliveryStatus
    readonly batchSize: number
    readonly attempts: number
    readonly statusCode: number | null
    readonly error: string | null
    readonly firstAttemptAt: Date
    readonly lastAttemptAt: Date
    readonly deliveredAt: Date | null
    readonly createdAt: Date
}

export type LogDrainSenderResult = {
    readonly delivered: boolean
    readonly statusCode: number | null
    readonly error: string | null
}

export type LogDrainBatch = {
    readonly destination: LogDrainDestination
    readonly records: readonly LogDrainRecord[]
}
