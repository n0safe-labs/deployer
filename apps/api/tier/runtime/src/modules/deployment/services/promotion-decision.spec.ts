import { describe, expect, it } from 'vitest'

import { decidePromotion } from './promotion-decision'

const stable = { name: 'production', kind: 'stable' } as const

describe('decidePromotion', () => {
    it('denies when the policy is disabled', () => {
        const decision = decidePromotion({
            settings: { 'promotion.enabled': false },
            role: 'owner',
            target: stable,
        })

        expect(decision).toEqual({
            allowed: false,
            code: 'disabled',
            reason: 'Promotion is disabled for this service or group.',
        })
    })

    it('denies when the service has no promotion settings at all', () => {
        const decision = decidePromotion({
            settings: {},
            role: 'owner',
            target: stable,
        })

        expect(decision.allowed).toBe(false)
        if (!decision.allowed) expect(decision.code).toBe('disabled')
    })

    it('allows an allowed role and a matching target kind', () => {
        const decision = decidePromotion({
            settings: {
                'promotion.enabled': true,
                'promotion.allowedRoles': ['owner', 'maintainer'],
                'promotion.targetKinds': ['stable'],
            },
            role: 'owner',
            target: stable,
        })

        expect(decision).toEqual({ allowed: true })
    })

    it('denies a role the policy does not list, with the evaluator reason', () => {
        const decision = decidePromotion({
            settings: {
                'promotion.enabled': true,
                'promotion.allowedRoles': ['owner', 'maintainer'],
                'promotion.targetKinds': ['stable'],
            },
            role: 'deployer',
            target: stable,
        })

        expect(decision).toEqual({
            allowed: false,
            code: 'role',
            reason: 'The deployer role cannot promote this service. Allowed roles: owner, maintainer.',
        })
    })

    it('denies a target kind the policy does not list', () => {
        const decision = decidePromotion({
            settings: {
                'promotion.enabled': true,
                'promotion.allowedRoles': ['owner'],
                'promotion.targetKinds': ['preview'],
            },
            role: 'owner',
            target: stable,
        })

        expect(decision.allowed).toBe(false)
        if (!decision.allowed) {
            expect(decision.code).toBe('target')
            expect(decision.reason).toBe(
                'Promotions can only target preview environments.'
            )
        }
    })

    it('denies an actor with no project role', () => {
        const decision = decidePromotion({
            settings: { 'promotion.enabled': true },
            role: null,
            target: stable,
        })

        expect(decision.allowed).toBe(false)
        if (!decision.allowed) expect(decision.code).toBe('no-role')
    })
})
