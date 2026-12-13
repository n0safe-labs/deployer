import type { ReleaseCommitMeta, ReleaseSource } from '@deployer/bff-contracts'

/**
 * What the BFF can honestly say about the commit a release ran.
 *
 * The runtime stored the commit sha and the repository, never the author, so
 * `authorName` is always `null` and `authorKnown` always `false`: an author is
 * never invented here. `url` is the provider's commit page when the source is a
 * linkable git provider and a repository URL was recorded; otherwise it is
 * `null`, and `reason` says which fact the screen is looking at.
 */

const NO_LINK_REASON =
    'The runtime stored the commit sha but no linkable repository URL, and the commit author was never stored.'
const LINKED_REASON =
    "The provider event stored the commit ref and repository, not the commit author; open the commit link for the provider's metadata."

/** The provider's commit-page path for a sha, or `null` when the source has no linkable page. */
function commitPathOf(source: ReleaseSource, sha: string): string | null {
    switch (source) {
        case 'github':
        case 'gitea':
            return `/commit/${sha}`
        case 'gitlab':
            return `/-/commit/${sha}`
        case 'bitbucket':
            return `/commits/${sha}`
        default:
            return null
    }
}

/** The repository URL without a trailing `/` or `.git`, or `null` when none was recorded. */
function repositoryBaseOf(repositoryUrl: string | null): string | null {
    if (repositoryUrl === null) return null
    let base = repositoryUrl.trim().replace(/\/+$/, '')
    if (base.endsWith('.git')) base = base.slice(0, -'.git'.length)
    base = base.replace(/\/+$/, '')
    return base === '' ? null : base
}

export function commitInfoOf(input: {
    source: ReleaseSource
    repositoryUrl: string | null
    commit: string | null
}): ReleaseCommitMeta | null {
    const sha = input.commit?.trim() ?? ''
    if (sha === '') return null

    const path = commitPathOf(input.source, sha)
    const base = repositoryBaseOf(input.repositoryUrl)
    const url = path !== null && base !== null ? `${base}${path}` : null

    return {
        sha,
        url,
        authorName: null,
        authorKnown: false,
        reason: url === null ? NO_LINK_REASON : LINKED_REASON,
    }
}
