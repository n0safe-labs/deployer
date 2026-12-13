import { describe, expect, it } from 'vitest'

import { commitInfoOf } from './commit-info'

const SHA = 'abcdef1234567890'
const LINKED_REASON =
    "The provider event stored the commit ref and repository, not the commit author; open the commit link for the provider's metadata."
const NO_LINK_REASON =
    'The runtime stored the commit sha but no linkable repository URL, and the commit author was never stored.'

describe('commitInfoOf', () => {
    it('links a github commit', () => {
        expect(
            commitInfoOf({
                source: 'github',
                repositoryUrl: 'https://github.com/acme/api',
                commit: SHA,
            })
        ).toEqual({
            sha: SHA,
            url: `https://github.com/acme/api/commit/${SHA}`,
            authorName: null,
            authorKnown: false,
            reason: LINKED_REASON,
        })
    })

    it('links a gitlab commit', () => {
        expect(
            commitInfoOf({
                source: 'gitlab',
                repositoryUrl: 'https://gitlab.com/acme/api',
                commit: SHA,
            })?.url
        ).toBe(`https://gitlab.com/acme/api/-/commit/${SHA}`)
    })

    it('links a gitea commit', () => {
        expect(
            commitInfoOf({
                source: 'gitea',
                repositoryUrl: 'https://gitea.example.com/acme/api',
                commit: SHA,
            })?.url
        ).toBe(`https://gitea.example.com/acme/api/commit/${SHA}`)
    })

    it('links a bitbucket commit', () => {
        expect(
            commitInfoOf({
                source: 'bitbucket',
                repositoryUrl: 'https://bitbucket.org/acme/api',
                commit: SHA,
            })?.url
        ).toBe(`https://bitbucket.org/acme/api/commits/${SHA}`)
    })

    it('strips a trailing .git and slash from the repository URL', () => {
        expect(
            commitInfoOf({
                source: 'github',
                repositoryUrl: 'https://github.com/acme/api.git/',
                commit: SHA,
            })?.url
        ).toBe(`https://github.com/acme/api/commit/${SHA}`)
    })

    it('gives an upload no link and says why, without inventing an author', () => {
        expect(
            commitInfoOf({
                source: 'upload',
                repositoryUrl: null,
                commit: SHA,
            })
        ).toEqual({
            sha: SHA,
            url: null,
            authorName: null,
            authorKnown: false,
            reason: NO_LINK_REASON,
        })
    })

    it('gives a custom source no link even with a repository URL', () => {
        const meta = commitInfoOf({
            source: 'custom',
            repositoryUrl: 'https://example.com/acme/api',
            commit: SHA,
        })

        expect(meta?.url).toBeNull()
        expect(meta?.reason).toBe(NO_LINK_REASON)
    })

    it('gives a git provider no link when no repository URL was recorded', () => {
        const meta = commitInfoOf({
            source: 'github',
            repositoryUrl: null,
            commit: SHA,
        })

        expect(meta?.url).toBeNull()
        expect(meta?.reason).toBe(NO_LINK_REASON)
    })

    it('returns null when no commit was stored', () => {
        expect(
            commitInfoOf({
                source: 'github',
                repositoryUrl: 'https://github.com/acme/api',
                commit: null,
            })
        ).toBeNull()
        expect(
            commitInfoOf({
                source: 'github',
                repositoryUrl: 'https://github.com/acme/api',
                commit: '  ',
            })
        ).toBeNull()
    })
})
