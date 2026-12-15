import { describe, expect, it } from 'vitest'

import {
    conditionSummary,
    evaluateGrantCondition,
    evaluatePermission,
    foldGroupGrants,
    unattributedSources,
    type EvaluatedGrant,
    type GroupGrantRecord,
} from './effective-access'

/**
 * The unattributed rules of `explain`: access the platform can SEE but cannot
 * honestly fold into catalog permissions. Each source is one escape hatch from
 * the catalog model, and none of them may be silently dropped.
 */
describe('unattributedSources', () => {
    const declared = new Set(['service:deploy', 'service:read'])
    const isDeclared = (permission: string): boolean => declared.has(permission)

    const grant = (
        overrides: Partial<EvaluatedGrant> = {}
    ): EvaluatedGrant => ({
        id: 'grant-1',
        roleId: null,
        source: 'direct',
        role: null,
        roleScope: null,
        permissions: [],
        scope: 'global',
        scopeId: null,
        effect: 'allow',
        expiresAt: null,
        notBefore: null,
        condition: null,
        inherited: false,
        ...overrides,
    })

    const groupGrant = (
        overrides: Partial<GroupGrantRecord> = {}
    ): GroupGrantRecord => ({
        grantId: 'gg-1',
        groupId: 'group-1',
        groupName: 'Platform',
        role: 'owner',
        subjectType: 'user',
        subjectId: 'u-target',
        ...overrides,
    })

    it('reports nothing when every grant is declared and resolved', () => {
        expect(
            unattributedSources({
                grants: [
                    grant({ permissions: ['service:deploy', 'service:read'] }),
                ],
                groupGrants: [],
                isDeclared,
            })
        ).toEqual([])
    })

    describe('undeclared', () => {
        it('collects every distinct undeclared permission across grants, sorted', () => {
            const result = unattributedSources({
                grants: [
                    grant({
                        id: 'grant-1',
                        permissions: ['zzz:unknown', 'service:deploy'],
                    }),
                    grant({
                        id: 'grant-2',
                        permissions: ['acme:fly', 'zzz:unknown'],
                    }),
                ],
                groupGrants: [],
                isDeclared,
            })

            expect(result).toEqual([
                {
                    source: 'undeclared',
                    detail: 'not in the platform catalog; checked in code with no declaration',
                    permissions: ['acme:fly', 'zzz:unknown'],
                },
            ])
        })
    })

    describe('unresolved-role', () => {
        it('reports a grant whose role row no longer exists, permissions sorted and unique', () => {
            const result = unattributedSources({
                grants: [
                    grant({
                        roleId: 'role-gone',
                        role: null,
                        source: 'role',
                        permissions: [
                            'service:read',
                            'service:deploy',
                            'service:read',
                        ],
                    }),
                ],
                groupGrants: [],
                isDeclared,
            })

            expect(result).toEqual([
                {
                    source: 'unresolved-role',
                    detail: 'the grant names a role that no longer exists',
                    permissions: ['service:deploy', 'service:read'],
                },
            ])
        })

        it('does not report a direct grant (no role id) or a resolved role grant', () => {
            const result = unattributedSources({
                grants: [
                    grant({ permissions: ['service:read'] }),
                    grant({
                        id: 'grant-2',
                        roleId: 'role-1',
                        role: 'release-manager',
                        source: 'role',
                        permissions: ['service:read'],
                    }),
                ],
                groupGrants: [],
                isDeclared,
            })

            expect(result).toEqual([])
        })
    })

    describe('group', () => {
        it('reports one entry per group grant, naming group, role and subject, with no permissions', () => {
            const result = unattributedSources({
                grants: [],
                groupGrants: [
                    groupGrant(),
                    groupGrant({
                        grantId: 'gg-2',
                        groupName: 'Apps',
                        role: 'developer',
                        subjectType: 'role',
                        subjectId: 'admin',
                    }),
                ],
                isDeclared,
            })

            expect(result).toEqual([
                {
                    source: 'group',
                    detail: 'group "Apps" grants developer to role "admin"; the group ladder is resolved by the project service and is not folded into this platform permission set',
                    permissions: [],
                },
                {
                    source: 'group',
                    detail: 'group "Platform" grants owner to user "u-target"; the group ladder is resolved by the project service and is not folded into this platform permission set',
                    permissions: [],
                },
            ])
        })
    })

    describe('ordering', () => {
        it('sorts by source then detail, identically for reversed input', () => {
            const grants = [
                grant({
                    id: 'grant-unresolved',
                    roleId: 'role-gone',
                    role: null,
                    source: 'role',
                    permissions: ['service:read'],
                }),
                grant({
                    id: 'grant-undeclared',
                    permissions: ['acme:fly'],
                }),
            ]
            const groupGrants = [
                groupGrant({ grantId: 'gg-1', groupName: 'Zeta' }),
                groupGrant({ grantId: 'gg-2', groupName: 'Alpha' }),
            ]

            const forward = unattributedSources({
                grants,
                groupGrants,
                isDeclared,
            })
            const reversed = unattributedSources({
                grants: [...grants].reverse(),
                groupGrants: [...groupGrants].reverse(),
                isDeclared,
            })

            expect(reversed).toEqual(forward)
            expect(forward.map((entry) => entry.source)).toEqual([
                'group',
                'group',
                'undeclared',
                'unresolved-role',
            ])
            expect(forward[0]?.detail).toContain('group "Alpha"')
            expect(forward[1]?.detail).toContain('group "Zeta"')
        })
    })

    it('skips folded group grants when they are passed in foldedGroupGrantIds', () => {
        const result = unattributedSources({
            grants: [],
            groupGrants: [
                groupGrant({ grantId: 'gg-folded', groupName: 'Platform' }),
                groupGrant({ grantId: 'gg-residual', groupName: 'Apps' }),
            ],
            isDeclared,
            foldedGroupGrantIds: new Set(['gg-folded']),
        })

        expect(result).toHaveLength(1)
        expect(result[0]?.detail).toContain('group "Apps"')
    })
})

