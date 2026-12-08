import { createHash } from 'node:crypto'

import type {
    RuntimeLogLevel,
    RuntimeLogStream,
} from '@deployer/runtime-contracts'

/** The container metadata a persisted line carries; all of it is a deployer label. */
export type RuntimeLogContainer = {
    readonly id: string
    readonly name: string
    readonly serviceId: string | null
    readonly projectId: string | null
    readonly deploymentId: string | null
    readonly environment: string | null
}

export type ParsedRuntimeLog = {
    readonly fingerprint: string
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

const TIMESTAMP_PREFIX =
    /^(\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d+)?Z)\s(.*)$/s

/** Same rule the live log view uses: an error word is an error, a warning word a warning. */
export function runtimeLogLevelOf(message: string): RuntimeLogLevel {
    if (/\b(error|fatal|panic)\b/i.test(message)) return 'error'
    if (/\b(warn|warning)\b/i.test(message)) return 'warn'
    return 'info'
}

function timestampOf(line: string, fallback: Date): { at: Date; text: string } {
    const match = TIMESTAMP_PREFIX.exec(line)
    if (match === null) return { at: fallback, text: line }
    const parsed = new Date(match[1] ?? '')
    return Number.isNaN(parsed.getTime())
        ? { at: fallback, text: line }
        : { at: parsed, text: match[2] ?? '' }
}

/** A line's identity across overlapping reads: container, engine timestamp and text. */
export function runtimeLogFingerprint(
    containerId: string,
    occurredAt: Date,
    message: string
): string {
    return createHash('sha256')
        .update(
            `${containerId}\u0000${occurredAt.toISOString()}\u0000${message}`
        )
        .digest('hex')
}

/**
 * Parse one engine read (already demultiplexed by the Docker layer) into rows.
 *
 * The engine's RFC 3339 prefix is the event time; a line without one is stamped
 * with `now`, which is the read time. Blank lines are not log lines.
 */
export function parseRuntimeLogLines(input: {
    readonly text: string
    readonly container: RuntimeLogContainer
    readonly stream: RuntimeLogStream
    readonly now: Date
}): ParsedRuntimeLog[] {
    return input.text
        .split(/\r?\n/)
        .map((line) => line.replace(/\r$/, ''))
        .filter((line) => line.trim() !== '')
        .map((line) => {
            const { at, text } = timestampOf(line, input.now)
            const message = text.trimEnd()
            return {
                fingerprint: runtimeLogFingerprint(
                    input.container.id,
                    at,
                    message
                ),
                containerId: input.container.id,
                containerName: input.container.name,
                serviceId: input.container.serviceId,
                projectId: input.container.projectId,
                deploymentId: input.container.deploymentId,
                environment: input.container.environment,
                stream: input.stream,
                level: runtimeLogLevelOf(message),
                message,
                occurredAt: at,
            }
        })
}

/** The label names the deployment runner writes on every managed replica. */
export const RUNTIME_LOG_LABELS = {
    serviceId: 'deployer.service_id',
    projectId: 'deployer.project_id',
    deploymentId: 'deployer.deployment_id',
    environment: 'deployer.environment',
    environmentAlias: 'deployer.env',
} as const

function label(
    labels: Readonly<Record<string, string>>,
    key: string
): string | null {
    const value = labels[key]
    return value === undefined || value.trim() === '' ? null : value.trim()
}

/** Read the deployer labels of one engine container, defaulting nothing. */
export function runtimeLogContainerOf(container: {
    readonly Id: string
    readonly Names?: readonly string[] | undefined
    readonly Labels?: Readonly<Record<string, string>> | undefined
}): RuntimeLogContainer {
    const labels = container.Labels ?? {}
    return {
        id: container.Id,
        name:
            (container.Names?.[0] ?? container.Id)
                .replace(/^\//, '')
                .split('.')[0] ?? container.Id,
        serviceId: label(labels, RUNTIME_LOG_LABELS.serviceId),
        projectId: label(labels, RUNTIME_LOG_LABELS.projectId),
        deploymentId: label(labels, RUNTIME_LOG_LABELS.deploymentId),
        environment:
            label(labels, RUNTIME_LOG_LABELS.environment) ??
            label(labels, RUNTIME_LOG_LABELS.environmentAlias),
    }
}

/** True when the container is a deployment-managed replica the store should follow. */
export function isManagedRuntimeContainer(container: {
    readonly Labels?: Readonly<Record<string, string>> | undefined
}): boolean {
    const labels = container.Labels ?? {}
    return (
        labels[RUNTIME_LOG_LABELS.serviceId] !== undefined ||
        labels[RUNTIME_LOG_LABELS.deploymentId] !== undefined
    )
}

/**
 * The query predicate the repository applies in SQL, as a pure function.
 *
 * Service is mandatory. Container selection accepts the engine id or the name the
 * operator sees. `before` is exclusive (paging backwards), `since`/`until` are
 * inclusive. Search is a literal, case-insensitive substring.
 */
export function matchesRuntimeLogQuery(
    line: Pick<
        ParsedRuntimeLog,
        | 'serviceId'
        | 'deploymentId'
        | 'environment'
        | 'containerId'
        | 'containerName'
        | 'level'
        | 'message'
        | 'occurredAt'
    >,
    query: {
        readonly serviceId: string
        readonly deploymentId?: string | undefined
        readonly environment?: string | undefined
        readonly containers?: readonly string[] | undefined
        readonly levels?: readonly RuntimeLogLevel[] | undefined
        readonly search?: string | undefined
        readonly since?: Date | undefined
        readonly until?: Date | undefined
        readonly before?: Date | undefined
    }
): boolean {
    if (line.serviceId !== query.serviceId) return false
    if (
        query.deploymentId !== undefined &&
        line.deploymentId !== query.deploymentId
    ) {
        return false
    }
    if (
        query.environment !== undefined &&
        line.environment !== query.environment
    ) {
        return false
    }
    if (query.containers !== undefined && query.containers.length > 0) {
        const wanted = new Set(
            query.containers.map((value) => value.toLowerCase())
        )
        if (
            !wanted.has(line.containerId.toLowerCase()) &&
            !wanted.has(line.containerName.toLowerCase())
        ) {
            return false
        }
    }
    if (query.levels !== undefined && !query.levels.includes(line.level)) {
        return false
    }
    if (
        query.search !== undefined &&
        !line.message.toLowerCase().includes(query.search.toLowerCase())
    ) {
        return false
    }
    const at = line.occurredAt.getTime()
    if (query.since !== undefined && at < query.since.getTime()) return false
    if (query.until !== undefined && at > query.until.getTime()) return false
    if (query.before !== undefined && at >= query.before.getTime()) return false
    return true
}

export const RUNTIME_LOG_RETENTION_DAYS = 7
/** Hard row cap across the store; the collector deletes the oldest beyond it. */
export const RUNTIME_LOG_MAX_ROWS = 200_000
export const RUNTIME_LOG_COLLECT_INTERVAL_MS = 5_000
/** The bounded tail per container per tick; a burst is picked up on the next tick. */
export const RUNTIME_LOG_TAIL = 500

/** Retention cutoff; exported so the read side reports the same window the collector keeps. */
export function runtimeLogRetentionCutoff(now: Date): Date {
    return new Date(
        now.getTime() - RUNTIME_LOG_RETENTION_DAYS * 24 * 60 * 60 * 1000
    )
}
