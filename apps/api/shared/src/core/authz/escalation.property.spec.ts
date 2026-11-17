import { describe, expect, it } from 'vitest'

import {
    PLATFORM_ROLE_ORDER,
    SYSTEM_ROLES_TABLE,
    capabilitiesOfRole,
    rankInRoles,
    refuseRoleGrant,
    type Permission,
} from '@deployer/auth/authz'
import {
    assertGrantable,
    type GrantRequest,
    type GrantorFacts,
} from '@deployer/auth/permissions'

/**
 * P-ESC: no escalation through grants, roles, invites or tokens (`SEC-093`).
 *
 * The property, on the rule every writer shares (`SEC-054`): for any grantor A and any grant request G that
 * `assertGrantable` ACCEPTS, every permission G hands out is already held by A. Consequences asserted here: a sequence of
 * accepted grants leaves the actor's accumulated set inside its starting set, an invitation cannot mint the reserved
 * root role, and a grantor cannot hand out a capability it lacks.
 *
 * fast-check is not a dependency of this repo, so the generator is a seeded PRNG: deterministic (a failure reproduces),
 * no new package, and the space (10 roles × ~45 permissions) is small enough that a few thousand draws cover it.
 */

/** mulberry32: deterministic, adequate for a case generator. */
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

const ROLES = Object.keys(SYSTEM_ROLES_TABLE)
const ROOT = 'superAdmin'

/**
 * The rank rule's domain is PLATFORM role assignment. A project role is not comparable with a platform one: granting
 * `member` on a project hands out project capabilities, which a platform actor's own set says nothing about — that is
 * the capability cap's job (`assertGrantable`), not a rank comparison.
 */
const PLATFORM_ROLES = ROLES.filter(
    (role) => SYSTEM_ROLES_TABLE[role]?.scope === 'platform'
)

const held = (role: string): ReadonlySet<Permission> =>
    new Set(capabilitiesOfRole(role))

const grantable = (actorRole: string, grantedRole: string): boolean =>
    refuseRoleGrant({ actorRole, grantedRole }) === null

/** The grantor facts for a role, as every writer builds them. */
const grantorOf = (role: string): GrantorFacts => ({
    permissions: capabilitiesOfRole(role),
    rank: rankInRoles(SYSTEM_ROLES_TABLE, role),
    role,
})

const SOURCES = ['assign', 'invite', 'token'] as const

/** A request that hands out `grantedRole` in the scope that role is declared for. */
function requestFor(
    grantedRole: string,
    source: (typeof SOURCES)[number]
): GrantRequest {
    return {
        effect: 'allow',
        target: { kind: 'role', role: grantedRole },
        permissions: capabilitiesOfRole(grantedRole),
        scope: { kind: SYSTEM_ROLES_TABLE[grantedRole]?.scope ?? 'platform' },
        rank: rankInRoles(SYSTEM_ROLES_TABLE, grantedRole),
        source,
    }
}

describe('P-ESC: assertGrantable never hands out what the grantor lacks (SEC-093)', () => {
    it('every accepted grant is a subset of the grantor’s capabilities', () => {
        const random = prng(20261117)
        const violations: string[] = []

        for (let draw = 0; draw < 4_000; draw += 1) {
            const actorRole = pick(random, ROLES)
            const grantedRole = pick(random, ROLES)
            const source = pick(random, SOURCES)
            const request = requestFor(grantedRole, source)
            const refusal = assertGrantable({
                grantor: grantorOf(actorRole),
                request,
            })
            if (refusal !== null) continue

            const actor = held(actorRole)
            const outside = request.permissions.filter(
                (permission) => !actor.has(permission as Permission)
            )
            if (outside.length > 0) {
                violations.push(
                    `${actorRole} may grant ${grantedRole} via ${source} (outside: ${outside.join(', ')})`
                )
            }
        }

        expect(violations).toEqual([])
    })

    it('an accepted sequence never grows the grantor’s reachable set', () => {
        const random = prng(424242)
        const violations: string[] = []

        for (let sequence = 0; sequence < 500; sequence += 1) {
            const start = pick(random, ROLES)
            const accumulated = new Set(held(start))
            let grantor = grantorOf(start)

            for (let step = 0; step < 8; step += 1) {
                const candidate = pick(random, ROLES)
                const request = requestFor(candidate, pick(random, SOURCES))
                if (assertGrantable({ grantor, request }) !== null) continue
                for (const permission of request.permissions) {
                    if (!accumulated.has(permission as Permission)) {
                        violations.push(
                            `${start} gained ${permission} via ${candidate}`
                        )
                    }
                    accumulated.add(permission as Permission)
                }
                // The grantor's own set is what the next request is capped by: it grew, if at all, by grants it already
                // held, so the property stays meaningful under a repeated grant.
                grantor = {
                    ...grantor,
                    permissions: [...accumulated],
                }
            }
        }

        expect(violations).toEqual([])
    })

    it('refuses a capability the grantor does not hold, naming it', () => {
        expect(
            assertGrantable({
                grantor: grantorOf('viewer'),
                request: requestFor('maintainer', 'assign'),
            })
        ).toMatchObject({ code: 'not-held' })
    })

    it('an invitation can never mint the reserved root role', () => {
        for (const role of ROLES) {
            const request = requestFor(ROOT, 'invite')
            const refusal = assertGrantable({
                grantor: grantorOf(role),
                request,
            })
            expect(refusal).not.toBeNull()
        }
        // Only the root may grant the root, and never through an invite.
        expect(
            assertGrantable({
                grantor: grantorOf(ROOT),
                request: requestFor(ROOT, 'assign'),
            })
        ).toBeNull()
        expect(
            assertGrantable({
                grantor: grantorOf(ROOT),
                request: requestFor(ROOT, 'invite'),
            })
        ).toMatchObject({ code: 'reserved-role' })
    })

    it('the recovery path is the one documented exception, and is not an HTTP source', () => {
        expect(
            assertGrantable({
                grantor: grantorOf('user'),
                request: { ...requestFor(ROOT, 'assign'), source: 'recovery' },
            })
        ).toBeNull()
        expect(SOURCES).not.toContain('recovery')
    })
})

