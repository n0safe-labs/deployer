import type { Tone } from '@deployer/ui/dashboard'

import type {
    GitProvider,
    PreviewAccessMode,
    PreviewAccessState,
    PreviewAccessStatus,
    PreviewApproval,
    PreviewApprovalStatus,
    PreviewDependencyBinding,
    PreviewDependencyBindingMode,
    PreviewDependencyBindingSeed,
    PreviewOperatorAction,
    PreviewOperatorOutcome,
    PreviewSecretBinding,
    PreviewSecretSource,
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
const PROVIDER_NAME: Record<GitProvider, string> = {
    github: 'GitHub',
    gitlab: 'GitLab',
    bitbucket: 'Bitbucket',
    gitea: 'Gitea',
}

export function refusalLabel(
    reason: string | null,
    provider?: GitProvider
): string | null {
    if (reason === null || reason.trim() === '') return null
    const who = provider === undefined ? 'Provider' : PROVIDER_NAME[provider]
    switch (reason) {
        case 'provider_not_connected':
            return `${who} not connected`
        case 'provider_unauthorized':
            return `${who} refused the credential`
        case 'provider_unsupported':
            return `${who} cannot post this check`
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

// ─── Operator actions ────────────────────────────────────────────────────────

/** The preview lifecycle states fleet can retry or redeploy. */
export function canRetryPreview(status: PullRequestPreviewStatus): boolean {
    return status !== 'destroyed' && status !== 'destroying'
}

/** Redeploy follows the same lifecycle rule as retry. */
export function canRedeployPreview(status: PullRequestPreviewStatus): boolean {
    return canRetryPreview(status)
}

/** A skipped, destroying or destroyed preview has no lifetime to extend. */
export function canExtendPreview(status: PullRequestPreviewStatus): boolean {
    return (
        status !== 'destroyed' &&
        status !== 'destroying' &&
        status !== 'skipped'
    )
}

export function isAwaitingApproval(
    preview: Pick<PullRequestPreview, 'status' | 'statusDetail'>
): boolean {
    return (
        preview.status === 'queued' &&
        preview.statusDetail === 'awaiting_approval'
    )
}

export function previewOperatorActionLabel(
    action: PreviewOperatorAction['action']
): string {
    switch (action) {
        case 'trigger':
            return 'Trigger'
        case 'retry':
            return 'Retry'
        case 'redeploy':
            return 'Redeploy'
        case 'extend':
            return 'Extend'
        case 'teardown':
            return 'Delete'
        case 'approve':
            return 'Approve'
        case 'reject':
            return 'Reject'
    }
}

export function previewOperatorOutcomeLabel(
    outcome: PreviewOperatorAction['outcome']
): string {
    switch (outcome) {
        case 'succeeded':
            return 'Succeeded'
        case 'refused':
            return 'Refused'
        case 'failed':
            return 'Failed'
    }
}

export function previewOperatorOutcomeTone(
    outcome: PreviewOperatorAction['outcome']
): Tone {
    switch (outcome) {
        case 'succeeded':
            return 'live'
        case 'refused':
            return 'idle'
        case 'failed':
            return 'fault'
    }
}

export function previewOutcomeRefusalLabel(
    outcome: Pick<PreviewOperatorOutcome, 'reason'>
): string | null {
    return actionRefusalLabel(outcome.reason)
}

// ─── Approvals ───────────────────────────────────────────────────────────────

export function previewApprovalStatusLabel(
    status: PreviewApprovalStatus
): string {
    switch (status) {
        case 'pending':
            return 'Pending'
        case 'approved':
            return 'Approved'
        case 'rejected':
            return 'Rejected'
        case 'withdrawn':
            return 'Withdrawn'
    }
}

export function previewApprovalStatusTone(status: PreviewApprovalStatus): Tone {
    switch (status) {
        case 'pending':
            return 'motion'
        case 'approved':
            return 'live'
        case 'rejected':
            return 'fault'
        case 'withdrawn':
            return 'idle'
    }
}

export function canApprove(approval: Pick<PreviewApproval, 'status'>): boolean {
    return approval.status === 'pending'
}

// ─── Access protection ───────────────────────────────────────────────────────

export type { PreviewAccessMode } from '@deployer/bff-contracts/modules/previews'

export const PREVIEW_ACCESS_MODE_OPTIONS: readonly {
    value: PreviewAccessMode
    label: string
}[] = [
    { value: 'none', label: 'Open to anyone' },
    { value: 'sign-in', label: 'People who sign in' },
    { value: 'token', label: 'People with a link token' },
]

export function previewAccessModeLabel(mode: PreviewAccessMode): string {
    return (
        PREVIEW_ACCESS_MODE_OPTIONS.find((entry) => entry.value === mode)
            ?.label ?? 'Unknown protection'
    )
}

export function previewAccessStatusLabel(status: PreviewAccessStatus): string {
    switch (status) {
        case 'active':
            return 'Active'
        case 'pending':
            return 'Pending'
        case 'refused':
            return 'Refused'
    }
}

export function previewAccessStatusTone(status: PreviewAccessStatus): Tone {
    switch (status) {
        case 'active':
            return 'live'
        case 'pending':
            return 'motion'
        case 'refused':
            return 'fault'
    }
}

export function previewAccessEnforcedLabel(
    access: Pick<PreviewAccessState, 'enforced'>
): string {
    return access.enforced ? 'Enforced' : 'Not enforced'
}

// ─── Bindings ────────────────────────────────────────────────────────────────

export function previewSecretSourceLabel(source: PreviewSecretSource): string {
    switch (source) {
        case 'literal':
            return 'Literal value'
        case 'environment-variable':
            return 'Environment variable'
        case 'platform-secret':
            return 'Platform secret'
    }
}

export const PREVIEW_SECRET_SOURCE_OPTIONS: readonly {
    value: PreviewSecretSource
    label: string
}[] = [
    { value: 'literal', label: 'Literal value' },
    { value: 'environment-variable', label: 'Environment variable' },
    { value: 'platform-secret', label: 'Platform secret' },
]

export function previewDependencyBindingModeLabel(
    mode: PreviewDependencyBindingMode
): string {
    switch (mode) {
        case 'shared':
            return 'Shared'
        case 'staging':
            return 'Staging'
        case 'isolated':
            return 'Isolated'
        case 'ephemeral':
            return 'Ephemeral'
        case 'external':
            return 'External'
    }
}

export const PREVIEW_DEPENDENCY_MODE_OPTIONS: readonly {
    value: PreviewDependencyBindingMode
    label: string
}[] = [
    { value: 'shared', label: 'Shared' },
    { value: 'staging', label: 'Staging' },
    { value: 'isolated', label: 'Isolated' },
    { value: 'ephemeral', label: 'Ephemeral' },
    { value: 'external', label: 'External' },
]

export function previewDependencyBindingSeedLabel(
    seed: PreviewDependencyBindingSeed
): string {
    switch (seed) {
        case 'none':
            return 'None'
        case 'schema':
            return 'Schema'
        case 'latest-backup':
            return 'Latest backup'
    }
}

export const PREVIEW_DEPENDENCY_SEED_OPTIONS: readonly {
    value: PreviewDependencyBindingSeed
    label: string
}[] = [
    { value: 'none', label: 'None' },
    { value: 'schema', label: 'Schema' },
    { value: 'latest-backup', label: 'Latest backup' },
]

/** One line naming a binding target for the dependency list. */
export function previewDependencyBindingTarget(
    binding: Pick<
        PreviewDependencyBinding,
        'dependencyServiceId' | 'externalUrl' | 'mode'
    >
): string | null {
    if (binding.mode === 'external') return binding.externalUrl
    return binding.dependencyServiceId
}

/** A compact description of a binding's link config for the list. */
export function previewLinkConfigSummary(
    binding: Pick<PreviewDependencyBinding, 'linkConfig'>
): string | null {
    const entries = Object.entries(binding.linkConfig)
    if (entries.length === 0) return null
    return entries.map(([key, value]) => `${key}=${value}`).join(', ')
}

export function previewSecretBindingValueLabel(
    binding: Pick<PreviewSecretBinding, 'source' | 'hasValue' | 'secretRef'>
): string {
    if (binding.source === 'literal') {
        return binding.hasValue ? 'Stored (write-only)' : 'Missing'
    }
    return binding.secretRef ?? 'Missing reference'
}

// ─── Action-aware refusals ───────────────────────────────────────────────────

const ACTION_REFUSAL_LABELS: Readonly<Record<string, string>> = {
    pending_approval: 'Waiting for approval',
    awaiting_approval: 'Waiting for approval',
    approval_rejected: 'Rejected by an approver',
    previews_disabled: 'Preview mode is off for this service',
    preview_protection: 'Preview protection refused this preview',
    preview_protection_refused: 'Preview protection refused this preview',
    preview_approval_not_pending: 'This approval is no longer pending',
    preview_cap_reached: 'Preview limit reached for this service',
    preview_not_retryable: 'This preview cannot be retried',
    preview_not_extendable: 'This preview cannot be extended',
    preview_policy_trigger_not_matched:
        'The preview policy does not match this trigger',
    preview_policy_triggers_invalid: 'The preview trigger policy is invalid',
    preview_policy_provides_invalid: 'The preview provides policy is invalid',
    preview_policy_url_pattern_invalid:
        'The preview URL pattern policy is invalid',
    preview_policy_invalid: 'The preview policy is invalid',
    preview_policy_production_secrets_refused:
        'The preview policy refuses secrets from production',
    preview_policy_production_write_refused:
        'The preview policy refuses write access to production',
    fork_preview_requires_opt_in: 'Fork previews need opt-in',
    provider_not_connected: 'Provider not connected',
    provider_unauthorized: 'Provider refused the credential',
    provider_unsupported: 'Provider cannot post this check',
    no_change: 'No change to preview',
    no_domain_mapping: 'No preview domain mapping',
    approval_queue_unavailable: 'The approval queue is unavailable',
    preview_removed: 'Preview already removed',
}

/** Readable text for an operator/action refusal, keeping unknown reasons verbatim. */
export function actionRefusalLabel(reason: string | null): string | null {
    if (reason === null || reason.trim() === '') return null
    return ACTION_REFUSAL_LABELS[reason] ?? reason
}

// ─── Link config parsing ─────────────────────────────────────────────────────

const LINK_CONFIG_KEY_PATTERN = /^[A-Za-z_][A-Za-z0-9_]*$/

/**
 * Parse `KEY=value` lines (blank lines and `#` comments skipped) into a
 * linkConfig map. Stops at the first invalid line and reports it with its line
 * number; a failed parse never returns a partial map.
 */
export function parseLinkConfigLines(text: string): {
    config: Record<string, string>
    error: string | null
} {
    const config: Record<string, string> = {}
    const lines = text.split(/\r?\n/)
    for (let index = 0; index < lines.length; index += 1) {
        const line = (lines[index] ?? '').trim()
        if (line === '' || line.startsWith('#')) continue
        const separator = line.indexOf('=')
        if (separator <= 0) {
            return {
                config: {},
                error: `Line ${String(index + 1)} must use KEY=value`,
            }
        }
        const key = line.slice(0, separator).trim()
        const value = line.slice(separator + 1).trim()
        if (!LINK_CONFIG_KEY_PATTERN.test(key)) {
            return {
                config: {},
                error: `Line ${String(index + 1)} has an invalid key: ${key}`,
            }
        }
        config[key] = value
    }
    return { config, error: null }
}
