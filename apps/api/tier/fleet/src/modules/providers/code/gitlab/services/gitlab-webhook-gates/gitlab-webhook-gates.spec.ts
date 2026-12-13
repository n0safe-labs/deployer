import { describe, expect, it } from 'vitest'

import {
    gitlabMrLifecycleAction,
    gitlabSkipLabel,
    isDraftMergeRequest,
    isForkMergeRequest,
} from './gitlab-webhook-gates'

describe('gitlab webhook gates', () => {
    it('recognizes the skip labels GitLab sends as objects or strings', () => {
        expect(gitlabSkipLabel([{ title: 'No-Deploy' }])).toBe('no-deploy')
        expect(gitlabSkipLabel([], ['preview:skip'])).toBe('preview:skip')
        expect(gitlabSkipLabel([{ title: 'backend' }])).toBeNull()
    })

    it('treats a draft boolean or a Draft:/WIP: title as a draft', () => {
        expect(isDraftMergeRequest('Add checkout', { draft: true })).toBe(true)
        expect(
            isDraftMergeRequest('WIP: add checkout', {
                work_in_progress: false,
            })
        ).toBe(true)
        expect(
            isDraftMergeRequest('Draft: add checkout', { draft: false })
        ).toBe(true)
        expect(
            isDraftMergeRequest('Add checkout', {
                draft: false,
                work_in_progress: false,
            })
        ).toBe(false)
    })

    it('classifies cross-project merge requests as forks, including a deleted source', () => {
        expect(
            isForkMergeRequest({
                source_project_id: 1,
                target_project_id: 1,
            })
        ).toBe(false)
        expect(
            isForkMergeRequest({
                source_project_id: 2,
                target_project_id: 1,
            })
        ).toBe(true)
        expect(
            isForkMergeRequest({
                source_project_id: null,
                target_project_id: 1,
            })
        ).toBe(true)
        expect(isForkMergeRequest({})).toBe(false)
    })

    it('normalizes action first, then state, and ignores code-less actions', () => {
        expect(gitlabMrLifecycleAction({ action: 'open' })).toBe('open')
        expect(gitlabMrLifecycleAction({ action: 'merge' })).toBe('merge')
        expect(gitlabMrLifecycleAction({ action: 'approved' })).toBe('ignored')
        expect(gitlabMrLifecycleAction({ state: 'opened' })).toBe('open')
        expect(gitlabMrLifecycleAction({ state: 'closed' })).toBe('close')
        expect(gitlabMrLifecycleAction({ state: 'merged' })).toBe('merge')
        expect(gitlabMrLifecycleAction({ state: 'locked' })).toBe('ignored')
    })
})
