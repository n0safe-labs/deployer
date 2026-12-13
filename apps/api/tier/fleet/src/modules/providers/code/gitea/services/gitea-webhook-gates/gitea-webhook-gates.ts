import type {
    GiteaLabel,
    GiteaPullRequestAttributes,
} from '@deployer/fleet-contracts'

/** Labels that ask for no preview, matched case-insensitively without their surrounding spaces. */
export const GITEA_SKIP_LABELS = [
    'skip deploy',
    'skip-deploy',
    'no deploy',
    'no-deploy',
    'deploy:skip',
    'preview:skip',
] as const

/** The action the lifecycle orchestrates, or `ignored` for actions that carry no preview change. */
export type GiteaPrLifecycleAction =
    'open' | 'update' | 'reopen' | 'close' | 'merge' | 'ignored'

/** A label name from either payload shape (`{ name }` or a bare string). */
function labelName(label: GiteaLabel): string {
    return typeof label === 'string' ? label : (label.name ?? '')
}

/**
 * The first label that asks to skip, or null. Gitea puts labels on
 * `pull_request.labels`; some relayed payloads also keep a top-level `labels`.
 */
export function giteaSkipLabel(
    ...labelLists: readonly (readonly GiteaLabel[] | undefined)[]
): string | null {
    for (const labels of labelLists) {
        for (const label of labels ?? []) {
            const name = labelName(label).trim().toLowerCase()
            const match = GITEA_SKIP_LABELS.find((skip) => skip === name)
            if (match) return match
        }
    }
    return null
}

/**
 * A draft pull request gets no preview. Gitea exposes `draft` on newer
 * versions and the title prefixes (`Draft:`, `WIP:`) on every version.
 */
export function isDraftPullRequest(
    title: string,
    attributes: Pick<GiteaPullRequestAttributes, 'draft'>
): boolean {
    if (attributes.draft === true) return true
    return /^\s*(\[draft\]|draft\b|wip\b|\[wip\])/i.test(title)
}

/**
 * Whether the PR head lives in another repository (a fork).
 *
 * Gitea sends `head.repo_id`/`base.repo_id` and the two repository objects.
 * A branch in the repository itself has equal ids and the same `full_name`.
 * An absent head repo (a deleted fork or a minimized payload) is not buildable
 * and is treated as a fork; fork previews are refused by the controller
 * because the existing preview run path has explicit fork provenance for
 * GitHub only.
 */
export function isForkPullRequest(
    attributes: Pick<GiteaPullRequestAttributes, 'head' | 'base'>
): boolean {
    const head = attributes.head
    const base = attributes.base
    if (head.repo === null || head.repo === undefined) return true
    if (base.repo === null || base.repo === undefined) return true
    if (head.repo.fork === true) return true
    if (
        head.repo_id !== undefined &&
        base.repo_id !== undefined &&
        head.repo_id !== base.repo_id
    ) {
        return true
    }
    if (head.repo.id !== base.repo.id) {
        return true
    }
    if (
        head.repo.full_name !== undefined &&
        base.repo.full_name !== undefined &&
        head.repo.full_name !== base.repo.full_name
    ) {
        return true
    }
    return false
}

/**
 * Normalize Gitea's `action` to the lifecycle vocabulary. Gitea reports a
 * merged pull request as `closed` with `merged: true`; the explicit `merged`
 * spelling is accepted too. Label/milestone/assignment actions change no code
 * or preview and are acknowledged and ignored.
 */
export function giteaPrLifecycleAction(
    attributes: Pick<
        GiteaPullRequestAttributes,
        'state' | 'merged' | 'merged_at'
    >,
    action: string | undefined
): GiteaPrLifecycleAction {
    switch (action) {
        case 'opened':
            return 'open'
        case 'reopened':
            return 'reopen'
        case 'synchronized':
        case 'edited':
            return 'update'
        case 'closed':
            return attributes.merged === true || attributes.merged_at != null
                ? 'merge'
                : 'close'
        case 'merged':
            return 'merge'
        default:
            break
    }
    // Older relayed payloads may omit `action`; only then does `state` speak.
    if (action !== undefined && action !== '') return 'ignored'
    switch (attributes.state) {
        case 'open':
            return 'open'
        case 'closed':
            return attributes.merged === true ? 'merge' : 'close'
        default:
            return 'ignored'
    }
}
