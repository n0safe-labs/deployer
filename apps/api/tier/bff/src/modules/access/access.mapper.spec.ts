import { describe, expect, it } from 'vitest'

import {
    apiKeyState,
    buildCatalog,
    classifyActor,
    isGrantable,
    platformRoles,
    redactDetail,
    roleLabelOf,
    toApiKeyRow,
    toAssignmentRow,
    toAuditEntry,
    toInvitationRow,
    toIso,
    toRoleBase,
    toRoleEffectiveExplain,
    toRoleSimulation,
    toUserRow,
    userFilter,
    viewerOf,
    type CatalogueRole,
} from './access.mapper'

const role = (
    name: string,
    rank: number,
    overrides: Partial<CatalogueRole> = {}
): CatalogueRole => ({
    id: `id-${name}`,
    name,
    label: name.toUpperCase(),
    description: null,
    scope: 'platform',
    rank,
    isSystem: true,
    permissions: [],
    ...overrides,
})

describe('roles', () => {
    it('keeps platform roles only, strongest first', () => {
        const roles = [
            role('viewer', 1),
            role('owner', 9, { scope: 'project' }),
            role('admin', 8),
        ]
        expect(platformRoles(roles).map((entry) => entry.name)).toEqual([
            'admin',
            'viewer',
        ])
    })

    it('offers only roles strictly below the caller', () => {
        expect(isGrantable(role('admin', 8), 9)).toBe(true)
        expect(isGrantable(role('admin', 8), 8)).toBe(false)
        expect(isGrantable(role('admin', 8), null)).toBe(false)
        expect(isGrantable(role('lead', 1, { scope: 'project' }), 9)).toBe(
            false
        )
    })

    it('maps the stored platform scope to global and keeps a resource binding', () => {
        expect(toRoleBase(role('admin', 8))).toMatchObject({
            scope: 'global',
            resourceId: null,
            assignedCount: 0,
        })
        expect(
            toRoleBase(
                role('release-manager', 0, {
                    scope: 'project',
                    resourceId: 'p1',
                    assignedCount: 3,
                })
            )
        ).toMatchObject({
            scope: 'project',
            resourceId: 'p1',
            assignedCount: 3,
        })
    })

    it('carries the creating template as provenance, and null when none was recorded', () => {
        expect(
            toRoleBase(role('ops', 1, { template: 'administrator' })).template
        ).toBe('administrator')
        expect(toRoleBase(role('ops', 1)).template).toBeNull()
        expect(
            toRoleBase(role('ops', 1, { template: null })).template
        ).toBeNull()
    })

    it('shapes an assignment with its labels, ISO timestamps and grant terms', () => {
        const assignment = toAssignmentRow(
            {
                id: 'a1',
                subjectType: 'user',
                subjectId: 'u1',
                roleId: 'r1',
                roleName: 'release-manager',
                roleLabel: 'Release manager',
                roleScope: 'project',
                resourceId: 'p1',
                scope: 'project',
                scopeId: 'p1',
                effect: 'deny',
                expiresAt: new Date('2027-01-01T00:00:00Z'),
                notBefore: null,
                condition: {
                    kind: 'time',
                    params: { notBefore: '2026-12-01T00:00:00Z' },
                    summary: 'from 2026-12-01',
                },
                reason: 'staging only',
                createdAt: new Date('2026-12-08T00:00:00Z'),
            },
            'Ada',
            'Project: Acme'
        )

        expect(assignment).toMatchObject({
            id: 'a1',
            roleScope: 'project',
            scope: 'project',
            subjectLabel: 'Ada',
            scopeLabel: 'Project: Acme',
            effect: 'deny',
            expiresAt: '2027-01-01T00:00:00.000Z',
            notBefore: null,
            condition: {
                kind: 'time',
                params: { notBefore: '2026-12-01T00:00:00Z' },
                summary: 'from 2026-12-01',
            },
            reason: 'staging only',
            createdAt: '2026-12-08T00:00:00.000Z',
        })
    })

    it('words a role by label, falls back to the slug, and says nothing for none', () => {
        const roles = [role('admin', 8)]
        expect(roleLabelOf(roles, 'admin')).toBe('ADMIN')
        expect(roleLabelOf(roles, 'custom')).toBe('custom')
        expect(roleLabelOf(roles, null)).toBeNull()
        expect(roleLabelOf(roles, '')).toBeNull()
    })
})

