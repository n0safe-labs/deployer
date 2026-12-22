import { describe, expect, it } from 'vitest'

import type { MfaPolicy } from '@deployer/auth/authz'

import {
    mergeMfaPolicies,
    mfaPolicyApplies,
    mfaPolicyFactorRank,
    mfaPolicyRefusal,
    mfaPolicyWeakensFloor,
} from './mfa-policy'

const policy = (overrides: Partial<MfaPolicy> = {}): MfaPolicy => ({
    enabled: true,
    factor: 'either',
    roles: [],
    projects: [],
    ...overrides,
})

const disabled = (overrides: Partial<MfaPolicy> = {}): MfaPolicy => ({
    enabled: false,
    factor: 'either',
    roles: [],
    projects: [],
    ...overrides,
})

describe('mergeMfaPolicies precedence', () => {
    it('precedence matrix over absent/disabled/enabled layers is exhaustive', () => {
        const floor = policy({
            factor: 'totp',
            roles: ['admin'],
            projects: ['p1'],
        })
        const ceiling = policy({
            factor: 'passkey',
            roles: ['owner'],
            projects: ['p2'],
        })
        const disabledFloor = disabled({ factor: 'passkey', roles: ['admin'] })
        const disabledCeiling = disabled({
            factor: 'passkey',
            roles: ['owner'],
        })
        const absent = null
        const undefinedRow = undefined

        // floor/ceiling: x = absent, d = disabled, e = enabled
        const cases: [
            string,
            MfaPolicy | null | undefined,
            MfaPolicy | null | undefined,
            {
                enabled: boolean
                factor: string
                roles: string[]
                projects: string[]
            },
        ][] = [
            [
                'x/x',
                absent,
                absent,
                { enabled: false, factor: 'either', roles: [], projects: [] },
            ],
            [
                'x/undef',
                absent,
                undefinedRow,
                { enabled: false, factor: 'either', roles: [], projects: [] },
            ],
            [
                'x/d',
                absent,
                disabledCeiling,
                { enabled: false, factor: 'either', roles: [], projects: [] },
            ],
            [
                'x/e',
                absent,
                ceiling,
                {
                    enabled: true,
                    factor: 'passkey',
                    roles: ['owner'],
                    projects: ['p2'],
                },
            ],
            [
                'd/x',
                disabledFloor,
                absent,
                { enabled: false, factor: 'either', roles: [], projects: [] },
            ],
            [
                'd/d',
                disabledFloor,
                disabledCeiling,
                { enabled: false, factor: 'either', roles: [], projects: [] },
            ],
            [
                'd/e',
                disabledFloor,
                ceiling,
                {
                    enabled: true,
                    factor: 'passkey',
                    roles: ['owner'],
                    projects: ['p2'],
                },
            ],
            [
                'e/x',
                floor,
                absent,
                {
                    enabled: true,
                    factor: 'totp',
                    roles: ['admin'],
                    projects: ['p1'],
                },
            ],
            [
                'e/undef',
                floor,
                undefinedRow,
                {
                    enabled: true,
                    factor: 'totp',
                    roles: ['admin'],
                    projects: ['p1'],
                },
            ],
            [
                'e/d',
                floor,
                disabledCeiling,
                {
                    enabled: true,
                    factor: 'totp',
                    roles: ['admin'],
                    projects: ['p1'],
                },
            ],
            [
                'e/e',
                floor,
                ceiling,
                {
                    enabled: true,
                    factor: 'passkey',
                    roles: ['admin', 'owner'],
                    projects: ['p1', 'p2'],
                },
            ],
        ]

        for (const [name, platform, organization, expected] of cases) {
            expect(
                mergeMfaPolicies(platform, organization),
                name
            ).toMatchObject(expected)
        }
    })

    it('platform floor stays enabled when the organization turns its override off', () => {
        const merged = mergeMfaPolicies(
            policy({ factor: 'passkey', roles: ['admin'] }),
            disabled({ factor: 'either' })
        )
        expect(merged).toMatchObject({
            enabled: true,
            factor: 'passkey',
            roles: ['admin'],
        })
    })

    it('organization alone enables when the platform row is absent or disabled', () => {
        expect(
            mergeMfaPolicies(null, policy({ factor: 'totp', roles: ['owner'] }))
        ).toMatchObject({ enabled: true, factor: 'totp', roles: ['owner'] })
        expect(
            mergeMfaPolicies(
                disabled({ factor: 'passkey' }),
                policy({ factor: 'totp', roles: ['owner'] })
            )
        ).toMatchObject({ enabled: true, factor: 'totp', roles: ['owner'] })
    })

    it('uses disabled default when both layers are absent or disabled', () => {
        expect(mergeMfaPolicies(null, null)).toEqual({
            enabled: false,
            factor: 'either',
            roles: [],
            projects: [],
        })
        expect(mergeMfaPolicies(disabled(), disabled())).toEqual({
            enabled: false,
            factor: 'either',
            roles: [],
            projects: [],
        })
    })

    it('takes the strictest factor in both directions', () => {
        expect(
            mergeMfaPolicies(
                policy({ factor: 'passkey' }),
                policy({ factor: 'totp' })
            ).factor
        ).toBe('passkey')
        expect(
            mergeMfaPolicies(
                policy({ factor: 'totp' }),
                policy({ factor: 'either' })
            ).factor
        ).toBe('totp')
        expect(
            mergeMfaPolicies(
                policy({ factor: 'either' }),
                policy({ factor: 'passkey' })
            ).factor
        ).toBe('passkey')
        expect(mfaPolicyFactorRank('passkey')).toBeGreaterThan(
            mfaPolicyFactorRank('totp')
        )
        expect(mfaPolicyFactorRank('totp')).toBeGreaterThan(
            mfaPolicyFactorRank('either')
        )
    })

    it('treats empty roles/projects as the universe (stricter than any subset)', () => {
        expect(
            mergeMfaPolicies(
                policy({ roles: [], projects: ['p1'] }),
                policy({ roles: ['admin'], projects: [] })
            )
        ).toMatchObject({ roles: [], projects: [] })
        expect(
            mergeMfaPolicies(
                policy({ roles: ['admin'], projects: ['p1'] }),
                policy({ roles: [], projects: ['p2'] })
            )
        ).toMatchObject({ roles: [], projects: ['p1', 'p2'] })
    })

    it('unions named roles and projects and de-duplicates', () => {
        expect(
            mergeMfaPolicies(
                policy({ roles: ['admin', 'user'], projects: ['p1'] }),
                policy({ roles: ['user', 'owner'], projects: ['p1', 'p2'] })
            )
        ).toMatchObject({
            roles: ['admin', 'user', 'owner'],
            projects: ['p1', 'p2'],
        })
    })
})

