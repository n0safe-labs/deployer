import { describe, expect, it } from 'vitest'

import {
    roleBodySchema,
    rolePatchBodySchema,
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
