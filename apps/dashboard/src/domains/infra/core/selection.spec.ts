import { describe, expect, it } from 'vitest'

import { ROOT_ID, type TreeState } from '@/domains/tree/core/types'

import { portMappingRows, processRows, selectedTreeTarget } from './selection'
import { nodeIds } from '../types'

const GROUP = {
    id: 'storefront',
    parentId: ROOT_ID,
    slug: 'storefront',
    name: 'Storefront',
    description: '',
    projectId: null,
    reserved: false,
}

const state: TreeState = {
    groups: [
        {
            id: ROOT_ID,
            parentId: null,
            slug: 'company',
            name: 'Company',
            description: '',
            projectId: null,
            reserved: false,
        },
        GROUP,
        {
            id: 'platform',
            parentId: ROOT_ID,
            slug: '_internal',
            name: '_internal',
            description: '',
            projectId: null,
            reserved: true,
        },
    ],
    services: [
        {
            id: 'shop',
            groupId: GROUP.id,
            slug: 'shop',
            name: 'Shop',
            projectId: 'project-1',
        },
        {
            id: 'draft',
            groupId: GROUP.id,
            slug: 'draft',
            name: 'Draft',
            projectId: null,
        },
    ],
    settings: [],
    environments: [],
    serviceEnvironments: {},
    blueprints: [],
    ports: [],
    bindings: [],
    policies: [],
}

describe('selectedTreeTarget', () => {
    it('resolves a group node to the stored group', () => {
        const target = selectedTreeTarget(
            state,
            nodeIds.treeGroup('company/storefront')
        )
        expect(target).toEqual({
            kind: 'group',
            group: GROUP,
            service: null,
            direct: true,
        })
    })

    it('resolves a service node to the stored service and its group', () => {
        const target = selectedTreeTarget(
            state,
            nodeIds.treeService('company/storefront/shop')
        )
        expect(target?.kind).toBe('service')
        expect(target?.group.id).toBe(GROUP.id)
        if (target?.kind !== 'service')
            throw new Error('expected a service target')
        expect(target.service.id).toBe('shop')
        expect(target.direct).toBe(true)
    })

    it('resolves an instance or component to its service without making it the action target', () => {
        const instance = selectedTreeTarget(
            state,
            nodeIds.treeInstance('company/storefront/shop', 'production')
        )
        const component = selectedTreeTarget(
            state,
            nodeIds.treeComponent(
                'company/storefront/shop',
                'production',
                'web'
            )
        )
        expect(instance?.kind).toBe('service')
        expect(instance?.direct).toBe(false)
        expect(component?.kind).toBe('service')
        expect(component?.direct).toBe(false)
    })

    it('does not treat a group boundary as the group itself', () => {
        const target = selectedTreeTarget(
            state,
            `${nodeIds.treeGroup('company/storefront')}:boundary`
        )
        expect(target?.kind).toBe('group')
        expect(target?.group.id).toBe(GROUP.id)
        expect(target?.direct).toBe(false)
    })

    it('returns null for a node the tree does not hold', () => {
        expect(selectedTreeTarget(state, 'ext:stripe')).toBeNull()
        expect(
            selectedTreeTarget(state, nodeIds.treeService('company/missing'))
        ).toBeNull()
    })
})

describe('processRows', () => {
    it('keeps the declared order and names the image default when no command is stored', () => {
        expect(
            processRows([
                {
                    name: 'web',
                    role: 'web',
                    replicas: 2,
                    command: 'node server.js',
                },
                { name: 'worker', role: 'worker', replicas: 1, command: null },
            ])
        ).toEqual([
            {
                name: 'web',
                role: 'web',
                replicas: 2,
                command: 'node server.js',
            },
            {
                name: 'worker',
                role: 'worker',
                replicas: 1,
                command: 'Image default',
            },
        ])
    })
})

describe('portMappingRows', () => {
    it('puts the primary port first when no mapping declares it', () => {
        expect(
            portMappingRows(3000, [
                {
                    name: 'metrics',
                    containerPort: 9090,
                    hostPort: null,
                    protocol: 'tcp',
                },
            ])
        ).toEqual([
            {
                id: 'primary:3000',
                name: null,
                containerPort: 3000,
                hostPort: null,
                protocol: 'tcp',
                primary: true,
            },
            {
                id: 'mapping:tcp:9090',
                name: 'metrics',
                containerPort: 9090,
                hostPort: null,
                protocol: 'tcp',
                primary: false,
            },
        ])
    })

    it('marks the mapping that owns the primary port instead of duplicating it', () => {
        expect(
            portMappingRows(3000, [
                {
                    name: 'http',
                    containerPort: 3000,
                    hostPort: 8080,
                    protocol: 'tcp',
                },
            ])
        ).toEqual([
            {
                id: 'mapping:tcp:3000',
                name: 'http',
                containerPort: 3000,
                hostPort: 8080,
                protocol: 'tcp',
                primary: true,
            },
        ])
    })

    it('leaves the list empty when nothing is declared', () => {
        expect(portMappingRows(null, [])).toEqual([])
    })
})
