import { describe, expect, it } from 'vitest'

import {
    bitbucketRepositoryUrl,
    bitbucketSkipLabel,
    isDraftBitbucketPullRequest,
    isForkBitbucketPullRequest,
} from './bitbucket-webhook-gates'

describe('Bitbucket webhook gates', () => {
    it('recognizes skip labels as objects or strings', () => {
        expect(bitbucketSkipLabel([{ name: 'No-Deploy' }])).toBe('no-deploy')
        expect(bitbucketSkipLabel([], ['preview:skip'])).toBe('preview:skip')
        expect(bitbucketSkipLabel([{ title: 'backend' }])).toBeNull()
    })

    it('treats a draft boolean or a Draft:/WIP: title as a draft', () => {
        expect(isDraftBitbucketPullRequest('Add checkout', true)).toBe(true)
        expect(isDraftBitbucketPullRequest('WIP: add checkout', false)).toBe(
            true
        )
        expect(
            isDraftBitbucketPullRequest('Draft: add checkout', undefined)
        ).toBe(true)
        expect(isDraftBitbucketPullRequest('Add checkout', false)).toBe(false)
    })

    it('classifies a different source repository as a fork, including a deleted source', () => {
        expect(
            isForkBitbucketPullRequest({
                source: {
                    repository: { full_name: 'acme/app' },
                },
                destination: {
                    repository: { full_name: 'acme/app' },
                },
            })
        ).toBe(false)
        expect(
            isForkBitbucketPullRequest({
                source: {
                    repository: { full_name: 'someone/app' },
                },
                destination: {
                    repository: { full_name: 'acme/app' },
                },
            })
        ).toBe(true)
        expect(
            isForkBitbucketPullRequest({
                source: { repository: null },
                destination: {
                    repository: { full_name: 'acme/app' },
                },
            })
        ).toBe(true)
        expect(
            isForkBitbucketPullRequest({
                source: {},
                destination: {},
            })
        ).toBe(false)
    })

    it('prefers the destination repository URL and falls back to full_name', () => {
        expect(
            bitbucketRepositoryUrl(
                {
                    destination: {
                        repository: {
                            full_name: 'acme/app',
                        },
                    },
                },
                null
            )
        ).toBe('https://bitbucket.org/acme/app')
        expect(
            bitbucketRepositoryUrl(
                {
                    destination: {
                        repository: {
                            links: {
                                html: {
                                    href: 'https://bitbucket.org/acme/app',
                                },
                            },
                        },
                    },
                },
                null
            )
        ).toBe('https://bitbucket.org/acme/app')
    })
})
