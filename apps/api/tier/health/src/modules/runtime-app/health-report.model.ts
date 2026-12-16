import z from 'zod/v4'

import {
    runtimeHealthComponentSchema,
    runtimeHealthDependencySchema,
    runtimeHealthHistoryPageSchema,
    runtimeHealthReadinessSchema,
    runtimeHealthReportInputSchema,
    runtimeHealthReportSchema,
    runtimeHealthHistoryQuerySchema,
    type WorkloadAssertionClaims,
} from '@deployer/runtime-app-contracts'
import type { RuntimeHealthReportRow } from '@deployer/schema/global/health/health'

export type RuntimeHealthComponent = z.infer<
    typeof runtimeHealthComponentSchema
>
export type RuntimeHealthDependency = z.infer<
    typeof runtimeHealthDependencySchema
>
export type RuntimeHealthLiveness = z.infer<
    typeof runtimeHealthComponentSchema
>['liveness']
export type RuntimeHealthReadiness = z.infer<
    typeof runtimeHealthReadinessSchema
>
export type RuntimeHealthTransition = 'first' | 'changed' | 'unchanged'
export type RuntimeHealthReportInput = z.infer<
    typeof runtimeHealthReportInputSchema
>
export type RuntimeHealthReport = z.infer<typeof runtimeHealthReportSchema>
export type RuntimeHealthHistoryQueryInput = z.input<
    typeof runtimeHealthHistoryQuerySchema
>
export type RuntimeHealthHistoryPage = z.infer<
    typeof runtimeHealthHistoryPageSchema
>

export type HealthReportCursor = {
    readonly receivedAt: Date
    readonly id: string
}

export type HealthReportProbeRow = {
    readonly status: 'healthy' | 'unhealthy' | 'unknown' | 'starting'
    readonly checkedAt: Date
}

export type HealthReportSummary = {
    readonly liveness: RuntimeHealthLiveness
    readonly readiness: RuntimeHealthReadiness
    readonly dependencies: RuntimeHealthDependency[]
}

const CURSOR_PREFIX = 'hrep_'

/** Opaque newest-first keyset cursor: `hrep_<base64url([receivedAtIso, id])>`. */
export function encodeHealthReportCursor(receivedAt: Date, id: string): string {
    const payload = Buffer.from(
        JSON.stringify([receivedAt.toISOString(), id]),
        'utf8'
    ).toString('base64url')
    return `${CURSOR_PREFIX}${payload}`
}

/** Decode a cursor; any malformed input returns null so the service can fail 400. */
export function decodeHealthReportCursor(
    cursor: string
): HealthReportCursor | null {
    if (!cursor.startsWith(CURSOR_PREFIX)) return null
    const payload = cursor.slice(CURSOR_PREFIX.length)
    if (payload.length === 0 || !/^[A-Za-z0-9_-]+$/.test(payload)) return null
    try {
        const decoded = JSON.parse(
            Buffer.from(payload, 'base64url').toString('utf8')
        ) as unknown
        if (!Array.isArray(decoded) || decoded.length !== 2) return null
        const [receivedAtIso, id] = decoded as unknown[]
        if (typeof receivedAtIso !== 'string' || typeof id !== 'string') {
            return null
        }
        if (id.trim().length === 0) return null
        const receivedAt = new Date(receivedAtIso)
        if (Number.isNaN(receivedAt.getTime())) return null
        if (receivedAt.toISOString() !== receivedAtIso) return null
        return { receivedAt, id }
    } catch {
        return null
    }
}

/** Derive liveness, readiness and deduplicated dependencies from components. */
export function summarizeHealthReport(input: {
    readonly runner: string
    readonly reportedAt?: string | undefined
    readonly components: readonly RuntimeHealthComponent[]
    readonly details?: Record<string, unknown> | undefined
}): HealthReportSummary {
    const components = input.components
    const liveness: RuntimeHealthLiveness =
        components.length > 0 &&
        components.every((component) => component.liveness === 'alive')
            ? 'alive'
            : components.some((component) => component.liveness === 'dead')
              ? 'dead'
              : 'unknown'

    // Last occurrence wins, while the Map keeps the first-seen key order.
    const dependencyMap = new Map<string, RuntimeHealthDependency>()
    for (const component of components) {
        for (const dependency of component.dependencies ?? []) {
            dependencyMap.set(dependency.name, dependency)
        }
    }
    const dependencies = [...dependencyMap.values()].map((dependency) => ({
        name: dependency.name,
        status: dependency.status,
        ...(dependency.details === undefined
            ? {}
            : { details: dependency.details }),
    }))

    if (components.length === 0) {
        return { liveness, readiness: 'unknown', dependencies }
    }

    const readiness: RuntimeHealthReadiness =
        components.some((component) => component.readiness === 'not_ready') ||
        dependencies.some((dependency) => dependency.status === 'unhealthy')
            ? 'not_ready'
            : components.some(
                    (component) =>
                        component.readiness === 'degraded' ||
                        component.readiness === 'unknown'
                ) ||
                dependencies.some(
                    (dependency) => dependency.status === 'unknown'
                )
              ? 'degraded'
              : 'ready'

    return { liveness, readiness, dependencies }
}

