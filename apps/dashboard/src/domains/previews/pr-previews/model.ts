import type { Tone } from '@deployer/ui/dashboard'

import type {
    PreviewStatusState,
    PullRequestPreview,
    PullRequestPreviewStatus,
} from '@deployer/bff-contracts/modules/previews'

import { ReleasesReleaseId } from '@/routes'

/**
 * The pull-request previews screen's vocabulary.
 *
 * Every fact here is the server's: the preview status, the status-check state,
 * the refusal the provider returned and the deployment that backs the preview.
 * The one clock-derived answer is expiry, and it is named as the TTL it is —
 * an expired preview is not a provider failure.
 */

export function previewStatusTone(status: PullRequestPreviewStatus): Tone {
    switch (status) {
        case 'ready':
            return 'live'
        case 'provisioning':
        case 'queued':
        case 'destroying':
            return 'motion'
        case 'failed':
            return 'fault'
        case 'destroyed':
        case 'skipped':
            return 'idle'
    }
}

export function previewStatusLabel(status: PullRequestPreviewStatus): string {
    switch (status) {
        case 'queued':
            return 'Queued'
        case 'provisioning':
            return 'Setting up'
        case 'ready':
            return 'Ready'
        case 'failed':
            return 'Failed'
        case 'destroying':
            return 'Destroying'
        case 'destroyed':
            return 'Destroyed'
        case 'skipped':
            return 'Skipped'
    }
}

export function checkStateTone(state: PreviewStatusState): Tone {
    switch (state) {
        case 'success':
            return 'live'
        case 'queued':
        case 'in_progress':
            return 'motion'
        case 'failure':
            return 'fault'
        case 'error':
            return 'fault'
    }
}

export function checkStateLabel(state: PreviewStatusState): string {
    switch (state) {
        case 'queued':
            return 'Queued'
        case 'in_progress':
            return 'In progress'
        case 'success':
            return 'Passed'
        case 'failure':
            return 'Failed'
        case 'error':
            return 'Error'
    }
}

/**
 * The provider's refusal, in words a person can act on.
 *
 * An unrecognised reason is returned unchanged: it is a sentence the provider
 * or the server wrote, and replacing it with "refused" would hide what to fix.
 */
export function refusalLabel(reason: string | null): string | null {
    if (reason === null || reason.trim() === '') return null
    switch (reason) {
        case 'provider_not_connected':
            return 'Provider not connected'
        case 'provider_unauthorized':
            return 'Provider refused the credential'
        case 'provider_unsupported':
            return 'Provider cannot post this check'
        default:
            return reason
    }
}

/** The TTL passed while the preview is still meant to be up. */
export function isExpired(
    preview: Pick<PullRequestPreview, 'status' | 'ttlAt'>,
    now: number
): boolean {
    if (preview.status === 'destroyed' || preview.status === 'skipped') {
        return false
    }
    if (preview.ttlAt === null) return false
    const at = Date.parse(preview.ttlAt)
    return !Number.isNaN(at) && at < now
}

function span(ms: number): string {
    const minutes = Math.max(1, Math.round(ms / 60_000))
    if (minutes < 60) return `${String(minutes)} min`
    const hours = Math.round(minutes / 60)
    if (hours < 48) return `${String(hours)} h`
    return `${String(Math.round(hours / 24))} d`
}

/**
 * "Expires in 3 h" / "Expired 2 d ago" / "No expiry".
 *
 * An expired TTL is the honest word for a preview whose row still says
 * `ready`: the provider did not fail, the lifetime ran out.
 */
export function ttlLabel(
    preview: Pick<PullRequestPreview, 'status' | 'ttlAt'>,
    now: number
): string {
    if (preview.ttlAt === null) return 'No expiry'
    const at = Date.parse(preview.ttlAt)
    if (Number.isNaN(at)) return 'Expiry unknown'
    if (isExpired(preview, now)) return `Expired ${span(now - at)} ago`
    if (preview.status === 'destroyed' || preview.status === 'skipped') {
        return 'No lifetime left'
    }
    return `Expires in ${span(at - now)}`
}

/**
 * Whether a manual teardown is on offer for this lifecycle state.
 *
 * A `destroying` preview is already being torn down and a `destroyed` one is
 * gone; the server answers both idempotently, but offering "Delete preview"
 * for either would claim an action that cannot change anything. Every other
 * state — including `failed` and `skipped`, where a partial or never-deployed
 * resource still has a row to retire — keeps the manual teardown.
 */
export function canTeardownPreview(status: PullRequestPreviewStatus): boolean {
    return status !== 'destroyed' && status !== 'destroying'
}

/** The deployment that backs the preview, when fleet recorded one. */
export function deploymentHref(
    preview: Pick<PullRequestPreview, 'deploymentId'>
): string | null {
    return preview.deploymentId === null
        ? null
        : ReleasesReleaseId({ releaseId: preview.deploymentId })
}

/** `owner/repo#42`: the repository is part of the identity of a pull request. */
export function prLabel(
    preview: Pick<
        PullRequestPreview,
        'repositoryFullName' | 'pullRequestNumber'
    >
): string {
    return `${preview.repositoryFullName}#${String(preview.pullRequestNumber)}`
}