describe('viewerOf', () => {
    it('reads the grants from the catalogue row the role names', () => {
        const roles = [
            role('ops', 5, { permissions: ['user:list', 'bogus:x'] }),
        ]
        const viewer = viewerOf('u1', 'ops', roles)
        expect(viewer.capabilities).toEqual(['user:list'])
        expect(viewer.rank).toBe(5)
        expect(viewer.administrator).toBe(false)
    })

    it('marks only admin and superAdmin as platform administrators', () => {
        expect(viewerOf('u1', 'admin', null).administrator).toBe(true)
        expect(viewerOf('u1', 'superAdmin', null).administrator).toBe(true)
        expect(viewerOf('u1', 'operator', null).administrator).toBe(false)
        expect(viewerOf('u1', 'viewer', null).administrator).toBe(false)
    })

    it('has no rank and no grants for an unknown custom role when the catalogue is unreadable', () => {
        const viewer = viewerOf('u1', 'ops', null)
        expect(viewer.rank).toBeNull()
        expect(viewer.capabilities).toEqual([])
    })

    it('has nothing without a role', () => {
        expect(viewerOf('u1', null, null).capabilities).toEqual([])
    })
})

describe('toUserRow', () => {
    it('carries the target role rank for the rank-aware action gate', () => {
        const row = toUserRow(
            {
                id: 'u2',
                name: 'Bea',
                email: 'bea@example.com',
                emailVerified: true,
                role: 'admin',
                createdAt: new Date('2026-12-01T00:00:00Z'),
            },
            [role('admin', 2)],
            'u1'
        )

        expect(row.roleRank).toBe(2)
        expect(row.roleLabel).toBe('ADMIN')
    })

    it('leaves the rank null rather than guessing when the catalogue is missing', () => {
        const row = toUserRow(
            {
                id: 'u2',
                name: 'Bea',
                email: 'bea@example.com',
                emailVerified: true,
                role: 'admin',
                createdAt: new Date('2026-12-01T00:00:00Z'),
            },
            [],
            'u1'
        )

        expect(row.roleRank).toBeNull()
    })
})