describe('conditions', () => {
    const grant = (
        overrides: Partial<EvaluatedGrant> = {}
    ): EvaluatedGrant => ({
        id: 'grant-1',
        roleId: null,
        source: 'direct',
        role: null,
        roleScope: null,
        permissions: ['service:deploy'],
        scope: 'project',
        scopeId: 'project-1',
        effect: 'allow',
        expiresAt: null,
        notBefore: null,
        condition: null,
        inherited: false,
        ...overrides,
    })

    const evaluate = (
        grants: readonly EvaluatedGrant[],
        facts: {
            readonly subjectId: string
            readonly now: Date
            readonly environmentKind?: string
            readonly ip?: string
        } = {
            subjectId: 'u-target',
            now: new Date('2026-12-08T00:00:00Z'),
        }
    ) =>
        evaluatePermission({
            permission: 'service:deploy',
            grants,
            requested: { scope: 'project', scopeId: 'project-1' },
            facts,
        })

    it('fails closed on an unknown condition kind and reports the refusal', () => {
        const condition = {
            kind: 'unknown' as const,
            params: { rawKind: 'geo' },
        }
        expect(conditionSummary(condition)).toContain('geo')
        expect(conditionSummary(condition)).toContain('refused')

        const decision = evaluate([grant({ condition })])

        expect(decision.allowed).toBe(false)
        expect(decision.reason).toContain('unknown condition kind "geo"')
        expect(decision.conditionRefusal).toBe('unknown-condition')
        expect(decision.conditions).toEqual([expect.stringContaining('geo')])
    })

    it('keeps a deny with an unknown condition a fail-closed denial', () => {
        const decision = evaluate([
            grant({
                effect: 'deny',
                condition: { kind: 'unknown', params: { rawKind: 'geo' } },
            }),
            grant({ id: 'grant-allow' }),
        ])

        expect(decision.allowed).toBe(false)
        expect(decision.reason).toContain('denied by')
        expect(decision.reason).toContain('condition could not be evaluated')
        expect(decision.conditionRefusal).toBe('unknown-condition')
    })

    it('distinguishes a missing request fact from a failed predicate', () => {
        const condition = {
            kind: 'environment' as const,
            params: { kind: 'production' },
        }
        const now = new Date('2026-12-08T00:00:00Z')

        expect(
            evaluateGrantCondition(condition, { subjectId: 'u', now })
        ).toEqual(
            expect.objectContaining({
                ok: false,
                refusal: 'missing-request-fact',
            })
        )

        const missing = evaluate([grant({ condition })])
        expect(missing.allowed).toBe(false)
        expect(missing.conditionRefusal).toBe('missing-request-fact')

        const matched = evaluate([grant({ condition })], {
            subjectId: 'u-target',
            now,
            environmentKind: 'production',
        })
        expect(matched.allowed).toBe(true)
        expect(matched.conditionRefusal).toBeNull()

        const mismatched = evaluate([grant({ condition })], {
            subjectId: 'u-target',
            now,
            environmentKind: 'staging',
        })
        expect(mismatched.allowed).toBe(false)
        expect(mismatched.conditionRefusal).toBe('condition-not-met')
    })

    it('allows an ip condition only when the explicit request ip matches', () => {
        const condition = { kind: 'ip' as const, params: { ip: '10.0.0.1' } }
        const now = new Date('2026-12-08T00:00:00Z')

        expect(evaluate([grant({ condition })])).toEqual(
            expect.objectContaining({
                allowed: false,
                conditionRefusal: 'missing-request-fact',
            })
        )
        expect(
            evaluate([grant({ condition })], {
                subjectId: 'u-target',
                now,
                ip: '10.0.0.1',
            })
        ).toEqual(expect.objectContaining({ allowed: true }))
        expect(
            evaluate([grant({ condition })], {
                subjectId: 'u-target',
                now,
                ip: '10.0.0.2',
            })
        ).toEqual(
            expect.objectContaining({
                allowed: false,
                conditionRefusal: 'condition-not-met',
            })
        )
    })

    it('treats a malformed condition predicate as unknown-condition', () => {
        const decision = evaluate([
            grant({
                condition: { kind: 'owner', params: {} },
            }),
        ])

        expect(decision.allowed).toBe(false)
        expect(decision.conditionRefusal).toBe('unknown-condition')
    })
})

