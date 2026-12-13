import { describe, expect, it } from 'vitest'

import {
    giteaPrLifecycleAction,
    giteaSkipLabel,
    isDraftPullRequest,
    isForkPullRequest,
} from './gitea-webhook-gates'

const ref = (overrides: Record<string, unknown> = {}) => ({
    ref: 'feature/x',
    sha: 'a'.repeat(40),
    repo: { id: 1, full_name: 'acme/app', fork: false },
    repo_id: 1,
    ...overrides,
})

describe('gitea webhook gates', () => {
    it('matches skip labels from either payload shape', () => {
        expect(giteaSkipLabel([{ name: 'No-Deploy' }])).toBe('no-deploy')
        expect(giteaSkipLabel([{ name: 'bug' }], ['preview:skip'])).toBe(
            'preview:skip'
        )
        expect(giteaSkipLabel([{ name: 'bug' }])).toBeNull()
    })

    it('recognizes the draft boolean and the title prefixes', () => {
        expect(isDraftPullRequest('Anything', { draft: true })).toBe(true)
        expect(
            isDraftPullRequest('Draft: Add checkout', { draft: false })
        ).toBe(true)
        expect(isDraftPullRequest('[WIP] Add checkout', { draft: false })).toBe(
            true
        )
        expect(isDraftPullRequest('Add checkout', { draft: false })).toBe(false)
    })

    it('treats a different head repository, a fork flag or a missing repo as a fork', () => {
        expect(isForkPullRequest({ head: ref(), base: ref() })).toBe(false)
        expect(
            isForkPullRequest({
                head: ref({
                    repo_id: 2,
                    repo: { id: 2, full_name: 'fork/app' },
                }),
                base: ref(),
            })
        ).toBe(true)
        expect(
            isForkPullRequest({
                head: ref({
                    repo: { id: 1, full_name: 'acme/app', fork: true },
                }),
                base: ref(),
            })
        ).toBe(true)
        expect(
            isForkPullRequest({ head: ref({ repo: null }), base: ref() })
        ).toBe(true)
    })

    it('maps Gitea actions, including closed+merged to merge', () => {
        const attributes = { state: 'open', merged: false, merged_at: null }
        expect(giteaPrLifecycleAction(attributes, 'opened')).toBe('open')
        expect(giteaPrLifecycleAction(attributes, 'reopened')).toBe('reopen')
        expect(giteaPrLifecycleAction(attributes, 'synchronized')).toBe(
            'update'
        )
        expect(giteaPrLifecycleAction(attributes, 'edited')).toBe('update')
        expect(giteaPrLifecycleAction(attributes, 'closed')).toBe('close')
        expect(
            giteaPrLifecycleAction(
                {
                    state: 'closed',
                    merged: true,
                    merged_at: '2026-12-05T10:00:00Z',
                },
                'closed'
            )
        ).toBe('merge')
        expect(giteaPrLifecycleAction(attributes, 'label_updated')).toBe(
            'ignored'
        )
    })
})
