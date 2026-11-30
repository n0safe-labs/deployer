/**
 * Service overview status, derived from evidence the overview page actually has.
 *
 * The service entity has no `status`/`state` field, so `s.status ?? s.state ??
 * 'unknown'` always answered "unknown". The latest deployment is the only live
 * evidence on this page; container/task state is not queried here, so a
 * successful deployment reads "running" and says exactly that.
 *
 * ponytail: success means "last deploy succeeded", not "container is up". Add a
 * replica/container probe here when the page loads one (WEB-033/BFF serviceDetail).
 */
export type ServiceRuntimeStatus =
    'running' | 'deploying' | 'failed' | 'stopped' | 'unknown'

export interface ServiceStatusDeployment {
    status?: string | null
    createdAt?: string | Date | null
}

export interface ServiceStatusInput {
    /** Deployment rows for this service; omitted/undefined until the request settles. */
    deployments?: readonly ServiceStatusDeployment[] | null
    /** True once the deployment list request has settled. */
    deploymentsLoaded: boolean
    /** `isActive` from the service entity, when known. */
    serviceActive?: boolean | null
}

export interface ServiceStatusReport {
    status: ServiceRuntimeStatus
    /** The evidence behind the status — shown as the badge tooltip. */
    reason: string
}

const DEPLOYING = new Set([
    'pending',
    'queued',
    'building',
    'deploying',
    'running',
    'cancellation_requested',
    'resumable',
    'resuming',
])
const RUNNING = new Set(['success', 'completed', 'deployed', 'active'])
const FAILED = new Set(['failed', 'error'])
const STOPPED = new Set(['cancelled', 'canceled'])

function time(value: string | Date | null | undefined): number | null {
    if (value === null || value === undefined) return null
    const parsed = new Date(value).getTime()
    return Number.isNaN(parsed) ? null : parsed
}

/** Newest row by `createdAt`; falls back to the first row without dates. */
function latest(
    deployments: readonly ServiceStatusDeployment[]
): ServiceStatusDeployment | undefined {
    let newest: ServiceStatusDeployment | undefined
    for (const deployment of deployments) {
        if (!newest) {
            newest = deployment
            continue
        }
        const newestAt = time(newest.createdAt)
        const at = time(deployment.createdAt)
        if (newestAt === null || (at !== null && at > newestAt)) {
            newest = deployment
        }
    }
    return newest
}

export function deriveServiceStatus({
    deployments,
    deploymentsLoaded,
    serviceActive,
}: ServiceStatusInput): ServiceStatusReport {
    if (!deploymentsLoaded) {
        return {
            status: 'unknown',
            reason: 'Deployment list has not loaded yet',
        }
    }

    const newest = deployments ? latest(deployments) : undefined
    if (!newest) {
        return { status: 'unknown', reason: 'No deployment loaded' }
    }

    const raw = (newest.status ?? '').toLowerCase()

    if (DEPLOYING.has(raw)) {
        return { status: 'deploying', reason: `Deployment is ${raw}` }
    }
    if (FAILED.has(raw)) {
        return { status: 'failed', reason: 'Last deployment failed' }
    }
    if (STOPPED.has(raw)) {
        return { status: 'stopped', reason: 'Last deployment was cancelled' }
    }
    if (RUNNING.has(raw)) {
        if (serviceActive === false) {
            return { status: 'stopped', reason: 'Service is disabled' }
        }
        return {
            status: 'running',
            reason: 'Last deployment succeeded',
        }
    }

    return {
        status: 'unknown',
        reason: `Unrecognised deployment status "${newest.status ?? ''}"`,
    }
}
