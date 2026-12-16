import { createHash } from 'node:crypto'

import { eq, or, sql, type SQL } from 'drizzle-orm'

import type {
    RuntimeLogLevel,
    RuntimeLogStream,
} from '@deployer/runtime-contracts'
import type { ParsedLogSearchQuery } from '@deployer/runtime-contracts/modules/logs'
import { runtimeLogs } from '@deployer/schema/global/runtime/logs'
import { redactSecrets } from '@deployer/shared/core/modules/secrets/scan'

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
    /** The real fleet node identity that collected the line; null when unknown. */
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
    /** Real node identity from the runtime mesh holder; absent/blank stores null. */
    readonly nodeId?: string | null
}): ParsedRuntimeLog[] {
    const nodeId =
        typeof input.nodeId === 'string' && input.nodeId.trim() !== ''
            ? input.nodeId.trim()
            : null
    return input.text
        .split(/\r?\n/)
        .map((line) => line.replace(/\r$/, ''))
        .filter((line) => line.trim() !== '')
        .map((line) => {
            const { at, text } = timestampOf(line, input.now)
            // The fingerprint is the raw line's identity, so a replayed read
            // deduplicates even after masking; only the stored text is redacted.
            const raw = text.trimEnd()
            const message = redactSecrets(raw).text
            return {
                fingerprint: runtimeLogFingerprint(input.container.id, at, raw),
                containerId: input.container.id,
                containerName: input.container.name,
                nodeId,
                serviceId: input.container.serviceId,
                projectId: input.container.projectId,
                deploymentId: input.container.deploymentId,
                environment: input.container.environment,
                stream: input.stream,
                level: runtimeLogLevelOf(raw),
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

function escapeLogSearchLike(value: string): string {
    return value.replace(/[\\%_]/g, '\\$&')
}

/**
 * SQL conditions for the explorer's structured search, one per term/filter,
 * all AND-ed by the caller with the authorization boundary and other filters.
 * Terms are escaped `ILIKE` (negative terms `NOT ILIKE`); field filters are
 * equality predicates, except container which matches id or name
 * case-insensitively. Kept here so repository.explore and the pure matcher
 * share one parsed grammar.
 */
export function runtimeLogSearchConditions(
    parsed: ParsedLogSearchQuery
): SQL[] {
    const conditions: SQL[] = []
    for (const term of parsed.terms) {
        const pattern = `%${escapeLogSearchLike(term.value)}%`
        conditions.push(
            term.negated
                ? sql`${runtimeLogs.message} NOT ILIKE ${pattern}`
                : sql`${runtimeLogs.message} ILIKE ${pattern}`
        )
    }
    for (const filter of parsed.filters) {
        switch (filter.field) {
            case 'level':
                conditions.push(eq(runtimeLogs.level, filter.value))
                break
            case 'stream':
                conditions.push(eq(runtimeLogs.stream, filter.value))
                break
            case 'environment':
                conditions.push(eq(runtimeLogs.environment, filter.value))
                break
            case 'deployment':
                conditions.push(eq(runtimeLogs.deploymentId, filter.value))
                break
            case 'project':
                conditions.push(eq(runtimeLogs.projectId, filter.value))
                break
            case 'container': {
                const wanted = filter.value.toLowerCase()
                conditions.push(
                    or(
                        eq(sql`lower(${runtimeLogs.containerId})`, wanted),
                        eq(sql`lower(${runtimeLogs.containerName})`, wanted)
                    ) ?? sql`false`
                )
                break
            }
        }
    }
    return conditions
}

export const RUNTIME_LOG_RETENTION_DAYS = 7
/** Hard row cap across the store; the collector deletes the oldest beyond it. */
export const RUNTIME_LOG_MAX_ROWS = 200_000
export const RUNTIME_LOG_COLLECT_INTERVAL_MS = 5_000
/** The bounded tail per container per tick; a burst is picked up on the next tick. */
export const RUNTIME_LOG_TAIL = 500

/**
 * The hard safety bounds, independent of the stored policy.
 *
 * A policy row is operator input; these bounds are the product minimum. A row
 * outside them is reported as a configuration error and the effective window
 * falls back to the last known good/default values, so a typo cannot delete the
 * whole store or disable pruning forever.
 */
export const RUNTIME_LOG_RETENTION_MIN_DAYS = 7
export const RUNTIME_LOG_RETENTION_MAX_DAYS = 3_650
export const RUNTIME_LOG_MIN_ROWS = 10_000
export const RUNTIME_LOG_MAX_ROWS_LIMIT = 5_000_000

/** The environment fallbacks used only when a `runtime_logs` policy row is absent. */
export const RUNTIME_LOG_RETENTION_DAYS_ENV = 'RUNTIME_LOG_RETENTION_DAYS'
export const RUNTIME_LOG_MAX_ROWS_ENV = 'RUNTIME_LOG_MAX_ROWS'

/** The policy row fields the resolver needs; the repository's row is structurally wider. */
export type StoredRuntimeLogPolicy = {
    readonly enabled: boolean
    readonly retentionDays: number
    readonly maxRows: number | null
}

/** Where the effective runtime-log window came from. */
export type RuntimeLogRetentionSource = 'policy' | 'environment' | 'default'

/** The effective runtime-log retention: parsed values plus why they are what they are. */
export type RuntimeLogRetentionPolicy = {
    /** False parks pruning without deleting the configured window. */
    readonly enabled: boolean
    /** The effective day window, always inside the hard bounds. */
    readonly days: number
    /** The effective hard row bound, always inside the hard bounds. */
    readonly maxRows: number
    readonly source: RuntimeLogRetentionSource
    /** Why a stored/environment value was unusable, or null when it was accepted. */
    readonly configurationError: string | null
}

function wholeNumber(raw: unknown): number | null {
    if (typeof raw === 'number') {
        return Number.isSafeInteger(raw) ? raw : null
    }
    if (typeof raw !== 'string' || !/^-?\d+$/.test(raw.trim())) return null
    const value = Number(raw.trim())
    return Number.isSafeInteger(value) ? value : null
}

function parseDays(raw: unknown): number | null {
    const value = wholeNumber(raw)
    if (value === null) return null
    if (
        value < RUNTIME_LOG_RETENTION_MIN_DAYS ||
        value > RUNTIME_LOG_RETENTION_MAX_DAYS
    ) {
        return null
    }
    return value
}

function parseRows(raw: unknown): number | null {
    const value = wholeNumber(raw)
    if (value === null) return null
    if (value < RUNTIME_LOG_MIN_ROWS || value > RUNTIME_LOG_MAX_ROWS_LIMIT) {
        return null
    }
    return value
}

function environmentPolicy(
    env: Readonly<Record<string, string | undefined>>,
    configurationError: string | null
): RuntimeLogRetentionPolicy {
    const rawDays = env[RUNTIME_LOG_RETENTION_DAYS_ENV]
    const rawRows = env[RUNTIME_LOG_MAX_ROWS_ENV]
    const days =
        rawDays === undefined ? RUNTIME_LOG_RETENTION_DAYS : parseDays(rawDays)
    const rows =
        rawRows === undefined ? RUNTIME_LOG_MAX_ROWS : parseRows(rawRows)
    const problems: string[] = []
    if (days === null) {
        problems.push(
            `${RUNTIME_LOG_RETENTION_DAYS_ENV} must be a whole number between ${String(RUNTIME_LOG_RETENTION_MIN_DAYS)} and ${String(RUNTIME_LOG_RETENTION_MAX_DAYS)}.`
        )
    }
    if (rows === null) {
        problems.push(
            `${RUNTIME_LOG_MAX_ROWS_ENV} must be a whole number between ${String(RUNTIME_LOG_MIN_ROWS)} and ${String(RUNTIME_LOG_MAX_ROWS_LIMIT)}.`
        )
    }
    const source: RuntimeLogRetentionSource =
        rawDays === undefined && rawRows === undefined
            ? 'default'
            : 'environment'
    return {
        enabled: true,
        days: days ?? RUNTIME_LOG_RETENTION_DAYS,
        maxRows: rows ?? RUNTIME_LOG_MAX_ROWS,
        source,
        configurationError:
            configurationError ??
            (problems.length === 0 ? null : problems.join(' ')),
    }
}

/**
 * Resolve the effective runtime-log retention.
 *
 * A stored row wins; the environment is the fallback only when the row is
 * absent. An invalid stored row does NOT silently become the new window: its
 * values are replaced with the fallback, and `configurationError` names the
 * field so the caller can log it once and the next valid read can recover.
 */
export function resolveRuntimeLogRetention(
    policy: StoredRuntimeLogPolicy | null,
    env: Readonly<Record<string, string | undefined>> = process.env
): RuntimeLogRetentionPolicy {
    if (policy === null) return environmentPolicy(env, null)

    const days = parseDays(policy.retentionDays)
    const rows =
        policy.maxRows === null
            ? (parseRows(env[RUNTIME_LOG_MAX_ROWS_ENV]) ?? RUNTIME_LOG_MAX_ROWS)
            : parseRows(policy.maxRows)
    if (days === null || rows === null) {
        const problems: string[] = []
        if (days === null) {
            problems.push(
                `retention_policies.runtime_logs.retention_days must be a whole number between ${String(RUNTIME_LOG_RETENTION_MIN_DAYS)} and ${String(RUNTIME_LOG_RETENTION_MAX_DAYS)}.`
            )
        }
        if (rows === null) {
            problems.push(
                `retention_policies.runtime_logs.max_rows must be a whole number between ${String(RUNTIME_LOG_MIN_ROWS)} and ${String(RUNTIME_LOG_MAX_ROWS_LIMIT)}.`
            )
        }
        const fallback = environmentPolicy(env, problems.join(' '))
        return {
            ...fallback,
            enabled: policy.enabled,
            source: 'policy',
        }
    }

    return {
        enabled: policy.enabled,
        days,
        maxRows: rows,
        source: 'policy',
        configurationError: null,
    }
}

/** The cutoff for a specific day window, used when the caller already resolved a policy. */
export function runtimeLogRetentionCutoffFor(now: Date, days: number): Date {
    return new Date(now.getTime() - days * 24 * 60 * 60 * 1000)
}

/**
 * Retention cutoff; exported so the read side reports the same window the collector keeps.
 *
 * Kept with its original signature for callers that have no resolved policy (tests,
 * a boot-time probe). The live collector/read path resolves the stored row first and
 * calls {@link runtimeLogRetentionCutoffFor}.
 */
export function runtimeLogRetentionCutoff(now: Date): Date {
    return runtimeLogRetentionCutoffFor(
        now,
        resolveRuntimeLogRetention(null, process.env).days
    )
}
