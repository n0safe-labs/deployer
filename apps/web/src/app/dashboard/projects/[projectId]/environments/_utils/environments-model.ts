import type { Deployment, projectEnvironmentSchema } from '@deployer/contracts-entities'

import type { z } from 'zod/v4'

export type ProjectEnvironment = z.infer<typeof projectEnvironmentSchema>
export type EnvironmentRules = ProjectEnvironment['rules']

/** The status row `getAllEnvironmentStatuses` returns, and nothing more. */
export interface EnvironmentStatusRow {
    environmentId: string
    status: ProjectEnvironment['status']
    servicesCount: number
    healthyServicesCount: number
}

/** A `service_environments` link row, as the list contract returns it. */
export interface EnvironmentLinkRow {
    serviceId: string
    environmentId: string
    isEnabled: boolean
}

export interface LedgerCoverage {
    enabled: number
    services: number
}

export interface LedgerRow {
    environment: ProjectEnvironment
    status?: EnvironmentStatusRow
    coverage: LedgerCoverage
    /** Only set when a deployment was recorded under this environment's name. */
    lastDeploy: Deployment | null
}

const RULE_FIELDS = [
    { key: 'autoDeployEnabled', label: 'Auto-deploy on push' },
    { key: 'deploymentStrategy', label: 'Deployment strategy' },
    { key: 'healthGate', label: 'Health gate' },
    { key: 'startupMode', label: 'Startup mode' },
    { key: 'replicas.min', label: 'Replicas (min)' },
    { key: 'replicas.max', label: 'Replicas (max)' },
    { key: 'trafficPolicy.maxErrorRatePercent', label: 'Max error rate (%)' },
    { key: 'trafficPolicy.maxLatencyMs', label: 'Max latency (ms)' },
    {
        key: 'trafficPolicy.allowCrossRegionFailover',
        label: 'Cross-region failover',
    },
    { key: 'profiles', label: 'Service profiles' },
] as const

export type RuleFieldKey = (typeof RULE_FIELDS)[number]['key']

/** One value per rule field, in the order the editor renders them. */
export function ruleValues(
    rules: EnvironmentRules
): { key: RuleFieldKey; label: string; value: string }[] {
    return RULE_FIELDS.map(({ key, label }) => ({
        key,
        label,
        value: readRule(rules, key),
    }))
}

function readRule(rules: EnvironmentRules, key: RuleFieldKey): string {
    switch (key) {
        case 'autoDeployEnabled':
            return rules.autoDeployEnabled ? 'on' : 'off'
        case 'deploymentStrategy':
            return rules.deploymentStrategy
        case 'healthGate':
            return rules.healthGate
        case 'startupMode':
            return rules.startupMode
        case 'replicas.min':
            return String(rules.replicas.min)
        case 'replicas.max':
            return String(rules.replicas.max)
        case 'trafficPolicy.maxErrorRatePercent':
            return String(rules.trafficPolicy.maxErrorRatePercent)
        case 'trafficPolicy.maxLatencyMs':
            return String(rules.trafficPolicy.maxLatencyMs)
        case 'trafficPolicy.allowCrossRegionFailover':
            return rules.trafficPolicy.allowCrossRegionFailover ? 'on' : 'off'
        case 'profiles':
            return rules.profiles.length === 0 ? '—' : rules.profiles.join(', ')
    }
}

export interface RuleDiffRow {
    key: RuleFieldKey
    label: string
    base: string
    target: string
    changed: boolean
}

/** Field-by-field rules diff between the two environments of a `?vs=` pair. */
export function rulesDiff(
    base: EnvironmentRules,
    target: EnvironmentRules
): RuleDiffRow[] {
    return ruleValues(base).map((entry, index) => {
        const other = ruleValues(target)[index]
        return {
            key: entry.key,
            label: entry.label,
            base: entry.value,
            target: other?.value ?? '—',
            changed: entry.value !== (other?.value ?? '—'),
        }
    })
}

export interface RulesIssues {
    min?: string
    max?: string
    errorRate?: string
    latency?: string
}

/**
 * The two cross-field rules the API does not state (`wave-4/07 §3`):
 * canary and blue-green need two replicas, and a percentage is 0–100.
 */
export function validateRules(rules: EnvironmentRules): RulesIssues {
    const issues: RulesIssues = {}
    const { min, max } = rules.replicas
    if (!Number.isInteger(min) || min < 0) {
        issues.min = 'Minimum replicas is a whole number, 0 or more'
    } else if (min > max) {
        issues.min = 'Minimum cannot exceed the maximum'
    }
    if (!Number.isInteger(max) || max < 0) {
        issues.max = 'Maximum replicas is a whole number, 0 or more'
    } else if (
        (rules.deploymentStrategy === 'canary' ||
            rules.deploymentStrategy === 'blue-green') &&
        max < 2
    ) {
        issues.max = 'Canary and blue-green need at least 2 replicas'
    }
    const errorRate = rules.trafficPolicy.maxErrorRatePercent
    if (!Number.isFinite(errorRate) || errorRate < 0 || errorRate > 100) {
        issues.errorRate = 'Between 0 and 100'
    }
    const latency = rules.trafficPolicy.maxLatencyMs
    if (!Number.isFinite(latency) || latency < 0) {
        issues.latency = '0 or more milliseconds'
    }
    return issues
}

/** The latest deployment recorded under this environment's name, if any. */
export function lastDeployFor(
    environment: ProjectEnvironment,
    deployments: readonly Deployment[]
): Deployment | null {
    // `deployments.environment` is the legacy name enum: a custom environment
    // is recorded as `staging`, so only a name that exists in that enum can be
    // attributed. Anything else reads "never" rather than a neighbour's run.
    return (
        deployments.find(
            (deployment) => deployment.environment === environment.name
        ) ?? null
    )
}

export function buildLedgerRows(
    environments: readonly ProjectEnvironment[],
    statuses: readonly EnvironmentStatusRow[],
    links: readonly EnvironmentLinkRow[],
    servicesCount: number,
    deployments: readonly Deployment[]
): LedgerRow[] {
    const statusById = new Map(
        statuses.map((status) => [status.environmentId, status])
    )
    return environments.map((environment) => ({
        environment,
        status: statusById.get(environment.id),
        coverage: {
            enabled: links.filter(
                (link) =>
                    link.environmentId === environment.id && link.isEnabled
            ).length,
            services: servicesCount,
        },
        lastDeploy: lastDeployFor(environment, deployments),
    }))
}

/**
 * `healthy · 6/7`, or `—` while paused: the API zeroes the healthy count for a
 * paused environment, so its health is unknown rather than bad.
 */
export function healthCounts(
    status: EnvironmentStatusRow | undefined,
    isActive: boolean
): { word: string | null; counts: string } {
    if (!isActive) return { word: 'paused', counts: '—' }
    if (!status) return { word: null, counts: '—' }
    const counts = `${String(status.healthyServicesCount)}/${String(status.servicesCount)}`
    return { word: status.status, counts }
}
