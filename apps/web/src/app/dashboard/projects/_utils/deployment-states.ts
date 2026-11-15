/**
 * Copy and state selection for the deployment surfaces (WEB-112):
 * "Nothing deployed yet", "the previous version stays live", the cancel
 * confirmation, and preview grouping.
 *
 * Every claim here is derived from deployment rows the pages already load.
 * ponytail: the backend exposes no preview-teardown flag, so "Preview removed"
 * means "a newer run of the same PR/branch superseded this one". Replace it
 * with a real removal state once the preview lifecycle is exposed.
 */
import { isInProgress, toTime } from './workload'

export interface DeploymentStateRow {
    id: string
    serviceId: string
    status: string
    environment?: string | null
    createdAt?: string | Date | null
    sourceConfig?: {
        pullRequestNumber?: number | null
        branch?: string | null
    } | null
}

export const DEPLOYMENT_COPY = {
    nothingDeployed: {
        title: 'Nothing deployed yet',
        description:
            'This service has never been deployed. The first deploy builds from the configured source, starts its container in the environment you pick, and streams the build and deploy output here while it runs. If it fails, this page names the stage and the recorded cause.',
        action: 'Deploy this service',
    },
    previews: {
        groupTitle: 'Previews',
        groupHint:
            'Preview runs are grouped apart from regular environments; each row is one PR or branch preview.',
        removed: 'Preview removed',
        removedHint:
            'A newer preview deployment of the same PR or branch replaced this one.',
    },
    failure: {
        /** Only used when an earlier successful deployment exists. */
        previousLive: (failedId: string, liveId: string, environment: string) =>
            `Deployment ${failedId} failed in ${environment}. The previous successful deployment (${liveId}) stays live.`,
        nothingLive: (failedId: string, environment: string) =>
            `Deployment ${failedId} failed in ${environment}. No earlier successful deployment is serving this environment.`,
    },
} as const

const SUCCESS = new Set(['success', 'deployed', 'completed'])
const FAILURE = new Set(['failed', 'error'])

function statusOf(d: DeploymentStateRow): string {
    return d.status.toLowerCase()
}

export function shortId(id: string): string {
    return id.slice(0, 8)
}

export function isPreviewDeployment(d: DeploymentStateRow): boolean {
    return (
        (d.environment ?? '').toLowerCase() === 'preview' ||
        typeof d.sourceConfig?.pullRequestNumber === 'number'
    )
}

/** Regular runs and preview runs, so the list can label previews distinctly. */
export function splitDeploymentGroups<T extends DeploymentStateRow>(
    list: readonly T[]
): { standard: T[]; previews: T[] } {
    const standard: T[] = []
    const previews: T[] = []
    for (const d of list) (isPreviewDeployment(d) ? previews : standard).push(d)
    return { standard, previews }
}

export type PreviewRowState = 'deploying' | 'failed' | 'live' | 'removed'

function previewKey(d: DeploymentStateRow): string | null {
    if (typeof d.sourceConfig?.pullRequestNumber === 'number')
        return `pr:${String(d.sourceConfig.pullRequestNumber)}`
    return d.sourceConfig?.branch ? `branch:${d.sourceConfig.branch}` : null
}

/**
 * A preview run is `removed` when a newer live run exists for the same
 * PR/branch (its URL now serves that newer run), and `live` only when a newer
 * live run does not. Unknown preview keys are never labelled removed.
 */
export function previewRowState(
    d: DeploymentStateRow,
    all: readonly DeploymentStateRow[]
): PreviewRowState {
    if (isInProgress(d.status)) return 'deploying'
    const status = statusOf(d)
    if (FAILURE.has(status)) return 'failed'
    if (!SUCCESS.has(status)) return 'removed'
    const key = previewKey(d)
    if (!key) return 'live'
    const at = toTime(d.createdAt)
    const superseded = all.some((other) => {
        if (other.id === d.id || other.serviceId !== d.serviceId) return false
        if (previewKey(other) !== key) return false
        const otherStatus = statusOf(other)
        if (!isInProgress(other.status) && !SUCCESS.has(otherStatus))
            return false
        return at === null || (toTime(other.createdAt) ?? 0) > at
    })
    return superseded ? 'removed' : 'live'
}

/** The newest successful run of the same service + environment, older than `d`. */
export function previousSuccessfulDeployment<T extends DeploymentStateRow>(
    d: DeploymentStateRow,
    all: readonly T[]
): T | null {
    const at = toTime(d.createdAt)
    let best: T | null = null
    let bestAt = -Infinity
    for (const other of all) {
        if (other.id === d.id || other.serviceId !== d.serviceId) continue
        if (!SUCCESS.has(statusOf(other))) continue
        if ((other.environment ?? null) !== (d.environment ?? null)) continue
        const otherAt = toTime(other.createdAt)
        if (otherAt === null) continue
        if (at !== null && otherAt >= at) continue
        if (otherAt > bestAt) {
            best = other
            bestAt = otherAt
        }
    }
    return best
}

export interface FailureNotice {
    failedId: string
    /** Null when no earlier success proves anything is still serving. */
    previousSuccessfulId: string | null
    description: string
}

/**
 * Null unless `d` failed AND it is the newest run of its service+environment:
 * a failure that a newer run already replaced is history, and only the newest
 * run can truthfully say what is (or is not) still live.
 */
export function failureNotice(
    d: DeploymentStateRow,
    all: readonly DeploymentStateRow[]
): FailureNotice | null {
    if (!FAILURE.has(statusOf(d))) return null
    const at = toTime(d.createdAt)
    const superseded = all.some(
        (other) =>
            other.id !== d.id &&
            other.serviceId === d.serviceId &&
            (other.environment ?? null) === (d.environment ?? null) &&
            at !== null &&
            (toTime(other.createdAt) ?? 0) > at
    )
    if (superseded) return null
    const previous = previousSuccessfulDeployment(d, all)
    const environment = d.environment ?? 'this environment'
    return {
        failedId: d.id,
        previousSuccessfulId: previous?.id ?? null,
        description: previous
            ? DEPLOYMENT_COPY.failure.previousLive(
                  shortId(d.id),
                  shortId(previous.id),
                  environment
              )
            : DEPLOYMENT_COPY.failure.nothingLive(shortId(d.id), environment),
    }
}

/**
 * What the cancel action aborts, by the phase the run reached. The live-version
 * sentence is added only when `previousSuccessfulId` is real.
 */
export function cancelAbortText(input: {
    id: string
    status: string
    previousSuccessfulId?: string | null
}): string {
    const status = input.status.toLowerCase()
    const phase =
        status === 'pending' || status === 'queued'
            ? 'It is still queued, so cancelling removes it before any build starts.'
            : status === 'building'
              ? 'It is building, so cancelling aborts the build; nothing from this run is deployed.'
              : status === 'deploying'
                ? 'It is deploying, so cancelling stops the rollout.'
                : 'Cancelling stops this run.'
    const live = input.previousSuccessfulId
        ? ` The previous successful deployment (${shortId(input.previousSuccessfulId)}) stays live.`
        : ''
    return `Deployment ${shortId(input.id)}. ${phase}${live}`
}