describe('invitation and key rows', () => {
    const invitation = (
        emailDelivered: boolean | null
    ): Parameters<typeof toInvitationRow>[0] => ({
        id: 'inv-1',
        email: 'new@example.com',
        role: 'operator',
        status: 'pending',
        createdAt: new Date('2026-12-01T00:00:00Z'),
        expiresAt: new Date('2026-12-04T00:00:00Z'),
        usedAt: null,
        revokedAt: null,
        invitedBy: 'Ada',
        emailDelivered,
    })

    it('keeps the inviter and an unrecorded delivery answer', () => {
        const row = toInvitationRow(invitation(null), [])

        expect(row.invitedBy).toBe('Ada')
        expect(row.emailDelivered).toBeNull()
    })

    it('passes a sent or failed delivery answer through unchanged', () => {
        expect(toInvitationRow(invitation(true), []).emailDelivered).toBe(true)
        expect(toInvitationRow(invitation(false), []).emailDelivered).toBe(
            false
        )
    })

    it('resolves scope names only when the reads supplied them', () => {
        const key = toApiKeyRow(
            {
                id: 'k1',
                name: 'ci',
                start: 'dk_abc',
                role: 'viewer',
                permissions: [],
                ipAllowlist: ['203.0.113.0/24'],
                scope: {
                    type: 'environment',
                    projectId: 'p1',
                    environmentId: 'e1',
                },
                rotatedFromId: null,
                rotatedToId: null,
                rotationEndsAt: null,
                expiresAt: null,
                createdAt: new Date('2026-12-01T00:00:00Z'),
                lastUsedAt: null,
                enabled: true,
                revokedAt: null,
            },
            [],
            Date.now(),
            {
                projects: new Map([['p1', 'Payments']]),
                environments: new Map([['e1', 'Production']]),
            }
        )

        expect(key.scope).toEqual({
            type: 'environment',
            projectId: 'p1',
            environmentId: 'e1',
            projectName: 'Payments',
            environmentName: 'Production',
        })
        expect(key.ipAllowlist).toEqual(['203.0.113.0/24'])
    })

    it('carries the stored allowlist and defaults to unrestricted when identity omits it', () => {
        const key = toApiKeyRow(
            {
                id: 'k2',
                name: 'legacy',
                start: 'dk_old',
                role: 'viewer',
                permissions: [],
                scope: { type: 'platform' },
                rotatedFromId: null,
                rotatedToId: null,
                rotationEndsAt: null,
                expiresAt: null,
                createdAt: new Date('2026-12-01T00:00:00Z'),
                lastUsedAt: null,
                enabled: true,
                revokedAt: null,
            },
            [],
            Date.now()
        )

        expect(key.ipAllowlist).toEqual([])
    })
})

describe('buildCatalog', () => {
    it('groups by resource and marks only held, delegable permissions as grantable', () => {
        const groups = buildCatalog(new Set(['user:list']))
        const user = groups.find((group) => group.resource === 'user')
        expect(user).toBeDefined()
        const list = user?.permissions.find(
            (entry) => entry.key === 'user:list'
        )
        const get = user?.permissions.find((entry) => entry.key === 'user:get')
        expect(list?.grantable).toBe(true)
        expect(get?.grantable).toBe(false)
        expect(list?.action).toBe('list')
        expect(user?.permissions.map((entry) => entry.scopes)).toContainEqual([
            'global',
        ])
    })
})

describe('userFilter', () => {
    it('is undefined when nothing is filtered', () => {
        expect(userFilter({ status: 'all' })).toBeUndefined()
        expect(userFilter({ q: '  ', role: '', status: 'all' })).toBeUndefined()
    })

    it('searches name or email, narrows by role and by suspension', () => {
        const filter = userFilter({
            q: 'ann',
            role: 'admin',
            status: 'suspended',
        })
        expect(filter?.banned).toEqual({ operator: 'eq', value: true })
        expect(filter?.role).toEqual({ operator: 'eq', value: 'admin' })
        // `ann` cannot be an email, and the identity email filter would 400 on it.
        expect(filter?._or).toHaveLength(1)
        expect(
            userFilter({ q: 'ann@example.com', status: 'all' })?._or
        ).toHaveLength(2)
    })
})

describe('apiKeyState', () => {
    const now = Date.parse('2026-11-20T00:00:00Z')
    it('is disabled before anything else', () => {
        expect(apiKeyState({ enabled: false, expiresAt: null }, now)).toBe(
            'disabled'
        )
        expect(
            apiKeyState(
                { enabled: false, expiresAt: '2020-01-01T00:00:00Z' },
                now
            )
        ).toBe('disabled')
    })
    it('is expired at and after the expiry instant', () => {
        expect(
            apiKeyState(
                { enabled: true, expiresAt: '2026-11-20T00:00:00Z' },
                now
            )
        ).toBe('expired')
        expect(
            apiKeyState(
                { enabled: true, expiresAt: '2026-11-21T00:00:00Z' },
                now
            )
        ).toBe('active')
        expect(apiKeyState({ enabled: true, expiresAt: null }, now)).toBe(
            'active'
        )
    })
})