describe('mfaPolicyWeakensFloor', () => {
    const floor = policy({
        factor: 'totp',
        roles: ['admin', 'operator'],
        projects: ['p1'],
    })

    it('returns null when there is no platform floor or no organization row', () => {
        expect(mfaPolicyWeakensFloor(null, disabled())).toBeNull()
        expect(mfaPolicyWeakensFloor(disabled(), disabled())).toBeNull()
        expect(mfaPolicyWeakensFloor(floor, null)).toBeNull()
    })

    it('reports a disabling attempt against an enabled floor', () => {
        expect(mfaPolicyWeakensFloor(floor, disabled())).toMatch(
            /disables the platform MFA floor/
        )
    })

    it('reports weaker factors but accepts stricter or equal factors', () => {
        expect(
            mfaPolicyWeakensFloor(floor, policy({ factor: 'either' }))
        ).toMatch(/weaker than the platform floor/)
        expect(
            mfaPolicyWeakensFloor(floor, policy({ factor: 'totp' }))
        ).toBeNull()
        expect(
            mfaPolicyWeakensFloor(floor, policy({ factor: 'passkey' }))
        ).toBeNull()
        const passkeyFloor = policy({ factor: 'passkey' })
        expect(
            mfaPolicyWeakensFloor(passkeyFloor, policy({ factor: 'totp' }))
        ).toMatch(/weaker than the platform floor/)
    })

    it('reports role restrictions below the platform named scope', () => {
        expect(
            mfaPolicyWeakensFloor(
                floor,
                policy({ factor: 'totp', roles: ['admin'] })
            )
        ).toMatch(/roles/)
        expect(
            mfaPolicyWeakensFloor(
                floor,
                policy({ factor: 'totp', roles: ['viewer'] })
            )
        ).toMatch(/roles/)
        expect(
            mfaPolicyWeakensFloor(
                policy({ factor: 'totp', roles: [] }),
                policy({ factor: 'totp', roles: ['admin'] })
            )
        ).toMatch(/roles/)
    })

    it('accepts roles that cover the floor, including "all roles"', () => {
        expect(
            mfaPolicyWeakensFloor(
                floor,
                policy({
                    factor: 'totp',
                    roles: ['admin', 'operator', 'viewer'],
                })
            )
        ).toBeNull()
        expect(
            mfaPolicyWeakensFloor(floor, policy({ factor: 'totp', roles: [] }))
        ).toBeNull()
    })

    it('reports project restrictions below the platform named scope', () => {
        expect(
            mfaPolicyWeakensFloor(
                floor,
                policy({ factor: 'totp', projects: ['p2'] })
            )
        ).toMatch(/projects/)
        expect(
            mfaPolicyWeakensFloor(
                policy({ factor: 'totp', projects: [] }),
                policy({ factor: 'totp', projects: ['p1'] })
            )
        ).toMatch(/projects/)
    })

    it('accepts projects that cover the floor, including "all projects"', () => {
        expect(
            mfaPolicyWeakensFloor(
                floor,
                policy({ factor: 'totp', projects: ['p1', 'p2'] })
            )
        ).toBeNull()
        expect(
            mfaPolicyWeakensFloor(
                floor,
                policy({ factor: 'totp', projects: [] })
            )
        ).toBeNull()
    })

    it('non-weakening stricter policy returns null', () => {
        expect(
            mfaPolicyWeakensFloor(
                floor,
                policy({
                    factor: 'passkey',
                    roles: [],
                    projects: [],
                })
            )
        ).toBeNull()
    })
})

