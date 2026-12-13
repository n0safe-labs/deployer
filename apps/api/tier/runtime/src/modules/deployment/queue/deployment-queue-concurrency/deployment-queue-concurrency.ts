import {
    PROJECT_DEPLOYMENT_CONCURRENCY_DEFAULTS,
    type DeploymentQueueJobType,
} from '@deployer/contracts-entities'

/** How many deployments one project may have live (queued + running) before a new enqueue is refused. */
export const DEFAULT_PROJECT_CONCURRENCY =
    PROJECT_DEPLOYMENT_CONCURRENCY_DEFAULTS.maxConcurrentDeployments
/** The operator's override for the per-project limit. */
export const PROJECT_CONCURRENCY_ENV = 'DEPLOYMENT_PROJECT_CONCURRENCY'
/** The operator's override for this process's global execution slots. */
export const GLOBAL_CONCURRENCY_ENV = 'DEPLOYMENT_WORKER_CONCURRENCY'
/** The global slot count when the operator sets nothing. */
export const DEFAULT_GLOBAL_CONCURRENCY = 2
/** A saved project setting is capped here, so a typo cannot open the gate for every deployment. */
export const MAX_PROJECT_CONCURRENCY = 50

/**
 * The job types that ARE a user deployment: they count against, and are refused by, the per-project
 * limit. `cleanup` and `reconcile` are housekeeping the system starts for itself; gating them would
 * let a saturated project block its own cleanup.
 */
export const LIVE_PROJECT_JOB_TYPES: readonly DeploymentQueueJobType[] = [
    'deploy',
    'rollback',
    'retry',
]

/** Live jobs of ONE project: `claimed` counts as running (a worker owns it). */
export type ProjectLiveJobCount = {
    readonly queued: number
    readonly running: number
    readonly total: number
}

/** One project in the live-count snapshot: what it currently holds. */
export type ProjectLiveCount = {
    readonly projectId: string
    /** A live row's service, carried so the limit resolver can read the project setting. */
    readonly serviceId?: string
    readonly queued: number
    readonly running: number
}

/** A live-count row with the limit the project resolves. Deliberately does NOT expose `serviceId`. */
export type ProjectConcurrencySnapshotRow = {
    readonly projectId: string
    readonly limit: number
    readonly queued: number
    readonly running: number
}

/** The queue's per-project concurrency picture: the process cap, the default, and every live project. */
export type ProjectConcurrencySnapshot = {
    readonly globalMax: number
    readonly perProject: number
    readonly projects: ProjectConcurrencySnapshotRow[]
}

const positiveInteger = (value: unknown): number | null =>
    typeof value === 'number' && Number.isInteger(value) && value > 0
        ? value
        : null

/** The saved setting, only when it is a whole number in range; anything else is ignored. */
const settingLimit = (settings: unknown): number | null => {
    if (typeof settings !== 'object' || settings === null) return null
    const value = (settings as Record<string, unknown>).maxConcurrentDeployments
    return typeof value === 'number' &&
        Number.isInteger(value) &&
        value >= 1 &&
        value <= MAX_PROJECT_CONCURRENCY
        ? value
        : null
}

const envLimit = (
    env: Record<string, string | undefined>,
    name: string
): number | null => {
    const raw = env[name]
    if (raw === undefined || raw.trim().length === 0) return null
    return positiveInteger(Number(raw))
}

/**
 * The per-project cap: the saved project setting wins, then the operator's env var, then the default.
 * A value that is not a positive integer falls through, so a malformed variable never becomes `NaN`
 * or zero permits.
 */
export function resolveProjectConcurrencyLimit(
    settings?: unknown,
    env: Record<string, string | undefined> = process.env,
    fallback: number = DEFAULT_PROJECT_CONCURRENCY
): number {
    return (
        settingLimit(settings) ??
        envLimit(env, PROJECT_CONCURRENCY_ENV) ??
        fallback
    )
}

/** The worker's global execution slots (`DEPLOYMENT_WORKER_CONCURRENCY`, default 2). */
export function resolveGlobalConcurrency(
    env: Record<string, string | undefined> = process.env
): number {
    return envLimit(env, GLOBAL_CONCURRENCY_ENV) ?? DEFAULT_GLOBAL_CONCURRENCY
}

/**
 * The refusal text a caller shows: the project, the limit and both counts, so the operator knows
 * what to wait for. Kept pure so the API message and the logs cannot drift apart.
 */
export function projectConcurrencyConflict(
    projectId: string,
    limit: number,
    live: { queued: number; running: number }
): string {
    return `Project ${projectId} has reached its deployment concurrency limit of ${String(limit)} (${String(live.running)} running, ${String(live.queued)} queued). Wait for a deployment to finish before starting another.`
}
