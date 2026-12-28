import { Effect } from 'effect'
import { describe, expect, it } from 'vitest'

import {
    allCeiling,
    ceilingRefusal,
    intersectCeilings,
    type Ceiling,
    type Permission,
    type Risk,
    type Scope,
} from '@deployer/auth/authz'
import { authzGate } from '@deployer/nest-effect/authz'

/**
 * P-DELEG and P-FAILCLOSED (`SEC-098`).
 *
 * P-DELEG: a chain of `onBehalfOf` hops may only NARROW. Each hop intersects the ceiling, so the final result must refuse
 * everything either hop refuses — an intersection that ever allowed more than its inputs would be a delegation that
 * hands out authority nobody has.
 *
 * P-FAILCLOSED: an authorization resolver that throws is an outage. In `enforce` the request must stop (503, never the
 * handler); in `shadow` it may run — shadow is defined as "never changes the outcome" — but the would-deny must be
 * reported, so a resolver that is down is visible instead of silently quiet.
 */

function prng(seed: number): () => number {
    let state = seed >>> 0
    return () => {
        state = (state + 0x6d2b79f5) >>> 0
        let t = Math.imul(state ^ (state >>> 15), 1 | state)
        t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t
        return ((t ^ (t >>> 14)) >>> 0) / 4_294_967_296
    }
}

const pick = <T>(random: () => number, values: readonly T[]): T =>
    values[Math.floor(random() * values.length)] as T

const PERMISSION_NAMES: readonly Permission[] = [
    'service:read',
    'service:deploy',
    'secret:reveal',
    'user:delete',
]
const RISKS: readonly Risk[] = [
    'read',
    'write',
    'destructive',
    'reveal',
    'admin',
]
const SCOPES: readonly Scope[] = [
    { kind: 'platform' },
    { kind: 'project', id: 'p-1' },
    { kind: 'project', id: 'p-2' },
    { kind: 'service', id: 's-1' },
]

function randomCeiling(random: () => number): Ceiling {
    const roll = random()
    if (roll < 0.25) return allCeiling()
    return {
        kind: 'scoped',
        ...(random() < 0.5
            ? {
                  permissions: PERMISSION_NAMES.filter(() => random() < 0.5),
              }
            : {}),
        ...(random() < 0.5
            ? { scopes: SCOPES.filter(() => random() < 0.5) }
            : {}),
        ...(random() < 0.4 ? { maxRisk: pick(random, RISKS) } : {}),
        ...(random() < 0.3 ? { readOnly: true } : {}),
    }
}

const allows = (
    ceiling: Ceiling,
    permission: Permission,
    risk: Risk,
    scope: Scope
): boolean => ceilingRefusal({ ceiling, permission, risk, scope }) === null

describe('P-DELEG: a delegated chain only narrows (SEC-098)', () => {
    it('a hop intersection allows nothing either hop refuses', () => {
        const random = prng(98_001)
        const violations: string[] = []

        for (let draw = 0; draw < 2_000; draw += 1) {
            const first = randomCeiling(random)
            const second = randomCeiling(random)
            const delegated = intersectCeilings(first, second)

            for (const permission of PERMISSION_NAMES) {
                for (const risk of RISKS) {
                    for (const scope of SCOPES) {
                        if (!allows(delegated, permission, risk, scope))
                            continue
                        if (
                            !allows(first, permission, risk, scope) ||
                            !allows(second, permission, risk, scope)
                        ) {
                            violations.push(
                                `${permission}@${scope.kind}:${scope.id ?? ''} escaped a hop`
                            )
                        }
                    }
                }
            }
        }

        expect(violations).toEqual([])
    })

    it('intersection is commutative and idempotent', () => {
        const random = prng(98_002)
        for (let draw = 0; draw < 200; draw += 1) {
            const a = randomCeiling(random)
            const b = randomCeiling(random)
            expect(intersectCeilings(a, b)).toEqual(intersectCeilings(b, a))
            expect(intersectCeilings(a, a)).toEqual(a)
        }
    })

    it('a read-only or expired hop still refuses a mutation after the intersection', () => {
        const scoped: Ceiling = {
            kind: 'scoped',
            permissions: ['service:deploy'],
            scopes: [{ kind: 'project', id: 'p-1' }],
        }

        expect(
            allows(
                intersectCeilings(scoped, { kind: 'scoped', readOnly: true }),
                'service:deploy',
                'write',
                { kind: 'project', id: 'p-1' }
            )
        ).toBe(false)
        expect(
            allows(
                intersectCeilings(scoped, {
                    kind: 'scoped',
                    expiresAt: new Date(0),
                }),
                'service:deploy',
                'write',
                { kind: 'project', id: 'p-1' }
            )
        ).toBe(false)
    })
})

describe('P-FAILCLOSED: a resolver that throws never allows (SEC-098)', () => {
    const declaration = {
        permission: 'service:deploy' as const,
        scope: { kind: 'service' as const, id: 's-1' },
    }

    const procedure = {
        '~orpc': {
            handler: () => undefined,
            orderedMiddlewares: [],
            meta: { authz: declaration },
        },
    }

    const context = {
        auth: { user: { id: 'u-1', role: 'admin' } },
    }

    const throwingStore = {
        capabilities: () => Effect.die(new Error('postgres down')),
    }

    it('stops the request with 503 in enforce mode and never calls the handler', async () => {
        let handled = false
        const gate = authzGate({ store: throwingStore, mode: 'enforce' })

        await expect(
            gate(
                {
                    procedure,
                    context,
                    path: ['service', 'deploy'],
                    next: () => {
                        handled = true
                        return 'ran'
                    },
                },
                { serviceId: 's-1' }
            )
        ).rejects.toMatchObject({ code: 'SERVICE_UNAVAILABLE' })

        expect(handled).toBe(false)
    })

    it('still runs in shadow, because shadow must never change the outcome, and reports the failure', async () => {
        const decisions: { allowed: boolean; reason: string }[] = []
        const gate = authzGate({
            store: throwingStore,
            mode: 'shadow',
            onDecision: (event) =>
                decisions.push({
                    allowed: event.decision.allowed,
                    reason: event.decision.reason,
                }),
        })

        const result = await gate(
            {
                procedure,
                context,
                path: ['service', 'deploy'],
                next: () => 'ran',
            },
            { serviceId: 's-1' }
        )

        expect(result).toBe('ran')
        // Two rows are correct: the outage, then the would-deny the empty capability set produced. The first is the
        // diagnosis; the second is what the flip would do while the resolver is down.
        expect(decisions[0]).toEqual({
            allowed: false,
            reason: 'authorization unavailable',
        })
    })
})
