import { describe, expect, it } from 'vitest'

import {
    ENVIRONMENT_PAUSE_CONSEQUENCE,
    canPauseEnvironment,
    canResumeEnvironment,
    isEnvironmentPaused,
    pauseConfirmation,
    pauseViewFromState,
    resumeConfirmation,
    toEnvironmentPauseView,
    toEnvironmentPauseViews,
} from './model'

describe('environment pause model', () => {
    it('reads a paused row from the service read shape (`active: false`)', () => {
        const view = toEnvironmentPauseView({
            id: 'env-1',
            name: 'staging',
            active: false,
            status: 'inactive',
        })

        expect(view).toMatchObject({
            environmentId: 'env-1',
            name: 'staging',
            paused: true,
            state: 'paused',
            statusLabel: 'Paused',
        })
        expect(canPauseEnvironment(view)).toBe(false)
        expect(canResumeEnvironment(view)).toBe(true)
    })

    it('reads a running row from the project read shape (`isActive: true`)', () => {
        const view = toEnvironmentPauseView({
            id: 'env-2',
            name: 'production',
            isActive: true,
            status: 'healthy',
        })

        expect(view).toMatchObject({
            paused: false,
            state: 'running',
            statusLabel: 'Running',
        })
        expect(canPauseEnvironment(view)).toBe(true)
        expect(canResumeEnvironment(view)).toBe(false)
    })

    it('keeps paused rows visible instead of filtering them out', () => {
        const views = toEnvironmentPauseViews([
            { id: 'env-1', name: 'production', active: true },
            { id: 'env-2', name: 'staging', active: false },
            { id: 'env-3', name: 'qa', isActive: false },
        ])

        expect(views.map((view) => view.name)).toEqual([
            'production',
            'staging',
            'qa',
        ])
        expect(views.map((view) => view.state)).toEqual([
            'running',
            'paused',
            'paused',
        ])
    })

    it('does not invent a pause when no active flag was read', () => {
        expect(isEnvironmentPaused({ id: 'env-1', name: 'qa' })).toBe(false)
    })

    it('maps the pause-state read onto the same view words', () => {
        expect(
            pauseViewFromState({
                environmentId: 'env-1',
                name: 'staging',
                isActive: false,
                status: 'inactive',
                pausedAt: '2026-12-14T00:00:00.000Z',
                pausedBy: 'user-1',
                pausedStatus: 'healthy',
            })
        ).toMatchObject({ paused: true, state: 'paused' })
        expect(
            pauseViewFromState({
                environmentId: 'env-1',
                name: 'staging',
                isActive: true,
                status: 'healthy',
                pausedAt: null,
                pausedBy: null,
                pausedStatus: null,
            })
        ).toMatchObject({ paused: false, state: 'running' })
    })

    it('states the consequence before a pause is applied', () => {
        const copy = pauseConfirmation('staging')

        expect(copy.title).toBe('Pause staging?')
        expect(copy.confirmLabel).toBe('Pause staging')
        expect(copy.consequence).toBe(ENVIRONMENT_PAUSE_CONSEQUENCE)
        expect(copy.consequence).toBe(
            'Running services keep serving. New deployments and replica scale changes are refused until this environment is resumed.'
        )
    })

    it('states what resume restores', () => {
        const copy = resumeConfirmation('staging')

        expect(copy.title).toBe('Resume staging?')
        expect(copy.consequence).toContain(
            'New deployments and replica scale changes will be allowed again'
        )
    })
})
