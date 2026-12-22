import { describe, expect, it } from 'vitest'

import { ElevationInvalid } from './elevation.errors'
import {
    ELEVATION_ACTION_BREAK_GLASS,
    ELEVATION_ACTION_GRANT,
    elevationResourceHash,
    elevationTokenPermissions,
    normalizeElevationInput,
} from './elevation.rules'

const ORG = '00000000-0000-0000-0000-000000000001'
const ROLE_ID = '11111111-1111-4111-8111-111111111111'

const valid = {
    permissions: ['container:exec', 'deployment:read'],
    scopeType: 'project',
    scopeId: 'project-1',
    reason: 'incident 4711 needs a temporary shell',
    ttlSec: 900,
} as const

describe('normalizeElevationInput', () => {
    it('normalizes a direct-permission elevation and binds the trusted org', () => {
        const outcome = normalizeElevationInput(
            {
                ...valid,
                reason: '  incident 4711 needs a temporary shell  ',
            },
            ORG
        )
        expect(outcome.ok).toBe(true)
        if (!outcome.ok) return
        expect(outcome.value).toMatchObject({
            permissions: ['container:exec', 'deployment:read'],
            roleId: null,
            scopeType: 'project',
            scopeId: 'project-1',
            reason: 'incident 4711 needs a temporary shell',
            ttlSec: 900,
            breakGlass: false,
            actionType: ELEVATION_ACTION_GRANT,
        })
        expect(outcome.value.resourceHash).toBe(
            elevationResourceHash({
                organizationId: ORG,
                scopeType: 'project',
                scopeId: 'project-1',
                permissions: ['container:exec', 'deployment:read'],
                roleId: null,
            })
        )
        expect(outcome.value.resourceHash).toMatch(/^[0-9a-f]{64}$/)
    })

    it('is deterministic and org/scope/permission/role sensitive', () => {
        const base = normalizeElevationInput(valid, ORG)
        const reordered = normalizeElevationInput(
            {
                ...valid,
                permissions: ['deployment:read', 'container:exec'],
            },
            ORG
        )
        const otherOrg = normalizeElevationInput(valid, 'org-2')
        const otherScope = normalizeElevationInput(
            { ...valid, scopeId: 'project-2' },
            ORG
        )
        expect(base.ok && base.value.resourceHash).toBe(
            reordered.ok && reordered.value.resourceHash
        )
        expect(base.ok && base.value.resourceHash).not.toBe(
            otherOrg.ok && otherOrg.value.resourceHash
        )
        expect(base.ok && base.value.resourceHash).not.toBe(
            otherScope.ok && otherScope.value.resourceHash
        )
    })

    it('accepts a role elevation with empty direct permissions and switches action type for break-glass', () => {
        const outcome = normalizeElevationInput(
            {
                permissions: [],
                roleId: ROLE_ID,
                scopeType: 'platform',
                reason: 'emergency access review',
                ttlSec: 1200,
                breakGlass: true,
            },
            ORG
        )
        expect(outcome.ok).toBe(true)
        if (!outcome.ok) return
        expect(outcome.value).toMatchObject({
            permissions: [],
            roleId: ROLE_ID,
            scopeType: 'platform',
            scopeId: null,
            ttlSec: 1200,
            breakGlass: true,
            actionType: ELEVATION_ACTION_BREAK_GLASS,
        })
    })

    it('refuses bad reason, ttl, scope and permission shapes', () => {
        const cases = [
            [{ ...valid, reason: 'short' }, 'reason'],
            [{ ...valid, reason: 'x'.repeat(501) }, 'reason'],
            [{ ...valid, ttlSec: 59 }, 'ttlSec'],
            [{ ...valid, ttlSec: 3601 }, 'ttlSec'],
            [{ ...valid, ttlSec: 90.5 }, 'ttlSec'],
            [
                { ...valid, breakGlass: true, ttlSec: 1801 },
                'break-glass ttlSec',
            ],
            [{ ...valid, scopeType: 'galaxy' }, 'unknown elevation scopeType'],
            [{ ...valid, scopeType: 'platform' }, 'scopeId'],
            [
                {
                    ...valid,
                    scopeType: 'platform',
                    scopeId: 'not-allowed',
                },
                'platform scope',
            ],
            [{ ...valid, scopeType: 'project', scopeId: null }, 'scopeId'],
            [{ ...valid, roleId: 'not-a-uuid' }, 'roleId'],
            [{ ...valid, roleId: ROLE_ID }, 'either permissions or roleId'],
            [{ ...valid, permissions: [] }, 'requires permissions or a roleId'],
            [
                { ...valid, permissions: ['deploy:everything'] },
                'not a permission',
            ],
            [{ ...valid, permissions: [''] }, 'non-empty strings'],
        ] as const
        for (const [input, fragment] of cases) {
            const outcome = normalizeElevationInput(input, ORG)
            expect(outcome.ok).toBe(false)
            if (outcome.ok) continue
            expect(outcome.error).toBeInstanceOf(ElevationInvalid)
            expect(outcome.error.publicMessage()).toContain(fragment)
        }
    })
})

describe('elevationTokenPermissions', () => {
    it('preserves requested permissions and adds container:exec for exec/break-glass/role elevations', () => {
        expect(
            elevationTokenPermissions({
                permissions: ['audit:read'],
                roleId: null,
                breakGlass: false,
            })
        ).toEqual(['audit:read'])
        expect(
            elevationTokenPermissions({
                permissions: ['container:exec', 'audit:read'],
                roleId: null,
                breakGlass: false,
            })
        ).toEqual(['container:exec', 'audit:read'])
        expect(
            elevationTokenPermissions({
                permissions: ['deployment:break-glass'],
                roleId: null,
                breakGlass: true,
            })
        ).toEqual(['deployment:break-glass', 'container:exec'])
        expect(
            elevationTokenPermissions({
                permissions: [],
                roleId: ROLE_ID,
                breakGlass: false,
            })
        ).toEqual(['container:exec'])
    })
})
