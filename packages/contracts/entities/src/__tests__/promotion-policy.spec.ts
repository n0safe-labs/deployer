import { describe, expect, it } from 'vitest'

import {
    PROMOTION_POLICY_DEFAULTS,
    evaluatePromotion,
    resolvePromotionPolicy,
    type PromotionActor,
    type PromotionDenialCode,
    type PromotionPolicy,
} from '../entities/settings/promotion-policy'

const enabled = (
    overrides: Partial<PromotionPolicy> = {}
): PromotionPolicy => ({
    ...PROMOTION_POLICY_DEFAULTS,
    enabled: true,
    ...overrides,
})

const CASES: readonly {
    readonly name: string
    readonly policy: PromotionPolicy
    readonly actor: PromotionActor
    readonly target?: {
        readonly name?: string | null
        readonly kind?: string | null
    }
    readonly code: PromotionDenialCode | null
}[] = [
    {
        name: 'is disabled by default',
        policy: PROMOTION_POLICY_DEFAULTS,
        actor: { role: 'owner' },
        code: 'disabled',
    },
    {
        name: 'allows an enabled service for an allowed role',
        policy: enabled(),
        actor: { role: 'maintainer' },
        code: null,
    },
    {
        name: 'denies a role outside the allowlist',
        policy: enabled({ allowedRoles: ['deployer'] }),
        actor: { role: 'member' },
        code: 'role',
    },
    {
        name: 'denies an actor with no role',
        policy: enabled(),
        actor: { role: null },
        code: 'no-role',
    },
    {
        name: 'denies a supplied capability set without deployment:promote',
        policy: enabled(),
        actor: { role: 'owner', capabilities: ['deployment:create'] },
        code: 'capability',
    },
    {
        name: 'denies a target kind outside the allowlist',
        policy: enabled({ targetKinds: ['stable'] }),
        actor: { role: 'owner' },
        target: { name: 'qa', kind: 'preview' },
        code: 'target',
    },
]

describe('resolvePromotionPolicy', () => {
    it('falls back to a disabled policy with owner and maintainer allowed', () => {
        expect(resolvePromotionPolicy({})).toEqual({
            enabled: false,
            allowedRoles: ['owner', 'maintainer'],
            targetKinds: [],
        })
    })

    it('only reads a boolean true as enabled', () => {
        for (const value of ['true', 1, {}, [], null, undefined]) {
            expect(
                resolvePromotionPolicy({ 'promotion.enabled': value }).enabled
            ).toBe(false)
        }
        expect(
            resolvePromotionPolicy({ 'promotion.enabled': true }).enabled
        ).toBe(true)
    })

    it('ignores unknown roles and kinds, and falls back when the value is not a list', () => {
        expect(
            resolvePromotionPolicy({
                'promotion.allowedRoles': ['deployer', 'admin', 3, null],
                'promotion.targetKinds': ['preview', 'blue'],
            })
        ).toEqual({
            enabled: false,
            allowedRoles: ['deployer'],
            targetKinds: ['preview'],
        })

        expect(
            resolvePromotionPolicy({
                'promotion.allowedRoles': 'owner',
                'promotion.targetKinds': 'stable',
            })
        ).toEqual({
            enabled: false,
            allowedRoles: ['owner', 'maintainer'],
            targetKinds: [],
        })
    })

    it('keeps an explicitly empty role list, which allows nobody', () => {
        expect(
            resolvePromotionPolicy({ 'promotion.allowedRoles': [] })
                .allowedRoles
        ).toEqual([])
    })
})

describe('evaluatePromotion', () => {
    it.each(CASES)('$name', ({ policy, actor, target, code }) => {
        const decision = evaluatePromotion({ policy, actor, target })
        expect(decision.allowed).toBe(code === null)
        if (code !== null) expect(decision).toMatchObject({ code })
    })

    it('names the role and the allowed roles when it refuses a role', () => {
        const decision = evaluatePromotion({
            policy: enabled({ allowedRoles: ['deployer'] }),
            actor: { role: 'member' },
        })

        if (decision.allowed) throw new Error('expected a denial')
        expect(decision.reason).toContain('member')
        expect(decision.reason).toContain('deployer')
    })

    it('denies every role when the allowed role list is empty', () => {
        for (const role of ['owner', 'maintainer', 'deployer', 'member']) {
            expect(
                evaluatePromotion({
                    policy: enabled({ allowedRoles: [] }),
                    actor: { role },
                })
            ).toMatchObject({ allowed: false, code: 'role' })
        }
    })

    it('allows a target of any kind when the kind list is empty', () => {
        for (const kind of ['stable', 'preview', 'ephemeral', 'blue', null]) {
            expect(
                evaluatePromotion({
                    policy: enabled(),
                    actor: { role: 'owner' },
                    target: { name: 'prod', kind },
                })
            ).toEqual({ allowed: true })
        }
    })

    it('allows a target whose kind is in a non-empty allowlist', () => {
        expect(
            evaluatePromotion({
                policy: enabled({ targetKinds: ['stable', 'preview'] }),
                actor: { role: 'owner' },
                target: { name: 'prod', kind: 'stable' },
            })
        ).toEqual({ allowed: true })
    })
})
