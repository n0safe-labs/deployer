import {
    DEPLOYMENT_ENVIRONMENT_VALUES,
    DEPLOYMENT_STATUS_VALUES,
    type DeploymentEnvironment,
    type DeploymentStatus,
    type ServiceLifecycle,
} from '@deployer/contracts-common'

/**
 * Service-header evidence.
 *
 * The layout already reads the newest deployments; these helpers turn that list
 * into the three things the header states (last deploy, what can be cancelled,
 * what a rollback would restore) so the component holds no policy.
 */

export interface HeaderDeployment {
    id: string
    status?: string | null
    environment?: string | null
    createdAt?: string | Date | null
    triggeredBy?: string | null
    sourceConfig?: {
        commitSha?: string | null
        branch?: string | null
    } | null
    domainUrl?: string | null
}

const RUNNING = new Set(['pending', 'queued', 'building', 'deploying'])
const SUCCESS = new Set(['success'])
const KNOWN_STATUS = new Set<string>(DEPLOYMENT_STATUS_VALUES)

/**
 * The contract token for a run status string. The API only sends the enum, but a
 * row read through a loose field must not be handed to `Status` unchecked.
 */
export function deploymentStatusOf(
    value: string | null | undefined
): DeploymentStatus | null {
    return value !== null && value !== undefined && KNOWN_STATUS.has(value)
        ? (value as DeploymentStatus)
        : null
}

function at(value: string | Date | null | undefined): number {
    if (value === null || value === undefined) return Number.NEGATIVE_INFINITY
    const parsed = new Date(value).getTime()
    return Number.isNaN(parsed) ? Number.NEGATIVE_INFINITY : parsed
}

/** Newest row by `createdAt`; `null` for an empty list. */
export function newestDeployment<T extends HeaderDeployment>(
    rows: readonly T[]
): T | null {
    let newest: T | null = null
    for (const row of rows) {
        if (newest === null || at(row.createdAt) > at(newest.createdAt)) {
            newest = row
        }
    }
    return newest
}

/** Filter by the environment switcher; `all` keeps everything. */
export function filterByEnvironment<T extends HeaderDeployment>(
    rows: readonly T[],
    environment: string
): T[] {
    if (environment === 'all') return [...rows]
    return rows.filter((row) => row.environment === environment)
}

/** The newest deployment the cancel endpoint can still abort. */
export function cancellableDeployment<T extends HeaderDeployment>(
    rows: readonly T[]
): T | null {
    const newest = newestDeployment(rows)
    return newest !== null && RUNNING.has(newest.status ?? '') ? newest : null
}

/** True for a row whose run is still in flight. */
export function isRunningDeployment(row: HeaderDeployment): boolean {
    return RUNNING.has(row.status ?? '')
}

/** The newest successful deployment of the selected scope. */
export function latestSuccessful<T extends HeaderDeployment>(
    rows: readonly T[]
): T | null {
    let latest: T | null = null
    for (const row of rows) {
        if (!SUCCESS.has(row.status ?? '')) continue
        if (latest === null || at(row.createdAt) > at(latest.createdAt)) {
            latest = row
        }
    }
    return latest
}

/**
 * What the header rollback would do: replace the newest successful run with the
 * successful run immediately before it. `null` means there is nothing to restore.
 */
export function rollbackPair<T extends HeaderDeployment>(
    rows: readonly T[]
): { current: T; target: T } | null {
    const successes = rows
        .filter((row) => SUCCESS.has(row.status ?? ''))
        .sort((a, b) => at(b.createdAt) - at(a.createdAt))
    const [current, target] = successes
    return current !== undefined && target !== undefined
        ? { current, target }
        : null
}

/**
 * Rollback request for a row the operator picked in the list.
 *
 * Rolling back the pending/current run restores the previous success; picking an
 * older successful run restores that one by replacing the newest run. `null`
 * when the picked row is not successful or nothing newer/older exists.
 */
export function rollbackFrom<T extends HeaderDeployment>(
    rows: readonly T[],
    selectedId: string
): { current: T; target: T } | null {
    const selected = rows.find((row) => row.id === selectedId)
    const newest = newestDeployment(rows)
    if (
        selected === undefined ||
        newest === null ||
        !SUCCESS.has(selected.status ?? '')
    )
        return null
    if (newest.id === selected.id) return rollbackPair(rows)
    return { current: newest, target: selected }
}

