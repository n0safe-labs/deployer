import { describe, expect, it } from 'vitest'

import {
    PERMISSIONS,
    capabilitiesOfRole,
    can,
    isPermission,
    type Permission,
} from '@deployer/auth/authz'

/**
 * The page role matrix (`WEB-121`).
 *
 * A component cannot restate a permission: the dashboard asks `useCan('service:delete')` /
 * `useProjectCan(id, 'deployment:rollback')`, and both resolve through the same catalog the API enforces. This test reads
 * the call sites out of the source and answers the two questions a reviewer would otherwise have to trust:
 *
 * 1. every permission a control gates on EXISTS in the catalog (a rename that leaves a stale string would otherwise
 *    silently hide — or worse, never hide — a button);
 * 2. `viewer` (platform) and `member` (project) cannot reach a MUTATING one, so a destructive control is not offered to
 *    a read-only caller.
 *
 * It is a capability matrix, not a rendered-DOM test: rendering every page needs a Next/React harness with API mocks,
 * and the boundary it protects is the catalog, which is the same data both the component and the API read. A control
 * that forgets to ask is invisible to a source scan — the server 403 is what covers that (`SEC-038`).
 */
const SOURCES = import.meta.glob<string>('/src/app/dashboard/**/*.{ts,tsx}', {
    query: '?raw',
    import: 'default',
    eager: true,
})

const USE_CAN = /\buseCan\(\s*'([^']+)'/gu
const USE_PROJECT_CAN = /\buseProjectCan\([^,]+,\s*'([^']+)'/gu

interface Gate {
    readonly file: string
    readonly permission: string
}

function gates(): Gate[] {
    return Object.entries(SOURCES).flatMap(([path, source]) => {
        if (path.includes('.test.')) return []
        const file = path.replace('/src/app/dashboard/', '')
        return [
            ...source.matchAll(USE_CAN),
            ...source.matchAll(USE_PROJECT_CAN),
        ].flatMap((match) =>
            match[1] === undefined ? [] : [{ file, permission: match[1] }]
        )
    })
}

const GATES = gates()
const PERMISSIONS_GATED = [...new Set(GATES.map((gate) => gate.permission))]
const isMutating = (permission: string): permission is Permission =>
    isPermission(permission) && PERMISSIONS[permission].risk !== 'read'
const MUTATING_GATES = GATES.filter(
    (gate): gate is Gate & { readonly permission: Permission } =>
        isMutating(gate.permission)
)
const MUTATING = [...new Set(MUTATING_GATES.map((gate) => gate.permission))]

/** Areas a viewer/member must never be able to mutate from the UI (`WEB-121`'s list). */
const AREAS = {
    projects: /^projects\//u,
    deployments: /deployments\//u,
    docker: /^docker\//u,
    fleet: /^(cluster|nodes|network)\//u,
} as const

/** Baseline roles: `viewer` is the strongest read-only platform role, `member` the read-only project role. */
const BASELINE_ROLES = ['viewer', 'member'] as const

/** A role reaching a mutating capability — the rows that break the rule. */
export function escalationRows(
    entries: readonly {
        readonly file: string
        readonly permission: Permission
    }[],
    roles: readonly string[] = BASELINE_ROLES
): string[] {
    return entries.flatMap(({ file, permission }) => {
        const who = roles.filter((role) =>
            can(capabilitiesOfRole(role), permission)
        )
        return who.length === 0
            ? []
            : [`${file} offers ${permission} to ${who.join(', ')}`]
    })
}

describe('page role matrix (WEB-121)', () => {
    it('finds gated controls in every area', () => {
        expect(GATES.length).toBeGreaterThan(20)
        for (const [area, pattern] of Object.entries(AREAS)) {
            const inArea = GATES.filter((gate) => pattern.test(gate.file))
            expect(
                inArea.length,
                `no gated control found under ${area}`
            ).toBeGreaterThan(0)
        }
    })

    it('names only permissions the catalog declares', () => {
        expect(
            PERMISSIONS_GATED.filter((permission) => !isPermission(permission))
        ).toEqual([])
    })

    it('offers every mutating control to nobody below the mutating tier', () => {
        expect(MUTATING.length).toBeGreaterThan(0)
        expect(escalationRows(MUTATING_GATES)).toEqual([])
    })

    it('covers the four named areas with at least one mutating control each', () => {
        for (const [area, pattern] of Object.entries(AREAS)) {
            const mutating = MUTATING.filter((permission) =>
                MUTATING_GATES.some(
                    (gate) =>
                        pattern.test(gate.file) &&
                        gate.permission === permission
                )
            )
            expect(
                mutating.length,
                `no mutating control under ${area}`
            ).toBeGreaterThan(0)
        }
    })

    it('reports the role that reaches a destructive control, so the guard is not vacuous', () => {
        // The baseline roles cannot reach it by construction; naming `owner` proves the function reports reach instead
        // of always returning an empty list.
        expect(
            escalationRows(
                [
                    {
                        file: 'projects/team/team-view.tsx',
                        permission: 'member:remove',
                    },
                ],
                ['viewer', 'owner']
            )
        ).toEqual(['projects/team/team-view.tsx offers member:remove to owner'])
    })
})
