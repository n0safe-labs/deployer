import { describe, expect, it } from 'vitest'

import { evaluateReleaseRollbackGate } from './release-rollback.gate'

describe('release rollback gate', () => {
    it('leaves non-rollback jobs alone', () => {
        expect(
            evaluateReleaseRollbackGate({
                jobType: 'deploy',
                settings: { 'releases.rollback': { enabled: false } },
            })
        ).toEqual({ allowed: true })
    })

    it('allows a rollback when the setting is absent', () => {
        expect(
            evaluateReleaseRollbackGate({ jobType: 'rollback', settings: {} })
        ).toEqual({ allowed: true })
    })

    it('allows a rollback when the policy enables it', () => {
        expect(
            evaluateReleaseRollbackGate({
                jobType: 'rollback',
                settings: {
                    'releases.rollback': {
                        enabled: true,
                        strategy: 'previous-release',
                    },
                },
            })
        ).toEqual({ allowed: true })
    })

    it('refuses a rollback when the saved policy disables it', () => {
        const decision = evaluateReleaseRollbackGate({
            jobType: 'rollback',
            settings: { 'releases.rollback': { enabled: false } },
        })
        expect(decision.allowed).toBe(false)
        expect(!decision.allowed && decision.reason).toContain(
            'disables rollbacks'
        )
    })

    it('ignores a malformed setting instead of inventing a refusal', () => {
        expect(
            evaluateReleaseRollbackGate({
                jobType: 'rollback',
                settings: { 'releases.rollback': 'off' },
            })
        ).toEqual({ allowed: true })
    })
})
