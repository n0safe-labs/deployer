import { describe, expect, it } from 'vitest'

import {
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
})
