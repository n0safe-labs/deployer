import { describe, expect, it } from 'vitest'

import {
    assignmentMismatch,
    describeScope,
    effectiveBuckets,
    illegalSelection,
    matrixRows,
    optionsForScope,
    permissionAllowedAtScope,
    refusalExplanation,
    roleScopeLabel,
    roleTemplateLabel,
    samePermissionSet,
    scopeNeedsResource,
} from './role-model'

const options = [
    {
        id: 'p1',
        label: 'Acme',
        scope: 'project' as const,
        parentId: null,
    },
    {
        id: 'e1',
        label: 'Staging',
        scope: 'environment' as const,
        parentId: 'p1',
    },
    {
        id: 'n1',
        label: 'node-a',
        scope: 'node' as const,
        parentId: null,
    },
]

const catalog = [
    {
        resource: 'service',
        label: 'Services',
        permissions: [
            {
                key: 'service:deploy',
                label: 'Services: deploy',
                description: 'Deploy a service.',
                grantable: true,
                scopes: ['global', 'project', 'environment'],
                risk: 'write',
            },
            {
                key: 'user:delete',
                label: 'Users: delete',
                description: 'Remove a user.',
                grantable: true,
                scopes: ['global'],
                risk: 'destructive',
            },
        ],
    },
]

describe('role scopes', () => {
    it('labels every scope and knows which need a resource', () => {
        expect(roleScopeLabel('global')).toBe('Global')
        expect(roleScopeLabel('node')).toBe('Node')
        expect(scopeNeedsResource('global')).toBe(false)
        expect(scopeNeedsResource('project')).toBe(true)
    })

    it('offers only the options of the chosen kind', () => {
        expect(optionsForScope('project', options)).toEqual([options[0]])
        expect(optionsForScope('global', options)).toEqual([])
    })

    it('describes a resource by its label, or its id when the option was not read', () => {
        expect(describeScope('project', 'p1', options)).toBe('Project: Acme')
        expect(describeScope('environment', 'e1', options)).toBe(
            'Environment: Staging'
        )
        expect(describeScope('node', 'gone', options)).toBe('Node: gone')
        expect(describeScope('global', null, options)).toBe('Global')
    })

    it('explains a mismatch before the request', () => {
        expect(
            assignmentMismatch({
                roleScope: 'project',
                roleResourceId: null,
                scope: 'project',
                scopeId: 'p1',
            })
        ).toBeNull()
        expect(
            assignmentMismatch({
                roleScope: 'project',
                roleResourceId: null,
                scope: 'environment',
                scopeId: 'e1',
            })
        ).toContain('project-scoped')
        expect(
            assignmentMismatch({
                roleScope: 'node',
                roleResourceId: null,
                scope: 'node',
                scopeId: null,
            })
        ).toContain('Choose the node')
        expect(
            assignmentMismatch({
                roleScope: 'project',
                roleResourceId: 'p2',
                scope: 'project',
                scopeId: 'p1',
            })
        ).toContain('bound to one resource')
    })
})

describe('role provenance', () => {
    it('words a recorded template in the past tense and nothing for none', () => {
        expect(roleTemplateLabel('release-manager')).toBe(
            'Started from release-manager'
        )
        expect(roleTemplateLabel(null)).toBeNull()
        expect(roleTemplateLabel('')).toBeNull()
        expect(roleTemplateLabel('  ')).toBeNull()
    })
})

describe('permission matrix', () => {
    it('flattens and filters by key, label or description', () => {
        expect(matrixRows(catalog).map((row) => row.key)).toEqual([
            'service:deploy',
            'user:delete',
        ])
        expect(matrixRows(catalog, 'deploy').map((row) => row.key)).toEqual([
            'service:deploy',
        ])
    })

    it('uses the server-shipped scopes, not a second client policy', () => {
        const [deploy, remove] = matrixRows(catalog)
        expect(permissionAllowedAtScope(deploy!, 'project')).toBe(true)
        expect(permissionAllowedAtScope(deploy!, 'node')).toBe(false)
        expect(permissionAllowedAtScope(remove!, 'global')).toBe(true)
        expect(permissionAllowedAtScope(remove!, 'project')).toBe(false)
    })

    it('names the selections a scope change made illegal', () => {
        const wrong = illegalSelection(
            catalog,
            new Set(['user:delete']),
            'project'
        )
        expect(wrong.map((row) => row.key)).toEqual(['user:delete'])
    })
})

describe('effective preview and refusal', () => {
    it('sorts the buckets and counts the union', () => {
        expect(
            effectiveBuckets({
                builtIn: ['service:read'],
                custom: ['service:deploy', 'service:read'],
                denied: ['user:delete'],
            })
        ).toEqual({
            builtIn: ['service:read'],
            custom: ['service:deploy', 'service:read'],
            denied: ['user:delete'],
            total: 2,
        })
    })

    it('reads the public message of a domain error and never prints an object', () => {
        expect(refusalExplanation(new Error('you do not hold it'))).toBe(
            'you do not hold it'
        )
        expect(refusalExplanation({ data: { message: 'refused' } })).toBe(
            'refused'
        )
        expect(refusalExplanation({})).toBe('The server refused this change.')
    })

    it('compares selections without order', () => {
        expect(samePermissionSet(new Set(['a', 'b']), ['b', 'a'])).toBe(true)
        expect(samePermissionSet(new Set(['a']), ['a', 'b'])).toBe(false)
    })
})