describe('foldGroupGrants', () => {
    const group = (
        overrides: Partial<GroupGrantRecord> = {}
    ): GroupGrantRecord => ({
        grantId: 'gg-1',
        groupId: 'root-group',
        groupName: 'Platform',
        role: 'developer',
        subjectType: 'user',
        subjectId: 'u-target',
        ...overrides,
    })

    it('folds ancestor grants at group scope and marks them inherited', () => {
        const result = foldGroupGrants({
            groupGrants: [
                group({ grantId: 'gg-root', groupId: 'root-group' }),
                group({
                    grantId: 'gg-direct',
                    groupId: 'child-group',
                    role: 'viewer',
                }),
                group({
                    grantId: 'gg-outside',
                    groupId: 'other-group',
                    role: 'owner',
                }),
                group({
                    grantId: 'gg-unknown',
                    groupId: 'root-group',
                    role: 'admin',
                }),
            ],
            requested: { scope: 'group', scopeId: 'child-group' },
            eligibleGroupIds: ['child-group', 'root-group'],
        })

        const inherited = result.grants.find(
            (entry) => entry.id === 'group:gg-root'
        )
        expect(inherited).toEqual(
            expect.objectContaining({
                source: 'group',
                role: 'Platform (developer)',
                roleScope: 'group',
                scope: 'group',
                scopeId: 'child-group',
                inherited: true,
            })
        )
        expect(inherited?.permissions).toContain('service:deploy')

        const direct = result.grants.find(
            (entry) => entry.id === 'group:gg-direct'
        )
        expect(direct?.inherited).toBe(false)

        expect([...result.foldedGroupGrantIds].sort()).toEqual([
            'gg-direct',
            'gg-root',
        ])
        expect(result.residual.map((entry) => entry.grantId).sort()).toEqual([
            'gg-outside',
            'gg-unknown',
        ])
        expect(
            result.residual.find((entry) => entry.grantId === 'gg-outside')
                ?.unfoldedDetail
        ).toContain('outside the requested group scope')
        expect(
            result.residual.find((entry) => entry.grantId === 'gg-unknown')
                ?.unfoldedDetail
        ).toContain('unknown role "admin"')
    })

    it('folds only the root group grant at project scope', () => {
        const result = foldGroupGrants({
            groupGrants: [
                group({
                    grantId: 'gg-root',
                    groupId: 'root-group',
                    role: 'maintainer',
                }),
                group({
                    grantId: 'gg-sub',
                    groupId: 'sub-group',
                    role: 'owner',
                }),
            ],
            requested: { scope: 'project', scopeId: 'project-1' },
            eligibleGroupIds: ['root-group'],
        })

        expect(result.grants).toEqual([
            expect.objectContaining({
                id: 'group:gg-root',
                source: 'group',
                scope: 'project',
                scopeId: 'project-1',
                roleScope: 'project',
                inherited: false,
            }),
        ])
        expect(result.residual).toEqual([
            expect.objectContaining({
                grantId: 'gg-sub',
                unfoldedDetail: expect.stringContaining(
                    'outside the requested project scope'
                ),
            }),
        ])
    })

    it('folds root group grants into environment scope as inherited', () => {
        const result = foldGroupGrants({
            groupGrants: [
                group({
                    grantId: 'gg-root',
                    groupId: 'root-group',
                    role: 'owner',
                }),
            ],
            requested: { scope: 'environment', scopeId: 'env-1' },
            eligibleGroupIds: ['root-group'],
        })

        expect(result.grants).toEqual([
            expect.objectContaining({
                id: 'group:gg-root',
                source: 'group',
                scope: 'environment',
                scopeId: 'env-1',
                roleScope: 'environment',
                inherited: true,
            }),
        ])
        expect(result.residual).toEqual([])
    })

    it('does not fold group grants at scopes other than group/project/environment', () => {
        const result = foldGroupGrants({
            groupGrants: [group()],
            requested: { scope: 'global', scopeId: null },
            eligibleGroupIds: [],
        })

        expect(result.grants).toEqual([])
        expect(result.residual).toEqual([
            expect.objectContaining({
                grantId: 'gg-1',
                unfoldedDetail: expect.stringContaining(
                    'not folded at global scope'
                ),
            }),
        ])
    })
})