describe('audit', () => {
    it('classifies actors by the platform conventions', () => {
        expect(classifyActor({ actorId: null, detail: {} }).kind).toBe('none')
        expect(
            classifyActor({
                actorId: '8c2f1a90-1111-4222-8333-444455556666',
                detail: {},
            }).kind
        ).toBe('user')
        expect(classifyActor({ actorId: 'github-push', detail: {} }).kind).toBe(
            'system'
        )
        expect(classifyActor({ actorId: 'node-ab12', detail: {} }).kind).toBe(
            'mesh-member'
        )
        expect(
            classifyActor({ actorId: 'x', detail: { actorKind: 'user' } }).kind
        ).toBe('user')
    })

    it('redacts sensitive keys and summarises nested values', () => {
        expect(
            redactDetail({
                role: 'admin',
                apiKey: 'dk_secret',
                nested: { a: 1 },
            })
        ).toEqual([
            { key: 'role', value: 'admin', redacted: false },
            { key: 'apiKey', value: null, redacted: true },
            { key: 'nested', value: '{…}', redacted: false },
        ])
    })

    it('writes a sentence and falls back to the raw action for an unknown one', () => {
        const base = {
            id: 7,
            actorId: 'github-push',
            targetId: '8c2f1a90-1111-4222-8333-444455556666',
            result: 'success' as const,
            ip: null,
            userAgent: null,
            detail: {},
            createdAt: '2026-11-20T10:00:00.000Z',
        }
        expect(toAuditEntry({ ...base, action: 'role-change' }).sentence).toBe(
            'github-push changed the role of 8c2f1a90…'
        )
        expect(toAuditEntry({ ...base, action: 'new-thing' }).sentence).toBe(
            'github-push did new-thing on 8c2f1a90…'
        )
    })
})

describe('toRoleEffectiveExplain unattributed access', () => {
    const base = {
        subjectId: 'u1',
        scope: 'project',
        scopeId: 'p1',
        permission: 'service:deploy',
        allowed: true,
        builtIn: ['role:read'],
        custom: ['service:deploy'],
        permissions: ['role:read', 'service:deploy'],
        denied: [],
        sources: ['support@project'],
        grants: [],
        decisions: [],
    }

    it('carries identity unattributed entries through, copying their permissions', () => {
        const explain = toRoleEffectiveExplain({
            ...base,
            unattributed: [
                {
                    source: 'group',
                    detail: 'inherited from the owners group',
                    permissions: ['service:deploy'],
                },
                {
                    source: 'unresolved-role',
                    detail: 'role legacy-ops is not in the catalogue',
                    permissions: ['audit:read'],
                },
            ],
        })
        expect(explain.unattributed).toEqual([
            {
                source: 'group',
                detail: 'inherited from the owners group',
                permissions: ['service:deploy'],
            },
            {
                source: 'unresolved-role',
                detail: 'role legacy-ops is not in the catalogue',
                permissions: ['audit:read'],
            },
        ])
    })

    it('defaults to an empty list when identity predates the field, inventing nothing', () => {
        expect(toRoleEffectiveExplain(base).unattributed).toEqual([])
        expect(
            toRoleEffectiveExplain({ ...base, unattributed: undefined })
                .unattributed
        ).toEqual([])
    })
})

