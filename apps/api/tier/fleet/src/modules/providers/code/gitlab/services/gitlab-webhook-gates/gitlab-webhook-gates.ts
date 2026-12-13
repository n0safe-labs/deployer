import type { GitlabMergeRequestAttributes } from '@deployer/fleet-contracts'

/** Labels that ask for no preview, matched case-insensitively without their surrounding spaces. */
export const GITLAB_SKIP_LABELS = [
    'skip deploy',
    'skip-deploy',
    'no deploy',
    'no-deploy',
    'deploy:skip',
    'preview:skip',
] as const

/** The action the lifecycle orchestrates, or `ignored` for actions that carry no preview change. */
export type GitlabMrLifecycleAction =
    'open' | 'update' | 'reopen' | 'close' | 'merge' | 'ignored'

/** A label title from either payload shape (`{ title }` or a bare string). */
function labelTitle(label: { title?: string } | string): string {
    return typeof label === 'string' ? label : (label.title ?? '')
}

/**
 * The first label that asks to skip, or null. GitLab sends labels in two places depending on the
 * event (`object_attributes.labels` and the top-level `labels`); both are checked.
 */
export function gitlabSkipLabel(
    ...labelLists: readonly (
        readonly ({ title?: string } | string)[] | undefined
    )[]
): string | null {
    for (const labels of labelLists) {
        for (const label of labels ?? []) {
            const title = labelTitle(label).trim().toLowerCase()
            const match = GITLAB_SKIP_LABELS.find((skip) => skip === title)
            if (match) return match
        }
    }
    return null
}

/**
 * A draft merge request gets no preview. GitLab exposes this as a boolean on newer versions and
 * as a title prefix on every version (`Draft:`, `WIP:`); both are honoured.
 */
export function isDraftMergeRequest(
    title: string,
    attributes: Pick<GitlabMergeRequestAttributes, 'draft' | 'work_in_progress'>
): boolean {
    if (attributes.draft === true || attributes.work_in_progress === true) {
        return true
    }
    return /^\s*(\[draft\]|draft\b|wip\b|\[wip\])/i.test(title)
}

/**
 * Whether the MR head lives in another project (a fork).
 *
 * GitLab sends both source and target project ids. When both are present they must be equal; a
 * null on either side means the source project was deleted, which is not buildable. Older payloads
 * that omit both are not classified as forks (the preview then builds the target's MR ref).
 *
 * Fork previews are refused by the controller: the existing preview run path has explicit fork
 * provenance for GitHub only, and building untrusted code without the project's opt-in gate would
 * silently bypass it.
 */
export function isForkMergeRequest(
    attributes: Pick<
        GitlabMergeRequestAttributes,
        'source_project_id' | 'target_project_id'
    >
): boolean {
    const source = attributes.source_project_id
    const target = attributes.target_project_id
    if (source === undefined && target === undefined) return false
    if (
        source === null ||
        target === null ||
        source === undefined ||
        target === undefined
    ) {
        return true
    }
    return source !== target
}

/**
 * Normalize GitLab's `action` (newer payloads) or `state` (older ones) to the lifecycle vocabulary.
 * `approved`/`unapproved`/`locked` change no code or preview, so they are acknowledged and ignored.
 */
export function gitlabMrLifecycleAction(
    attributes: Pick<GitlabMergeRequestAttributes, 'action' | 'state'>
): GitlabMrLifecycleAction {
    switch (attributes.action) {
        case 'open':
        case 'update':
        case 'reopen':
        case 'close':
        case 'merge':
            return attributes.action
        case 'approved':
        case 'unapproved':
            return 'ignored'
        default:
            break
    }
    switch (attributes.state) {
        case 'opened':
            return 'open'
        case 'closed':
            return 'close'
        case 'merged':
            return 'merge'
        default:
            return 'ignored'
    }
}
