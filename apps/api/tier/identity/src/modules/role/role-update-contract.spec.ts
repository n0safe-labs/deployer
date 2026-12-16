import { describe, expect, it } from 'vitest'

import {
    roleAssignmentSchema,
    roleBodySchema,
    roleGrantExplanationSchema,
    rolePatchBodySchema,
    roleSimulateBodySchema,
} from '@deployer/identity-contracts'

/**
 * A PATCH is the caller's delta. The create body carries defaults (rank 0, global scope, null
 * resource); if the patch reuses them, a label-only edit silently resets privilege fields.
 */
describe('role update contract body', () => {
    it('keeps a label-only patch to exactly the field the caller sent', () => {
        const parsed = rolePatchBodySchema.parse({ label: 'Ops' })

        expect(parsed).toEqual({ label: 'Ops' })
        expect(Object.keys(parsed)).toEqual(['label'])
        for (const absent of [
            'scope',
            'resourceId',
            'rank',
            'description',
            'color',
            'permissions',
        ] as const) {
            expect(parsed).not.toHaveProperty(absent)
        }
    })

    it('survives every field of a full patch', () => {
        const patch = {
            scope: 'project' as const,
            resourceId: 'project-1',
            rank: 3,
            label: 'Ops',
            description: 'Operations',
            color: '#0f0',
            permissions: ['role:read', 'role:write'],
        }

        expect(rolePatchBodySchema.parse(patch)).toEqual(patch)
    })

    it('still applies the create-time defaults on create', () => {
        const created = roleBodySchema.parse({
            name: 'auditor',
            label: 'Auditor',
            permissions: ['role:read'],
        })

        expect(created).toEqual({
            name: 'auditor',
            scope: 'global',
            resourceId: null,
            rank: 0,
            label: 'Auditor',
            description: null,
            color: null,
            permissions: ['role:read'],
            // Create-time provenance default: no template cloned.
            template: null,
        })
    })
})

describe('role grant condition contracts', () => {
    const kinds = [
        ['owner', { ownerId: 'u1' }],
        ['environment', { kind: 'production' }],
        ['time', { notBefore: '2026-12-01T00:00:00Z' }],
        ['ip', { ip: '10.0.0.1' }],
        ['cidr', { cidr: '10.0.0.0/8' }],
        ['ip-range', { from: '10.0.0.1', to: '10.0.0.9' }],
        ['weekday', { days: [1, 3] }],
    ] as const

    it('accepts all seven condition kinds on assignments, simulate and explanation', () => {
        for (const [kind, params] of kinds) {
            const assignment = roleAssignmentSchema.parse({
                id: 'a1',
                subjectType: 'user',
                subjectId: 'u1',
                roleId: 'r1',
                roleName: 'custom',
                roleLabel: 'Custom',
                roleScope: 'project',
                resourceId: null,
                scope: 'project',
                scopeId: 'p1',
                effect: 'allow',
                expiresAt: null,
                notBefore: null,
                condition: { kind, params, summary: kind },
                reason: null,
                createdAt: '2026-12-08T00:00:00Z',
            })
            expect(assignment.condition?.kind).toBe(kind)

            const simulate = roleSimulateBodySchema.parse({
                subjectId: 'u1',
                scope: 'project',
                scopeId: 'p1',
                change: {
                    kind: 'grant',
                    roleId: null,
                    permissions: ['service:deploy'],
                    condition: { kind, params },
                },
            })
            expect(simulate.change.condition?.kind).toBe(kind)

            const explanation = roleGrantExplanationSchema.parse({
                id: 'g1',
                source: 'role',
                role: 'custom',
                permissions: ['service:deploy'],
                scope: 'project',
                scopeId: 'p1',
                effect: 'allow',
                expiresAt: null,
                notBefore: null,
                condition: { kind, summary: kind },
                inherited: false,
            })
            expect(explanation.condition?.kind).toBe(kind)
        }
    })

    it('keeps unknown only on the explanation view, never as an assignable kind', () => {
        expect(
            roleGrantExplanationSchema.shape.condition.safeParse({
                kind: 'unknown',
                summary: 'unknown',
            }).success
        ).toBe(true)
        expect(
            roleAssignmentSchema.shape.condition.safeParse({
                kind: 'unknown',
                params: {},
                summary: 'unknown',
            }).success
        ).toBe(false)
        expect(
            roleSimulateBodySchema.safeParse({
                subjectId: 'u1',
                scope: 'project',
                scopeId: 'p1',
                change: {
                    kind: 'grant',
                    permissions: ['service:deploy'],
                    condition: { kind: 'unknown', params: {} },
                },
            }).success
        ).toBe(false)
    })
})
