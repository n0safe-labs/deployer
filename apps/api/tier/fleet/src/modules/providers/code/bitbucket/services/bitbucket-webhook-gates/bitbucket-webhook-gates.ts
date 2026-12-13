import type {
    BitbucketPullRequest,
    BitbucketPullRequestLabel,
    BitbucketRepository,
} from '@deployer/fleet-contracts/modules/providers/code/bitbucket/contracts'

/** Labels that ask for no preview, matched case-insensitively without their surrounding spaces. */
export const BITBUCKET_SKIP_LABELS = [
    'skip deploy',
    'skip-deploy',
    'no deploy',
    'no-deploy',
    'deploy:skip',
    'preview:skip',
] as const

/** A label from either shape (an object with a name/title, or a bare string). */
function labelTitle(label: BitbucketPullRequestLabel): string {
    return typeof label === 'string' ? label : (label.name ?? label.title ?? '')
}

/**
 * The first label that asks to skip, or null.
 *
 * Bitbucket Cloud pull requests have no native labels; the gate accepts the
 * field anyway because relays and future Bitbucket releases may carry one, and
 * a label list must never be silently ignored when it is present.
 */
export function bitbucketSkipLabel(
    ...labelLists: readonly (readonly BitbucketPullRequestLabel[] | undefined)[]
): string | null {
    for (const labels of labelLists) {
        for (const label of labels ?? []) {
            const title = labelTitle(label).trim().toLowerCase()
            const match = BITBUCKET_SKIP_LABELS.find((skip) => skip === title)
            if (match) return match
        }
    }
    return null
}

/**
 * A draft pull request gets no preview. Bitbucket may expose `draft` directly;
 * the conventional title prefixes are honoured when it does not.
 */
export function isDraftBitbucketPullRequest(
    title: string,
    draft: boolean | undefined
): boolean {
    if (draft === true) return true
    return /^\s*(\[draft\]|draft\b|wip\b|\[wip\])/i.test(title)
}

/** `workspace/slug`, lowercased, from a repository object (or `unknown`). */
function repositoryIdentity(
    repository: BitbucketRepository | null | undefined
): string | null {
    if (repository === null || repository === undefined) return null
    const fullName = repository.full_name
    if (typeof fullName === 'string' && fullName.trim() !== '') {
        return fullName.trim().toLowerCase()
    }
    const workspace = repository.workspace?.slug
    const slug = repository.name ?? repository.uuid
    return typeof workspace === 'string' &&
        workspace.trim() !== '' &&
        typeof slug === 'string' &&
        slug.trim() !== ''
        ? `${workspace}/${slug}`.toLowerCase()
        : null
}

/**
 * Whether the PR head lives in another repository (a fork).
 *
 * Bitbucket sends the source and destination repositories. When both
 * identities are present they must be equal; a missing source repository is
 * not buildable and is treated as a fork. Payloads that omit both are not
 * classified as forks.
 */
export function isForkBitbucketPullRequest(
    pullRequest: Pick<BitbucketPullRequest, 'source' | 'destination'>
): boolean {
    const source = repositoryIdentity(pullRequest.source?.repository)
    const target = repositoryIdentity(pullRequest.destination?.repository)
    if (source === null && target === null) return false
    if (source === null || target === null) return true
    return source !== target
}

/** The target repository's canonical web URL, whichever payload field carries it. */
export function bitbucketRepositoryUrl(
    pullRequest: Pick<BitbucketPullRequest, 'destination'>,
    repository: BitbucketRepository | null | undefined
): string | null {
    const candidates = [
        pullRequest.destination?.repository?.links?.html?.href,
        repository?.links?.html?.href,
    ]
    for (const candidate of candidates) {
        if (typeof candidate === 'string' && candidate.trim() !== '') {
            return candidate.trim()
        }
    }
    const fullName =
        pullRequest.destination?.repository?.full_name ?? repository?.full_name
    if (typeof fullName === 'string' && fullName.trim() !== '') {
        return `https://bitbucket.org/${fullName.trim().replace(/^\/+/, '')}`
    }
    return null
}

/** The pull request page, for the preview row's console link. */
export function bitbucketPullRequestUrl(
    pullRequest: Pick<BitbucketPullRequest, 'links'>
): string | null {
    const href = pullRequest.links?.html?.href
    return typeof href === 'string' && href.trim() !== '' ? href.trim() : null
}
