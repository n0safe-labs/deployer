import { describe, expect, it } from 'vitest'

import { groupApplySchema, groupNodeSchema, groupTreeSchema } from './index'

const groupId = '00000000-0000-4000-8000-000000000001'

describe('group tree version contract', () => {
    it('requires positive integer version on group nodes and the tree', () => {
        expect(
            groupNodeSchema.parse({
                id: groupId,
                parentId: null,
                name: 'Company',
                slug: 'company',
                path: 'company',
                description: null,
                projectId: null,
                reserved: false,
                depth: 1,
                services: 0,
                groups: 0,
                version: 3,
            }).version
        ).toBe(3)
        expect(
            groupNodeSchema.safeParse({
                id: groupId,
                parentId: null,
                name: 'Company',
                slug: 'company',
                path: 'company',
                description: null,
                projectId: null,
                reserved: false,
                depth: 1,
                services: 0,
                groups: 0,
            }).success
        ).toBe(false)

        const emptyTree = {
            groups: [],
            services: [],
            settings: [],
            environments: [],
            serviceEnvironments: [],
            blueprints: [],
            ports: [],
            bindings: [],
            policies: [],
        }
        expect(groupTreeSchema.safeParse(emptyTree).success).toBe(false)
        expect(
            groupTreeSchema.safeParse({ ...emptyTree, version: 1 }).success
        ).toBe(true)
    })

    it('requires a positive expectedVersion on whole-tree apply', () => {
        const apply = {
            groups: [
                {
                    id: groupId,
                    parentId: null,
                    name: 'Company',
                    slug: 'company',
                    description: null,
                    projectId: null,
                    reserved: false,
                },
            ],
            services: [],
            settings: [],
            environments: [],
            serviceEnvironments: [],
            blueprints: [],
            ports: [],
            bindings: [],
            policies: [],
        }
        expect(groupApplySchema.safeParse(apply).success).toBe(false)
        expect(
            groupApplySchema.safeParse({ ...apply, expectedVersion: 0 }).success
        ).toBe(false)
        expect(
            groupApplySchema.safeParse({ ...apply, expectedVersion: 2 }).success
        ).toBe(true)
    })
})
