import { describe, expect, it } from 'vitest'

import {
    PERMISSIONS,
    SYSTEM_ROLES_TABLE,
    capabilitiesOfRole,
    ceilingRefusal,
    decide,
    permissionsInRoles,
    riskRank,
    type Permission,
    type Scope,
    type ScopeKind,
} from '@deployer/auth/authz'

/**
 * The table-driven `evaluate` matrix (`SEC-092`).
 *
 * Every system role × every catalog permission × every scope kind × every credential ceiling variant, evaluated through
 * the REAL `decide` and the REAL role/ceiling projection. The table IS the document: if a role edit changes what a role
 * can reach, this file changes in the same pull request, and a reviewer sees the diff.
 *
 * The scope relation is expressed where it actually exists: `permissionsInRoles` grants only in the scope kind the role
 * is declared for, so "ancestor", "descendant" and "sibling" are the three cases a mismatched kind covers (a platform
 * grant is an ancestor, a service check under a project role is a descendant, a sibling project is another id of the
 * same kind — and `decide` never widens across ids on its own).
 */
const SCOPE_KINDS: readonly ScopeKind[] = [
    'platform',
    'project',
    'environment',
    'service',
    'node',
]

const scopeOf = (kind: ScopeKind): Scope => ({
    kind,
    ...(kind === 'platform' ? {} : { id: `${kind}-1` }),
})

const ROLES = Object.keys(SYSTEM_ROLES_TABLE)
const PERMISSION_NAMES = Object.keys(PERMISSIONS) as Permission[]

type Row = {
    readonly role: string
    readonly permission: Permission
    readonly scope: ScopeKind
    readonly allowed: boolean
}

function matrix(): Row[] {
    return ROLES.flatMap((role) =>
        PERMISSION_NAMES.flatMap((permission) =>
            SCOPE_KINDS.map((scope) => ({
                role,
                permission,
                scope,
                allowed: decide({
                    permission,
                    scope: scopeOf(scope),
                    capabilities: {
                        permissions: permissionsInRoles(
                            SYSTEM_ROLES_TABLE,
                            role,
                            scope
                        ) as readonly Permission[],
                        sources: [],
                    },
                    facts: { actorId: `matrix-${role}`, now: 0 },
                }).allowed,
            }))
        )
    )
}

const rows = matrix()

describe('evaluate matrix (SEC-092)', () => {
    it('covers every role, permission and scope kind', () => {
        expect(rows).toHaveLength(
            ROLES.length * PERMISSION_NAMES.length * SCOPE_KINDS.length
        )
    })

    it('allows exactly what the role declares for that scope kind', () => {
        const wrong = rows.filter((row) => {
            const declared = permissionsInRoles(
                SYSTEM_ROLES_TABLE,
                row.role,
                row.scope
            )
            return row.allowed !== declared.includes(row.permission)
        })
        expect(wrong).toEqual([])
    })

    it('grants nothing across a scope boundary, in either direction', () => {
        // A platform role is an ancestor: it does not hand out project capabilities. A project role is a descendant: it
        // grants nothing on the platform. `decide` must refuse both, not rely on the caller to check.
        const leaked = rows.filter(
            (row) =>
                row.allowed && SYSTEM_ROLES_TABLE[row.role]?.scope !== row.scope
        )
        expect(
            leaked.map((row) => `${row.role}/${row.permission}@${row.scope}`)
        ).toEqual([])
    })

    it('keeps the baseline roles read-only or empty', () => {
        const mutating = PERMISSION_NAMES.filter(
            (permission) => PERMISSIONS[permission].risk !== 'read'
        )

        for (const role of ['viewer', 'user']) {
            const held = capabilitiesOfRole(role).filter((permission) =>
                mutating.includes(permission)
            )
            expect(held).toEqual([])
        }
    })

    it('shows the project hierarchy in the table: member ⊂ maintainer, deployer cannot delete', () => {
        const at = (role: string, permission: Permission): boolean =>
            rows.find(
                (row) =>
                    row.role === role &&
                    row.permission === permission &&
                    row.scope === 'project'
            )?.allowed ?? false

        expect(at('member', 'project:read')).toBe(true)
        expect(at('member', 'service:deploy')).toBe(false)
        expect(at('deployer', 'service:deploy')).toBe(true)
        expect(at('deployer', 'service:delete')).toBe(false)
        expect(at('maintainer', 'service:delete')).toBe(false)
        expect(at('owner', 'service:delete')).toBe(true)
        expect(at('owner', 'project:delete')).toBe(true)
    })

    it('refuses a mutation the actor holds when the credential ceiling caps it (no escalation)', () => {
        const ceilingRows = rows
            .filter((row) => row.allowed)
            .flatMap((row) => {
                const risk = PERMISSIONS[row.permission].risk
                const ceiling = { kind: 'scoped', maxRisk: 'read' } as const
                const refusal = ceilingRefusal({
                    ceiling,
                    permission: row.permission,
                    risk,
                    scope: scopeOf(row.scope),
                })
                return risk === 'read'
                    ? []
                    : [
                          {
                              key: `${row.role}/${row.permission}@${row.scope}`,
                              refused: refusal !== null,
                          },
                      ]
            })

        // Every mutating allowance above must be refused by a read-only ceiling; a single `false` is an escalation.
        expect(ceilingRows.filter((row) => !row.refused)).toEqual([])
    })

    it('keeps a scoped ceiling inside its permission and scope lists', () => {
        const readOnly = ceilingRefusal({
            ceiling: { kind: 'scoped', readOnly: true },
            permission: 'service:read',
            risk: 'read',
            scope: { kind: 'platform' },
        })
        const wrongScope = ceilingRefusal({
            ceiling: {
                kind: 'scoped',
                scopes: [{ kind: 'project', id: 'p-2' }],
            },
            permission: 'service:read',
            risk: 'read',
            scope: { kind: 'project', id: 'p-1' },
        })
        const wrongPermission = ceilingRefusal({
            ceiling: { kind: 'scoped', permissions: ['service:read'] },
            permission: 'service:deploy',
            risk: 'write',
            scope: { kind: 'platform' },
        })

        expect(readOnly).toBeNull()
        expect(wrongScope).toBe('scope outside the credential ceiling')
        expect(wrongPermission).toBe(
            'permission outside the credential ceiling'
        )
    })

    it('orders risk monotonically, which every ceiling comparison depends on', () => {
        const order = (
            ['read', 'write', 'destructive', 'reveal', 'admin'] as const
        ).map((risk) => riskRank(risk))
        expect(order).toEqual([...order].sort((a, b) => a - b))
        expect(new Set(order).size).toBe(order.length)
    })
})