describe('mfaPolicyApplies and mfaPolicyRefusal compose with mergeMfaPolicies', () => {
    it('applies the merged policy role/project scope and factor', () => {
        const merged = mergeMfaPolicies(
            policy({ factor: 'totp', roles: ['admin'] }),
            policy({ factor: 'passkey', roles: ['owner'] })
        )
        expect(merged.factor).toBe('passkey')
        expect(mfaPolicyApplies(merged, { role: 'admin' })).toBe(true)
        expect(mfaPolicyApplies(merged, { role: 'owner' })).toBe(true)
        expect(mfaPolicyApplies(merged, { role: 'viewer' })).toBe(false)
        expect(
            mfaPolicyRefusal({
                policy: merged,
                role: 'admin',
                methods: { totp: true, passkey: false },
                risk: 'write',
            })
        ).toMatch(/passkey is required/)
        expect(
            mfaPolicyRefusal({
                policy: merged,
                role: 'admin',
                methods: { totp: false, passkey: true },
                risk: 'write',
            })
        ).toBeNull()
    })

    it('keeps reads open and leaves disabled default permissive', () => {
        expect(
            mfaPolicyRefusal({
                policy: mergeMfaPolicies(null, null),
                role: 'admin',
                methods: undefined,
                risk: 'admin',
            })
        ).toBeNull()
        expect(
            mfaPolicyRefusal({
                policy: mergeMfaPolicies(policy({ factor: 'passkey' }), null),
                role: 'admin',
                methods: { totp: false, passkey: false },
                risk: 'read',
            })
        ).toBeNull()
    })
})
