import {
    runtimeAppHealthComponentSchema as runtimeHealthComponentSchema,
    runtimeAppHealthDependencySchema as runtimeHealthDependencySchema,
    runtimeAppHealthLivenessSchema as runtimeHealthLivenessSchema,
    runtimeAppHealthReadinessSchema as runtimeHealthReadinessSchema,
    runtimeAppHealthTransitionSchema as runtimeHealthTransitionSchema,
    type RuntimeAppHealthHistory,
} from '@deployer/bff-contracts/modules/runtime-app'
import type { RuntimeHealthReportRow } from '@deployer/schema/global/health/health'

/**
 * Pure mapping for the app health history screen.
 *
 * Missing reports and a missing probe stay an honest `unknown`/`none`, never a
 * healthy verdict. Corrupt jsonb entries are dropped instead of being passed
 * through to a contract that cannot type them.
 */

export type RuntimeAppHealthReport = RuntimeAppHealthHistory['reports'][number]
export type RuntimeAppHealthReportRow = RuntimeAppHealthReport & {
    readonly organizationId: string
}
export type RuntimeAppHealthProbeStatus =
    RuntimeAppHealthHistory['latestProbe']['status']

export type RuntimeAppHealthProbeRow = {
    readonly status: RuntimeAppHealthProbeStatus
    readonly checkedAt: Date | string | null
}

function isoDate(value: Date | string): string {
    return value instanceof Date
        ? value.toISOString()
        : new Date(value).toISOString()
}

function parseLiveness(value: string) {
    const parsed = runtimeHealthLivenessSchema.safeParse(value)
    return parsed.success ? parsed.data : ('unknown' as const)
}

function parseReadiness(value: string) {
    const parsed = runtimeHealthReadinessSchema.safeParse(value)
    return parsed.success ? parsed.data : ('unknown' as const)
}

function parsePreviousReadiness(value: string | null) {
    if (value === null) return null
    const parsed = runtimeHealthReadinessSchema.safeParse(value)
    return parsed.success ? parsed.data : null
}

function parseTransition(value: string) {
    const parsed = runtimeHealthTransitionSchema.safeParse(value)
    return parsed.success ? parsed.data : ('first' as const)
}

function parseDetails(value: unknown): Record<string, unknown> | null {
    if (typeof value !== 'object' || value === null || Array.isArray(value)) {
        return null
    }
    return value as Record<string, unknown>
}

export function mapHealthReportRow(
    row: RuntimeHealthReportRow
): RuntimeAppHealthReport {
    return {
        id: row.id,
        serviceId: row.serviceId,
        deploymentId: row.deploymentId,
        environment: row.environment,
        environmentId: row.environmentId,
        runner: row.runner,
        liveness: parseLiveness(row.liveness),
        readiness: parseReadiness(row.readiness),
        transition: parseTransition(row.transition),
        previousReadiness: parsePreviousReadiness(row.previousReadiness),
        components: Array.isArray(row.components)
            ? row.components.flatMap((component) => {
                  const parsed =
                      runtimeHealthComponentSchema.safeParse(component)
                  return parsed.success ? [parsed.data] : []
              })
            : [],
        dependencies: Array.isArray(row.dependencies)
            ? row.dependencies.flatMap((dependency) => {
                  const parsed =
                      runtimeHealthDependencySchema.safeParse(dependency)
                  return parsed.success ? [parsed.data] : []
              })
            : [],
        details: parseDetails(row.details),
        reportedAt: isoDate(row.reportedAt),
        receivedAt: isoDate(row.receivedAt),
    }
}

/** Defense-in-depth tenant filter; rows already come from the tenant query. */
export function filterHealthRowsForOrganization(
    rows: readonly RuntimeAppHealthReportRow[],
    organizationId: string
): RuntimeAppHealthReportRow[] {
    return rows.filter((row) => row.organizationId === organizationId)
}

export function mapProbeStatus(
    status: RuntimeAppHealthProbeStatus
): RuntimeAppHealthHistory['state'] {
    switch (status) {
        case 'healthy':
            return 'ready'
        case 'unhealthy':
            return 'not_ready'
        case 'starting':
        case 'unknown':
            return 'unknown'
    }
}

export function toHealthHistoryPage(input: {
    readonly rows: readonly RuntimeAppHealthReportRow[]
    readonly probe: RuntimeAppHealthProbeRow | null
    readonly serviceId: string
    readonly deploymentId: string
    readonly environment: string
    readonly limit: number
    readonly now: Date
}): RuntimeAppHealthHistory {
    const reports = input.rows
        .slice(0, input.limit)
        .map(({ organizationId: _organizationId, ...report }) => report)
    const latestReport = reports[0] ?? null
    const latestProbe =
        input.probe === null
            ? {
                  status: 'unknown' as const,
                  checkedAt: null,
                  source: 'none' as const,
              }
            : {
                  status: input.probe.status,
                  checkedAt:
                      input.probe.checkedAt === null
                          ? null
                          : isoDate(input.probe.checkedAt),
                  source: 'probe' as const,
              }
    const state =
        latestReport !== null
            ? latestReport.readiness
            : input.probe !== null
              ? mapProbeStatus(input.probe.status)
              : 'unknown'
    const source =
        latestReport !== null
            ? 'report'
            : input.probe !== null
              ? 'probe'
              : 'none'

    return {
        serviceId: input.serviceId,
        deploymentId: input.deploymentId,
        environment: input.environment,
        state,
        source,
        latestReport,
        latestProbe,
        reports,
        nextCursor: null,
        truncated: false,
        generatedAt: input.now.toISOString(),
    }
}