/** Short commit for the header; `null` when the source recorded none. */
export function commitLabel(row: HeaderDeployment | null): string | null {
    const sha = row?.sourceConfig?.commitSha
    return typeof sha === 'string' && sha.length > 0 ? sha.slice(0, 7) : null
}

export interface ReplicaInput {
    health?: string | null
    status?: string | null
}

export interface ReplicaSummary {
    total: number
    healthy: number
    unhealthy: number
}

/** Health of the containers currently serving this service. */
export function summarizeReplicas(
    rows: readonly ReplicaInput[]
): ReplicaSummary {
    let healthy = 0
    let unhealthy = 0
    for (const row of rows) {
        if (row.health === 'healthy') healthy += 1
        else if (
            row.health === 'unhealthy' ||
            row.status === 'exited' ||
            row.status === 'dead' ||
            row.status === 'restarting'
        )
            unhealthy += 1
    }
    return { total: rows.length, healthy, unhealthy }
}

/**
 * The service's lifecycle lamp, from the replicas the node actually reports.
 * `null` means "no replica visible", never "stopped": the absence of a container
 * on THIS node is not evidence that the service is down.
 */
export function replicaState(summary: ReplicaSummary): ServiceLifecycle | null {
    if (summary.total === 0) return null
    if (summary.unhealthy > 0) return 'degraded'
    if (summary.healthy === summary.total) return 'running'
    return summary.healthy > 0 ? 'degraded' : 'starting'
}

/** A service×environment link, as the project read returns it. */
export interface ServiceEnvironmentLink {
    serviceId?: string
    environmentId?: string
    environmentName?: string
    isEnabled?: boolean
}

/** Enabled environment names for one service, in link order. */
export function enabledServiceEnvironments(
    links: readonly ServiceEnvironmentLink[],
    serviceId: string
): string[] {
    const names = links
        .filter((link) => link.serviceId === serviceId && link.isEnabled)
        .map((link) => link.environmentName)
        .filter(
            (name): name is string =>
                typeof name === 'string' && name.length > 0
        )
    return [...new Set(names)]
}

export interface DeployTarget {
    /** The project environment row to send as `environmentId` (authoritative). */
    environmentId: string | null
    /** The legacy name to send when the environment has no row in the links. */
    environment: DeploymentEnvironment | null
    /** What the button and the toast call the target; `null` when there is none. */
    name: string | null
    /** Why Deploy is disabled; `null` when the selection is a target. */
    blockedReason: string | null
}

const noTarget = (blockedReason: string): DeployTarget => ({
    environmentId: null,
    environment: null,
    name: null,
    blockedReason,
})

/**
 * Resolve the environment switcher value into a trigger target.
 *
 * The target is the environment ROW the switcher names, matched in the service's
 * own links, so `qa` deploys to `qa` instead of being refused (or, worse, mapped to
 * `production`). `all`, and a name the project does not have, name no target and
 * say why; nothing is ever substituted. When the links do not carry a row (no
 * project data yet) a canonical name still goes out as the legacy enum.
 */
export function resolveDeployTarget(
    selectedEnv: string,
    links: readonly ServiceEnvironmentLink[] = [],
    serviceId?: string
): DeployTarget {
    const name = selectedEnv.trim()
    if (name === '' || name === 'all') {
        return noTarget('Select one environment to deploy to.')
    }
    const link = links.find(
        (candidate) =>
            candidate.environmentName === name &&
            typeof candidate.environmentId === 'string' &&
            (serviceId === undefined || candidate.serviceId === serviceId)
    )
    if (link !== undefined) {
        if (link.isEnabled === false) {
            return noTarget(
                `“${name}” is not enabled for this service. Enable it in Environments to deploy to it.`
            )
        }
        return {
            environmentId: link.environmentId ?? null,
            environment: null,
            name,
            blockedReason: null,
        }
    }
    if ((DEPLOYMENT_ENVIRONMENT_VALUES as readonly string[]).includes(name)) {
        return {
            environmentId: null,
            environment: name as DeploymentEnvironment,
            name,
            blockedReason: null,
        }
    }
    return noTarget(`“${name}” is not an environment of this project.`)
}
