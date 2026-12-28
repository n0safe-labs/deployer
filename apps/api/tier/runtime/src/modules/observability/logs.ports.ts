import { Context, Effect } from 'effect'

import type { StorageFailure } from '@deployer/shared/core/modules/database/storage'

import type { LogsExplorerQuery } from '@deployer/runtime-contracts/modules/logs'
import type {
    RuntimeLogLevel,
    RuntimeLogsQuery,
    RuntimeLogStream,
} from '@deployer/runtime-contracts/modules/observability/index'

import type {
    ParsedRuntimeLog,
    RuntimeLogRetentionPolicy,
    StoredRuntimeLogPolicy,
} from './logs.parse'

/** One stored line, with `occurredAt` as a Date rather than the wire's ISO string. */
export type RuntimeLogRecord = {
    readonly id: string
    readonly containerId: string
    readonly containerName: string
    readonly serviceId: string | null
    readonly projectId: string | null
    readonly deploymentId: string | null
    readonly environment: string | null
    readonly stream: RuntimeLogStream
    readonly level: RuntimeLogLevel
    readonly message: string
    readonly occurredAt: Date
}

export type RuntimeLogsPageRecord = {
    readonly lines: readonly RuntimeLogRecord[]
    readonly truncated: boolean
}

/**
 * The persisted log store as the collector and the read side see it.
 *
 * A tag, not the Drizzle class: specs provide an in-memory fake and the module
 * binds the real repository once. The collector uses `latestByContainer`,
 * `insertLogs` and `prune`; the read side only uses `page`.
 */
export type RuntimeLogsRepositoryShape = {
    readonly page: (
        query: RuntimeLogsQuery
    ) => Effect.Effect<RuntimeLogsPageRecord, StorageFailure>
    readonly explore: (
        query: LogsExplorerQuery
    ) => Effect.Effect<RuntimeLogsPageRecord, StorageFailure>
    readonly latestByContainer: (
        containerIds: readonly string[]
    ) => Effect.Effect<ReadonlyMap<string, Date>, StorageFailure>
    readonly insertLogs: (
        lines: readonly ParsedRuntimeLog[]
    ) => Effect.Effect<number, StorageFailure>
    /** The stored policy row, or null when absent; a read failure fails. */
    readonly readRetentionPolicy: () => Effect.Effect<
        StoredRuntimeLogPolicy | null,
        StorageFailure
    >
    readonly prune: (
        now: Date,
        retention: RuntimeLogRetentionPolicy
    ) => Effect.Effect<void, StorageFailure>
}

export class RuntimeLogsRepositoryPort extends Context.Service<
    RuntimeLogsRepositoryPort,
    RuntimeLogsRepositoryShape
>()('runtime/RuntimeLogsRepositoryPort') {}