describe('toRoleEffectiveExplain and toRoleSimulation new identity fields', () => {
    const baseDecision = {
        permission: 'service:deploy',
        allowed: false,
        reason: 'condition not satisfied: missing request fact',
        grantId: 'group:g-1',
        expiresAt: null,
        conditions: ['only from 10.0.0.0/8'],
        conditionRefusal: 'missing-request-fact' as const,
        violations: [
            {
                code: 'client_ip_unavailable' as const,
                permission: 'service:deploy',
                grantId: 'group:g-1',
                dependency: 'trusted_proxy_client_ip',
                detail: 'the client IP is unavailable',
            },
        ],
    }
    const base = {
        subjectId: 'u1',
        scope: 'project',
        scopeId: 'p1',
        permission: 'service:deploy',
        allowed: true,
        builtIn: ['role:read'],
        custom: ['service:deploy'],
        permissions: ['role:read', 'service:deploy'],
        denied: [],
        sources: ['group:group-1'],
        decisions: [baseDecision],
        violations: [
            {
                code: 'client_ip_unavailable' as const,
                permission: 'service:deploy',
                grantId: 'group:g-1',
                dependency: 'trusted_proxy_client_ip',
                detail: 'the client IP is unavailable',
            },
        ],
        grants: [
            {
                id: 'group:g-1',
                source: 'group' as const,
                role: 'Owners (maintainer)',
                permissions: ['service:deploy'],
                scope: 'group',
                scopeId: 'group-1',
                effect: 'allow' as const,
                expiresAt: null,
                notBefore: null,
                condition: {
                    kind: 'unknown' as const,
                    summary:
                        'unknown condition kind "geo" (refused, fail-closed)',
                },
                inherited: false,
            },
        ],
        unattributed: [
            {
                source: 'group' as const,
                detail: 'group "Owners" grants viewer on a group outside scope',
                permissions: [],
            },
        ],
    }

    it('maps a group grant, unknown condition and conditionRefusal', () => {
        const explain = toRoleEffectiveExplain(base)
        expect(explain.grants[0]).toMatchObject({
            source: 'group',
            condition: { kind: 'unknown' },
        })
        expect(explain.decisions[0]?.conditionRefusal).toBe(
            'missing-request-fact'
        )
        expect(explain.decisions[0]?.violations).toEqual(base.violations)
        expect(explain.violations).toEqual(base.violations)
        expect(explain.unattributed).toEqual(base.unattributed)
    })

    it('carries a client_ip_unavailable condition refusal and defaults violations to empty lists', () => {
        const explain = toRoleEffectiveExplain({
            ...base,
            decisions: [
                {
                    ...baseDecision,
                    conditionRefusal: 'client_ip_unavailable',
                    violations: undefined,
                },
            ],
            violations: undefined,
        })
        expect(explain.decisions[0]?.conditionRefusal).toBe(
            'client_ip_unavailable'
        )
        expect(explain.decisions[0]?.violations).toEqual([])
        expect(explain.violations).toEqual([])
    })

    it('defaults conditionRefusal to null when old identity omits it', () => {
        const explain = toRoleEffectiveExplain({
            ...base,
            decisions: [
                {
                    permission: 'service:deploy',
                    allowed: true,
                    reason: 'allowed',
                    grantId: 'g-1',
                    expiresAt: null,
                    conditions: [],
                },
            ],
        })
        expect(explain.decisions[0]?.conditionRefusal).toBeNull()
    })

    it('maps simulation unattributed and defaults it to an empty list', () => {
        const mapped = toRoleSimulation({
            subjectId: 'u1',
            scope: 'project',
            scopeId: 'p1',
            applied: false,
            before: [],
            after: [],
            added: [],
            removed: [],
            denied: [],
            decisions: [],
            unattributed: base.unattributed,
            violations: base.violations,
        })
        expect(mapped.unattributed).toEqual(base.unattributed)
        expect(mapped.violations).toEqual(base.violations)
        const legacy = toRoleSimulation({
            subjectId: 'u1',
            scope: 'project',
            scopeId: 'p1',
            applied: false,
            before: [],
            after: [],
            added: [],
            removed: [],
            denied: [],
            decisions: [],
        })
        expect(legacy.unattributed).toEqual([])
        expect(legacy.violations).toEqual([])
    })
})

describe('toIso', () => {
    it('writes a date and an ISO string the same way', () => {
        expect(toIso(new Date('2026-11-20T10:00:00Z'))).toBe(
            '2026-11-20T10:00:00.000Z'
        )
        expect(toIso('2026-11-20T10:00:00Z')).toBe('2026-11-20T10:00:00.000Z')
    })
})
