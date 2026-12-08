import { describe, expect, it } from 'vitest'

import {
    promotableTargets,
    promotionGateOf,
    promotionTargetReason,
    type PromotionPolicyView,
} from './promotion-gate'

const policy = (
    overrides: Partial<PromotionPolicyView> = {}
): PromotionPolicyView => ({
    enabled: true,
    allowedRoles: ['owner', 'maintainer'],
    targetKinds: [],
    viewerRole: 'owner',
    canPromote: true,
    ...overrides,
})

const UNKNOWN_REASON =
    'The promotion policy could not be checked. Reload the page before promoting.'

describe('promotionGateOf', () => {
    it('is checking while the settings read is in flight, even when failed', () => {
        expect(promotionGateOf(policy(), true, false)).toEqual({
            state: 'checking',
        })
        expect(promotionGateOf(undefined, true, true)).toEqual({
            state: 'checking',
        })
    })

    it('is unknown when the policy read failed', () => {
        expect(promotionGateOf(undefined, false, true)).toEqual({
            state: 'unknown',
            reason: UNKNOWN_REASON,
        })
        // A cached block must not survive a failed refresh: fail closed.
        expect(promotionGateOf(policy(), false, true)).toEqual({
            state: 'unknown',
            reason: UNKNOWN_REASON,
        })
    })

    it('is unknown when the response carries no promotion block', () => {
        expect(promotionGateOf(undefined, false, false)).toEqual({
            state: 'unknown',
            reason: UNKNOWN_REASON,
        })
    })

    it('is blocked when the server says the caller may not promote', () => {
        expect(
            promotionGateOf(policy({ canPromote: false }), false, false)
        ).toEqual({
            state: 'blocked',
            reason: 'Promotion is disabled for this service.',
        })
    })

    it('keeps the server reason when one is given', () => {
        const reason =
            'The member role cannot promote this service. Allowed roles: owner, maintainer.'
        expect(
            promotionGateOf(
                policy({
                    canPromote: false,
                    viewerRole: 'member',
                    disabledReason: reason,
                }),
                false,
                false
            )
        ).toEqual({ state: 'blocked', reason })
    })

    it('is allowed and carries the policy when the caller may promote', () => {
        const view = policy()
        expect(promotionGateOf(view, false, false)).toEqual({
            state: 'allowed',
            promotion: view,
        })
    })
})

describe('promotionTargetReason', () => {
    it('allows every target when the allowlist is empty', () => {
        const view = policy({ targetKinds: [] })
        expect(promotionTargetReason({ kind: 'stable' }, view)).toBeNull()
        expect(promotionTargetReason({ kind: 'preview' }, view)).toBeNull()
        expect(promotionTargetReason({}, view)).toBeNull()
    })

    it('allows a target whose kind is on the allowlist', () => {
        const view = policy({ targetKinds: ['stable', 'preview'] })
        expect(promotionTargetReason({ kind: 'preview' }, view)).toBeNull()
    })

    it('refuses a target whose kind is not on the allowlist', () => {
        const view = policy({ targetKinds: ['stable'] })
        expect(promotionTargetReason({ kind: 'ephemeral' }, view)).toBe(
            'Promotions can only target stable environments.'
        )
    })

    it('refuses a target with no kind when the allowlist is non-empty', () => {
        const view = policy({ targetKinds: ['stable'] })
        expect(promotionTargetReason({}, view)).toBe(
            'Promotions can only target stable environments.'
        )
        expect(promotionTargetReason({ kind: null }, view)).toBe(
            'Promotions can only target stable environments.'
        )
    })

    it('names every allowed kind in the reason', () => {
        const view = policy({ targetKinds: ['stable', 'preview'] })
        expect(promotionTargetReason({ kind: 'ephemeral' }, view)).toBe(
            'Promotions can only target stable, preview environments.'
        )
    })

    it('does not filter when the policy is not known', () => {
        expect(promotionTargetReason({ kind: 'stable' }, undefined)).toBeNull()
    })
})

describe('promotableTargets', () => {
    const targets: readonly { id: string; kind?: string }[] = [
        { id: 'a', kind: 'stable' },
        { id: 'b', kind: 'ephemeral' },
        { id: 'c', kind: 'preview' },
        { id: 'd' },
    ]

    it('keeps every target when the allowlist is empty', () => {
        expect(promotableTargets(targets, policy())).toEqual(targets)
    })

    it('keeps only the allowed kinds, in their original order', () => {
        expect(
            promotableTargets(targets, policy({ targetKinds: ['stable'] }))
        ).toEqual([{ id: 'a', kind: 'stable' }])
    })

    it('keeps the list when the policy is not readable', () => {
        expect(promotableTargets(targets, undefined)).toEqual(targets)
    })
})