/** Classify a readiness observation against the previous report's readiness. */
export function nextTransition(
    previousReadiness: RuntimeHealthReadiness | null,
    readiness: RuntimeHealthReadiness
): {
    readonly transition: RuntimeHealthTransition
    readonly previousReadiness: RuntimeHealthReadiness | null
} {
    if (previousReadiness === null) {
        return { transition: 'first', previousReadiness }
    }
    return {
        transition: previousReadiness === readiness ? 'unchanged' : 'changed',
        previousReadiness,
    }
}

function isRecord(value: unknown): value is Record<string, unknown> {
    return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function parseArray<T>(schema: z.ZodType<T>, value: unknown): readonly T[] {
    if (!Array.isArray(value)) return []
    const parsed: T[] = []
    for (const item of value) {
        const result = schema.safeParse(item)
        if (result.success) parsed.push(result.data)
    }
    return parsed
}

/** Map one stored row to the frozen contract report shape. */
export function toRuntimeHealthReport(
    row: RuntimeHealthReportRow
): RuntimeHealthReport {
    return runtimeHealthReportSchema.parse({
        id: row.id,
        serviceId: row.serviceId,
        deploymentId: row.deploymentId,
        environment: row.environment,
        environmentId: row.environmentId ?? null,
        runner: row.runner,
        liveness: row.liveness,
        readiness: row.readiness,
        transition: row.transition,
        previousReadiness: row.previousReadiness ?? null,
        components: parseArray(runtimeHealthComponentSchema, row.components),
        dependencies: parseArray(
            runtimeHealthDependencySchema,
            row.dependencies
        ),
        details: isRecord(row.details) ? row.details : null,
        reportedAt: row.reportedAt.toISOString(),
        receivedAt: row.receivedAt.toISOString(),
    })
}

function probeState(
    status: HealthReportProbeRow['status']
): RuntimeHealthReadiness {
    switch (status) {
        case 'healthy':
            return 'ready'
        case 'unhealthy':
            return 'not_ready'
        case 'unknown':
        case 'starting':
            return 'unknown'
    }
}

/** Build the honest history page: report first, then probe, else unknown. */
export function toHealthHistoryPage(input: {
    readonly claims: WorkloadAssertionClaims
    readonly reports: readonly RuntimeHealthReportRow[]
    readonly latestProbeRow: HealthReportProbeRow | null
    readonly query: {
        readonly limit: number
        readonly cursor?: string | undefined
    }
    readonly now: Date
}): RuntimeHealthHistoryPage {
    const limit = input.query.limit
    const truncated = input.reports.length > limit
    const pageRows = input.reports.slice(0, limit)
    const reports = pageRows.map(toRuntimeHealthReport)
    const lastRow = pageRows[pageRows.length - 1]
    const nextCursor =
        truncated && lastRow !== undefined
            ? encodeHealthReportCursor(lastRow.receivedAt, lastRow.id)
            : null
    const latestReport = reports[0] ?? null
    const latestProbe =
        input.latestProbeRow === null
            ? {
                  status: 'unknown' as const,
                  checkedAt: null,
                  source: 'none' as const,
              }
            : {
                  status: input.latestProbeRow.status,
                  checkedAt: input.latestProbeRow.checkedAt.toISOString(),
                  source: 'probe' as const,
              }
    const source =
        latestReport !== null
            ? ('report' as const)
            : input.latestProbeRow !== null
              ? ('probe' as const)
              : ('none' as const)
    const state: RuntimeHealthReadiness =
        latestReport !== null
            ? latestReport.readiness
            : input.latestProbeRow !== null
              ? probeState(input.latestProbeRow.status)
              : 'unknown'

    return runtimeHealthHistoryPageSchema.parse({
        serviceId: input.claims.serviceId,
        deploymentId: input.claims.deploymentId,
        environment: input.claims.environment,
        state,
        source,
        latestReport,
        latestProbe,
        reports,
        nextCursor,
        truncated,
        generatedAt: input.now.toISOString(),
    })
}