describe('P-ESC: the platform rank rule agrees with capability containment (SEC-093)', () => {
    it('every accepted platform role assignment is inside the actor’s capabilities', () => {
        const random = prng(20261118)
        const violations: string[] = []

        for (let draw = 0; draw < 4_000; draw += 1) {
            const actorRole = pick(random, PLATFORM_ROLES)
            const grantedRole = pick(random, PLATFORM_ROLES)
            if (!grantable(actorRole, grantedRole)) continue

            const actor = held(actorRole)
            const outside = [...held(grantedRole)].filter(
                (permission) => !actor.has(permission as Permission)
            )
            if (outside.length > 0) {
                violations.push(
                    `${actorRole} may grant ${grantedRole} (outside: ${outside.join(', ')})`
                )
            }
        }

        expect(violations).toEqual([])
    })

    it('the root role is the ceiling: it holds every catalog permission', () => {
        const root = held(ROOT)
        const missing = ROLES.flatMap((role) =>
            capabilitiesOfRole(role).filter(
                (permission) => !root.has(permission)
            )
        )
        expect([...new Set(missing)]).toEqual([])
    })

    it('nobody but the root may grant the root role', () => {
        for (const role of PLATFORM_ROLES.filter((role) => role !== ROOT)) {
            expect(grantable(role, ROOT)).toBe(false)
        }
        expect(grantable(ROOT, ROOT)).toBe(true)
    })

    it('the hierarchy is a chain below the root, so rank order and capability order agree', () => {
        // `refuseRoleGrant` uses rank; this pins the assumption that a lower rank cannot hold more. A future role that
        // breaks it would let the rank rule allow an escalation, and this test is where it shows.
        const chain = PLATFORM_ROLE_ORDER.filter((role) => role !== ROOT)
        for (const lower of chain) {
            for (const higher of chain) {
                if (lower === higher) continue
                const outranks =
                    (SYSTEM_ROLES_TABLE[higher]?.rank ?? -1) >
                    (SYSTEM_ROLES_TABLE[lower]?.rank ?? -1)
                if (!outranks) continue
                const outside = [...held(lower)].filter(
                    (permission) => !held(higher).has(permission)
                )
                expect(outside).toEqual([])
            }
        }
    })

    it('the property fails when the root-only rule is dropped, so it is not vacuous', () => {
        // The mutation: forget that only the root may grant the root role. `refuseRoleGrant` would then let `admin` hand
        // out `superAdmin`, and the subset property has to catch it — a test that cannot fail would pass on a broken
        // hierarchy.
        const weakened = (actorRole: string, grantedRole: string): boolean =>
            grantable(actorRole, grantedRole) ||
            (grantedRole === ROOT && actorRole !== ROOT)

        const escalated = PLATFORM_ROLES.some((actorRole) =>
            PLATFORM_ROLES.some((grantedRole) => {
                if (!weakened(actorRole, grantedRole)) return false
                const actor = held(actorRole)
                return [...held(grantedRole)].some(
                    (permission) => !actor.has(permission as Permission)
                )
            })
        )

        expect(escalated).toBe(true)
    })
})
