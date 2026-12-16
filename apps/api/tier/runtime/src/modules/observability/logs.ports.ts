import { Context } from 'effect'

import type {
    LogsExplorerQuery,
    LogsStreamQuery,
} from '@deployer/runtime-contracts/modules/logs'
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
    readonly nodeId: string | null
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
 * `insertLogsNew` and `prune`; the read side only uses `page`.
 */
export type RuntimeLogsRepositoryShape = {
    readonly page: (
        query: RuntimeLogsQuery,
        signal?: AbortSignal
    ) => Promise<RuntimeLogsPageRecord>
    readonly explore: (
        query: LogsExplorerQuery,
        signal?: AbortSignal
    ) => Promise<RuntimeLogsPageRecord>
    /** Ascending keyset batch for the fleet-wide durable stream. */
    readonly streamPage: (
        query: LogsStreamQuery
    ) => Promise<readonly RuntimeLogRecord[]>
    readonly latestByContainer: (
        containerIds: readonly string[]
    ) => Promise<ReadonlyMap<string, Date>>
    readonly insertLogs: (lines: readonly ParsedRuntimeLog[]) => Promise<number>
    /** Insert with conflict-ignore and return only the lines actually persisted. */
    readonly insertLogsNew: (
        lines: readonly ParsedRuntimeLog[]
    ) => Promise<readonly ParsedRuntimeLog[]>
    /** The stored policy row, or null when absent; a read failure rejects. */
    readonly readRetentionPolicy: () => Promise<StoredRuntimeLogPolicy | null>
    readonly prune: (
        now: Date,
        retention: RuntimeLogRetentionPolicy
    ) => Promise<void>
}

export class RuntimeLogsRepositoryPort extends Context.Service<
    RuntimeLogsRepositoryPort,
    RuntimeLogsRepositoryShape
>()('runtime/RuntimeLogsRepositoryPort') {}
