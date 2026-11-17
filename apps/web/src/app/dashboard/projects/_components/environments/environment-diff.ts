import type {
    ProjectEnvironment,
    ProjectServiceRow,
    ServiceEnvLink,
} from './types'

/**
 * Pure diffs behind the compare page and the promotion dry run.
 *
 * Only what the API returns is diffable: per-environment rules come from the
 * environment entity and membership from the service×environment link rows.
 * Environments carry no variables column, so a variables layer cannot be
 * reconstructed here — the compare page says so instead of guessing.
 */

export type EnvironmentRules = ProjectEnvironment['rules']

const RULE_LABELS: Record<string, string> = {
    autoDeployEnabled: 'Auto-deploy on push',
    deploymentStrategy: 'Deployment strategy',
    healthGate: 'Health gate',
    startupMode: 'Startup mode',
    'replicas.min': 'Replicas (min)',
    'replicas.max': 'Replicas (max)',
    'trafficPolicy.maxErrorRatePercent': 'Max error rate (%)',
    'trafficPolicy.maxLatencyMs': 'Max latency (ms)',
    'trafficPolicy.allowCrossRegionFailover': 'Cross-region failover',
    profiles: 'Service profiles',
}

const flatten = (value: unknown, prefix = ''): [string, string][] => {
    if (value !== null && typeof value === 'object' && !Array.isArray(value)) {
        return Object.entries(value).flatMap(([key, nested]) =>
            flatten(nested, prefix ? `${prefix}.${key}` : key)
        )
    }
    if (Array.isArray(value)) {
        return [[prefix, value.length === 0 ? '—' : value.join(', ')]]
    }
    return [[prefix, String(value)]]
}

export interface RuleDiffRow {
    key: string
    label: string
    from: string
    to: string
    changed: boolean
}

/** Field-by-field rules diff. `from` is the current side, `to` is the incoming side. */
export function diffRules(
    from: EnvironmentRules,
    to: EnvironmentRules
): RuleDiffRow[] {
    const before = new Map(flatten(from))
    const after = new Map(flatten(to))
    const keys = [...new Set([...before.keys(), ...after.keys()])]
    return keys.map((key) => {
        const fromValue = before.get(key) ?? '—'
        const toValue = after.get(key) ?? '—'
        const row: RuleDiffRow = {
            key,
            label: RULE_LABELS[key] ?? key,
            from: fromValue,
            to: toValue,
            changed: fromValue !== toValue,
        }
        return row
    })
}

export interface MembershipDiffRow {
    serviceId: string
    name: string
    inFrom: boolean
    inTo: boolean
}

export const isEnabledIn = (
    links: readonly ServiceEnvLink[],
    serviceId: string,
    environmentId: string
): boolean =>
    links.some(
        (link) =>
            link.serviceId === serviceId &&
            link.environmentId === environmentId &&
            link.isEnabled
    )

/** Which services are enabled in which of the two environments (union only). */
export function diffMembership(
    services: readonly ProjectServiceRow[],
    links: readonly ServiceEnvLink[],
    fromEnvironmentId: string,
    toEnvironmentId: string
): MembershipDiffRow[] {
    return services
        .map((service) => ({
            serviceId: service.id,
            name: service.name,
            inFrom: isEnabledIn(links, service.id, fromEnvironmentId),
            inTo: isEnabledIn(links, service.id, toEnvironmentId),
        }))
        .filter((row) => row.inFrom || row.inTo)
}
