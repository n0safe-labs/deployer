import { describe, expect, it } from 'vitest'

import {
    PAUSED_ENVIRONMENT,
    canDeployToEnvironment,
    isEnvironmentPaused,
} from '../environment-deployability'

describe('environment deployability', () => {
    it('blocks only an explicitly paused environment', () => {
        expect(canDeployToEnvironment({ isActive: true })).toBe(true)
        expect(canDeployToEnvironment({ isActive: false })).toBe(false)
    })

    it('does not block when the environment row is unknown', () => {
        expect(canDeployToEnvironment(undefined)).toBe(true)
        expect(canDeployToEnvironment(null)).toBe(true)
        expect(canDeployToEnvironment({})).toBe(true)
    })

    it('detects the pause flag used for the badge and the lock copy', () => {
        expect(isEnvironmentPaused({ isActive: false })).toBe(true)
        expect(isEnvironmentPaused({ isActive: true })).toBe(false)
        expect(isEnvironmentPaused(undefined)).toBe(false)
        expect(PAUSED_ENVIRONMENT.badge).toBe('paused')
        expect(PAUSED_ENVIRONMENT.reason).toContain('paused')
    })
})
