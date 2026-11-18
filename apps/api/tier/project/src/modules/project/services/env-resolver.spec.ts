import { describe, expect, it } from 'vitest'

import { readServiceDependencyTargetConfig } from '@deployer/project-contracts/modules/service/dependencies/shared'

import {
    edgeTarget,
    resolveEnvironmentGraph,
    sha256,
    type EnvDependencyEdge,
    type EnvGraphNode,
    type EnvResolution,
} from './env-resolver'

function node(
    overrides: Partial<EnvGraphNode> & Pick<EnvGraphNode, 'serviceId' | 'name'>
): EnvGraphNode {
    return {
        port: null,
        customDomains: [],
        edges: [],
        layers: {},
        ...overrides,
    }
}

function edge(
    dependsOnServiceId: string,
    target: Partial<ReturnType<typeof readServiceDependencyTargetConfig>> = {}
): EnvDependencyEdge {
    return {
        dependsOnServiceId,
        isRequired: true,
        targetConfig: readServiceDependencyTargetConfig(target),
    }
}

function ok(result: EnvResolution) {
    if (!result.ok) throw new Error(`expected success: ${result.failure.code}`)
    return result
}

function failureOf(result: EnvResolution) {
    if (result.ok) throw new Error('expected a failure')
    return result.failure
}

describe('env resolution: layer precedence (project < dependency < environment < service < preview)', () => {
    const root = node({
        serviceId: 'svc-root',
        name: 'web',
        layers: {
            project: [{ key: 'FROM_PROJECT', value: 'p' }],
            environment: [
                { key: 'FROM_PROJECT', value: 'e' },
                { key: 'FROM_ENV', value: 'e' },
            ],
            service: [
                { key: 'FROM_ENV', value: 's' },
                { key: 'FROM_SERVICE', value: 's' },
            ],
            preview: [
                { key: 'FROM_SERVICE', value: 'v' },
                { key: 'FROM_PREVIEW', value: 'v' },
            ],
        },
    })

    it('keeps the highest layer per key and reports which layers applied', () => {
        const result = ok(
            resolveEnvironmentGraph(
                'svc-root',
                new Map([[root.serviceId, root]])
            )
        )
        const values = Object.fromEntries(
            result.entries.map((entry) => [entry.key, entry.value])
        )
        expect(values).toEqual({
            FROM_PROJECT: 'e',
            FROM_ENV: 's',
            FROM_SERVICE: 'v',
            FROM_PREVIEW: 'v',
        })
        expect(result.layers).toEqual(['environment', 'service', 'preview'])
    })

    it('is deterministic: the hash does not depend on layer insertion order', () => {
        const first = node({
            serviceId: 'svc-root',
            name: 'web',
            layers: {
                project: [{ key: 'A', value: '1' }],
                service: [{ key: 'B', value: '2' }],
            },
        })
        const second = node({
            serviceId: 'svc-root',
            name: 'web',
            layers: {
                service: [{ key: 'B', value: '2' }],
                project: [{ key: 'A', value: '1' }],
            },
        })
        const a = ok(
            resolveEnvironmentGraph(
                'svc-root',
                new Map([[first.serviceId, first]])
            )
        )
        const b = ok(
            resolveEnvironmentGraph(
                'svc-root',
                new Map([[second.serviceId, second]])
            )
        )
        expect(a.hash).toMatch(/^[a-f0-9]{64}$/)
        expect(sha256('x')).toHaveLength(64)
        expect(b.hash).toBe(a.hash)
    })
})

describe('env resolution: masking and never-plaintext guarantees', () => {
    it('returns no value for a secret, only ref + hash + mask', () => {
        const root = node({
            serviceId: 'svc-root',
            name: 'web',
            layers: {
                environment: [
                    {
                        key: 'DATABASE_URL',
                        value: 'postgres://user:pw@db:5432/app',
                        isSecret: true,
                        ref: 'env:row-1',
                    },
                    { key: 'PUBLIC_HOST', value: 'example.com' },
                ],
            },
        })
        const result = ok(
            resolveEnvironmentGraph(
                'svc-root',
                new Map([[root.serviceId, root]])
            )
        )
        const secret = result.entries.find(
            (entry) => entry.key === 'DATABASE_URL'
        )
        expect(secret).toMatchObject({
            isSecret: true,
            value: null,
            ref: 'env:row-1',
            masked: '••••••',
        })
        expect(secret?.hash).toBe(sha256('postgres://user:pw@db:5432/app'))
        expect(JSON.stringify(result)).not.toContain('postgres://user:pw')

        const plain = result.entries.find(
            (entry) => entry.key === 'PUBLIC_HOST'
        )
        expect(plain).toMatchObject({ value: 'example.com', isSecret: false })
    })

    it('changes the hash when a secret value changes but the ref does not', () => {
        const build = (value: string) =>
            node({
                serviceId: 'svc-root',
                name: 'web',
                layers: {
                    environment: [
                        {
                            key: 'TOKEN',
                            value,
                            isSecret: true,
                            ref: 'env:row-1',
                        },
                    ],
                },
            })
        const a = ok(
            resolveEnvironmentGraph(
                'svc-root',
                new Map([['svc-root', build('a')]])
            )
        )
        const b = ok(
            resolveEnvironmentGraph(
                'svc-root',
                new Map([['svc-root', build('b')]])
            )
        )
        expect(a.hash).not.toBe(b.hash)
    })
})

describe('env resolution: missing and required keys are reported, never defaulted', () => {
    const root = node({
        serviceId: 'svc-root',
        name: 'web',
        layers: {
            service: [
                { key: 'EMPTY_OPTIONAL', value: '' },
                { key: 'EMPTY_REQUIRED', value: '' },
            ],
        },
    })

    it('reports absent required keys and empty values', () => {
        const result = ok(
            resolveEnvironmentGraph(
                'svc-root',
                new Map([[root.serviceId, root]]),
                ['EMPTY_REQUIRED', 'ABSENT_REQUIRED']
            )
        )
        expect(result.missing).toEqual(
            expect.arrayContaining([
                expect.objectContaining({
                    key: 'EMPTY_REQUIRED',
                    required: true,
                    reason: 'empty',
                }),
                expect.objectContaining({
                    key: 'ABSENT_REQUIRED',
                    required: true,
                    reason: 'absent',
                }),
                expect.objectContaining({
                    key: 'EMPTY_OPTIONAL',
                    required: false,
                    reason: 'empty',
                }),
            ])
        )
    })
})

describe('env resolution: dependency links (${{dep.<service>.<field>}})', () => {
    const db = node({
        serviceId: 'svc-db',
        name: 'db',
        port: 5432,
        layers: {
            environment: [
                {
                    key: 'DATABASE_URL',
                    value: 'postgres://db/app',
                    isSecret: true,
                    ref: 'env:db-row',
                },
            ],
        },
    })
    const api = node({
        serviceId: 'svc-api',
        name: 'api',
        port: 8080,
        customDomains: ['api.example.com'],
        edges: [edge('svc-db', { mode: 'isolated' })],
        layers: {
            service: [{ key: 'UPSTREAM', value: '${{dep.db.DATABASE_URL}}' }],
        },
    })
    const web = node({
        serviceId: 'svc-web',
        name: 'web',
        edges: [edge('svc-api')],
        layers: {
            service: [
                { key: 'API_BASE', value: '${{dep.api.internalUrl}}' },
                { key: 'DB_VIA_API', value: '${{dep.api.UPSTREAM}}' },
                { key: 'PUBLIC_API', value: '${{dep.api.url}}' },
            ],
        },
    })

    it('resolves nested refs dependency-first, keeping refs and hashes only', () => {
        const result = ok(
            resolveEnvironmentGraph(
                'svc-web',
                new Map([
                    [web.serviceId, web],
                    [api.serviceId, api],
                    [db.serviceId, db],
                ])
            )
        )
        expect(result.order).toEqual(['svc-db', 'svc-api', 'svc-web'])
        const entries = Object.fromEntries(
            result.entries.map((entry) => [entry.key, entry])
        )
        expect(entries.API_BASE).toMatchObject({
            source: 'dependency',
            value: null,
            ref: 'dep:api:internalUrl',
            masked: '••••••',
        })
        expect(entries.API_BASE?.hash).toBe(sha256('http://api:8080'))
        // The nested secret is referenced, never inlined.
        expect(entries.DB_VIA_API).toMatchObject({
            value: null,
            ref: 'env:db-row',
            isSecret: true,
        })
        expect(entries.DB_VIA_API?.hash).toBe(sha256('postgres://db/app'))
        expect(JSON.stringify(result)).not.toContain('postgres://db/app')
    })

    it('uses a custom domain for `url` and requires a port for `internalUrl`', () => {
        const result = ok(
            resolveEnvironmentGraph(
                'svc-web',
                new Map([
                    [web.serviceId, web],
                    [api.serviceId, api],
                    [db.serviceId, db],
                ])
            )
        )
        const entries = Object.fromEntries(
            result.entries.map((entry) => [entry.key, entry])
        )
        expect(entries.API_BASE?.hash).toBe(sha256('http://api:8080'))
        expect(entries.PUBLIC_API?.hash).toBe(sha256('https://api.example.com'))
    })

    it('fails loudly when the referenced dependency is not declared', () => {
        const lonely = node({
            serviceId: 'svc-web',
            name: 'web',
            layers: {
                service: [{ key: 'API', value: '${{dep.api.internalUrl}}' }],
            },
        })
        const result = resolveEnvironmentGraph(
            'svc-web',
            new Map([[lonely.serviceId, lonely]])
        )
        expect(result).toMatchObject({
            ok: false,
            failure: { code: 'missing_dependency', service: 'api' },
        })
    })

    it('fails loudly on an unknown field', () => {
        const bad = node({
            serviceId: 'svc-web',
            name: 'web',
            edges: [edge('svc-db')],
            layers: {
                service: [{ key: 'X', value: '${{dep.db.nope}}' }],
            },
        })
        const result = resolveEnvironmentGraph(
            'svc-web',
            new Map([
                [bad.serviceId, bad],
                [db.serviceId, db],
            ])
        )
        expect(result).toMatchObject({
            ok: false,
            failure: { code: 'unknown_field', field: 'nope' },
        })
    })

    it('fails loudly when a dependency has no port for internalUrl', () => {
        const noPort = node({
            serviceId: 'svc-db',
            name: 'db',
            port: null,
        })
        const bad = node({
            serviceId: 'svc-web',
            name: 'web',
            edges: [edge('svc-db')],
            layers: {
                service: [{ key: 'X', value: '${{dep.db.internalUrl}}' }],
            },
        })
        const result = resolveEnvironmentGraph(
            'svc-web',
            new Map([
                [bad.serviceId, bad],
                [noPort.serviceId, noPort],
            ])
        )
        expect(result).toMatchObject({
            ok: false,
            failure: { code: 'missing_port', service: 'db' },
        })
    })

    it('fails loudly on a dependency cycle', () => {
        const a = node({
            serviceId: 'svc-a',
            name: 'a',
            edges: [edge('svc-b')],
        })
        const b = node({
            serviceId: 'svc-b',
            name: 'b',
            edges: [edge('svc-a')],
        })
        const result = resolveEnvironmentGraph(
            'svc-a',
            new Map([
                [a.serviceId, a],
                [b.serviceId, b],
            ])
        )
        expect(result).toMatchObject({
            ok: false,
            failure: { code: 'dependency_cycle' },
        })
        const failure = failureOf(result)
        expect(failure.code).toBe('dependency_cycle')
        if (failure.code !== 'dependency_cycle')
            throw new Error('expected a cycle failure')
        expect(failure.path[0]).toBe('svc-a')
        expect(failure.path.at(-1)).toBe('svc-a')
        expect(failure.path).toContain('svc-b')
    })

    it('refuses a reference embedded inside a larger value', () => {
        const root = node({
            serviceId: 'svc-web',
            name: 'web',
            edges: [edge('svc-db')],
            layers: {
                service: [
                    {
                        key: 'DSN',
                        value: 'postgres://${{dep.db.DATABASE_URL}}',
                    },
                ],
            },
        })
        const result = resolveEnvironmentGraph(
            'svc-web',
            new Map([
                [root.serviceId, root],
                [db.serviceId, db],
            ])
        )
        expect(result).toMatchObject({
            ok: false,
            failure: { code: 'unresolved_reference', key: 'DSN' },
        })
    })

    it('applies PROJ-164 link maps as a dependency layer that an explicit value still beats', () => {
        const linked = node({
            serviceId: 'svc-web',
            name: 'web',
            edges: [
                edge('svc-db', {
                    mode: 'staging',
                    environment: 'staging',
                    link: { DATABASE_URL: '${{dep.db.DATABASE_URL}}' },
                }),
            ],
        })
        const withOverride = node({
            ...linked,
            layers: {
                environment: [
                    { key: 'DATABASE_URL', value: 'postgres://explicit/app' },
                ],
            },
        })
        const inherited = ok(
            resolveEnvironmentGraph(
                'svc-web',
                new Map([
                    [linked.serviceId, linked],
                    [db.serviceId, db],
                ])
            )
        )
        expect(
            inherited.entries.find((entry) => entry.key === 'DATABASE_URL')
        ).toMatchObject({
            source: 'dependency',
            value: null,
            ref: 'env:db-row',
        })

        const explicit = ok(
            resolveEnvironmentGraph(
                'svc-web',
                new Map([
                    [withOverride.serviceId, withOverride],
                    [db.serviceId, db],
                ])
            )
        )
        expect(
            explicit.entries.find((entry) => entry.key === 'DATABASE_URL')
        ).toMatchObject({
            source: 'environment',
            value: 'postgres://explicit/app',
        })
    })

    it('accepts the dependency-edge reference form (${{<service>.<field>}})', () => {
        const linked = node({
            serviceId: 'svc-web',
            name: 'web',
            edges: [
                edge('svc-db', {
                    mode: 'isolated',
                    link: { DATABASE_URL: '${{db.DATABASE_URL}}' },
                }),
            ],
        })
        const resolved = ok(
            resolveEnvironmentGraph(
                'svc-web',
                new Map([
                    [linked.serviceId, linked],
                    [db.serviceId, db],
                ])
            )
        )
        expect(
            resolved.entries.find((entry) => entry.key === 'DATABASE_URL')
        ).toMatchObject({
            source: 'dependency',
            value: null,
            ref: 'env:db-row',
        })
    })

    it('does not walk external targets, and a reference into one fails', () => {
        const external = node({
            serviceId: 'svc-web',
            name: 'web',
            edges: [edge('svc-db', { mode: 'external', lifecycle: 'keep' })],
            layers: {
                service: [{ key: 'DB', value: '${{dep.db.DATABASE_URL}}' }],
            },
        })
        const result = resolveEnvironmentGraph(
            'svc-web',
            new Map([[external.serviceId, external]])
        )
        expect(result).toMatchObject({
            ok: false,
            failure: { code: 'missing_dependency', service: 'db' },
        })
    })
})

describe('env resolution: project references (${{project.<key>}})', () => {
    it('resolves a project default as ref + hash, masked, never a literal', () => {
        const web = node({
            serviceId: 'svc-web',
            name: 'web',
            layers: {
                project: [{ key: 'ORIGIN', value: 'https://app.example.com' }],
                service: [{ key: 'WEB_ORIGIN', value: '${{project.ORIGIN}}' }],
            },
        })
        const result = ok(
            resolveEnvironmentGraph('svc-web', new Map([['svc-web', web]]))
        )
        const entry = result.entries.find(
            (candidate) => candidate.key === 'WEB_ORIGIN'
        )
        expect(entry).toMatchObject({
            source: 'project',
            value: null,
            ref: 'project:ORIGIN',
            masked: '••••••',
            isSecret: false,
            manifest: { sync: false },
        })
        expect(entry?.hash).toBe(sha256('https://app.example.com'))
        // The project key itself still resolves normally.
        expect(
            result.entries.find((candidate) => candidate.key === 'ORIGIN')
        ).toMatchObject({
            source: 'project',
            value: 'https://app.example.com',
        })
    })

    it('reads project scope from the project layer, not a higher layer', () => {
        const web = node({
            serviceId: 'svc-web',
            name: 'web',
            layers: {
                project: [{ key: 'MODE', value: 'project' }],
                service: [
                    { key: 'MODE', value: 'service' },
                    { key: 'COPIED_MODE', value: '${{project.MODE}}' },
                ],
            },
        })
        const result = ok(
            resolveEnvironmentGraph('svc-web', new Map([['svc-web', web]]))
        )
        expect(
            result.entries.find((candidate) => candidate.key === 'COPIED_MODE')
                ?.hash
        ).toBe(sha256('project'))
    })

    it('fails loudly when the project has no such default', () => {
        const web = node({
            serviceId: 'svc-web',
            name: 'web',
            layers: {
                service: [{ key: 'ORIGIN', value: '${{project.ORIGIN}}' }],
            },
        })
        const result = resolveEnvironmentGraph(
            'svc-web',
            new Map([['svc-web', web]])
        )
        expect(result).toMatchObject({
            ok: false,
            failure: {
                code: 'missing_project_variable',
                key: 'ORIGIN',
                variable: 'ORIGIN',
            },
        })
    })

    it('fails loudly when the referenced project default is empty', () => {
        const web = node({
            serviceId: 'svc-web',
            name: 'web',
            layers: {
                project: [{ key: 'ORIGIN', value: '' }],
                service: [{ key: 'URL', value: '${{project.ORIGIN}}' }],
            },
        })
        const result = resolveEnvironmentGraph(
            'svc-web',
            new Map([['svc-web', web]])
        )
        const failure = failureOf(result)
        expect(failure.code).toBe('missing_project_variable')
        if (failure.code !== 'missing_project_variable')
            throw new Error('expected a project reference failure')
        expect(failure.detail).toContain('empty')
    })

    it('reaches a dependency named `project` only through `dep.project.`', () => {
        const namedProject = node({
            serviceId: 'svc-project',
            name: 'project',
            port: 4000,
            layers: { service: [{ key: 'PORT', value: '4000' }] },
        })
        const web = node({
            serviceId: 'svc-web',
            name: 'web',
            edges: [edge('svc-project')],
            layers: {
                project: [{ key: 'internalUrl', value: 'project-default' }],
                service: [
                    { key: 'PROJECT_SVC', value: '${{dep.project.PORT}}' },
                    { key: 'SCOPED', value: '${{project.internalUrl}}' },
                ],
            },
        })
        const result = ok(
            resolveEnvironmentGraph(
                'svc-web',
                new Map([
                    ['svc-web', web],
                    ['svc-project', namedProject],
                ])
            )
        )
        expect(
            result.entries.find((candidate) => candidate.key === 'PROJECT_SVC')
        ).toMatchObject({
            source: 'dependency',
            ref: 'dep:project:PORT',
        })
        expect(
            result.entries.find((candidate) => candidate.key === 'SCOPED')
        ).toMatchObject({
            source: 'project',
            ref: 'project:internalUrl',
            hash: sha256('project-default'),
        })
    })
})

describe('edgeTarget: preview hop wins over the PROJ-164 policy', () => {
    const preview = (
        resolution: 'root' | 'linked-preview' | 'fixed' | 'mock' | 'derive',
        targetEnvironment?: string
    ) => ({
        serviceId: 'd0000000-0000-4000-8000-000000000001',
        serviceName: 'db',
        resolution,
        targetEnvironment,
        depth: 1,
        path: 'root/db',
    })

    it('shares the consumer environment by default', () => {
        expect(edgeTarget(edge('svc-db'))).toEqual({
            kind: 'environment',
            name: null,
        })
    })

    it('names the environment a staging edge reuses', () => {
        expect(
            edgeTarget(edge('svc-db', { mode: 'staging', environment: 'qa' }))
        ).toEqual({ kind: 'environment', name: 'qa' })
    })

    it('treats an external edge as link-only', () => {
        expect(
            edgeTarget(edge('svc-db', { mode: 'external', lifecycle: 'keep' }))
        ).toEqual({ kind: 'external' })
    })

    it('follows the preview engine: fixed/derive name an environment, mock is link-only', () => {
        expect(
            edgeTarget({
                ...edge('svc-db', { mode: 'shared' }),
                previewNode: preview('fixed', 'staging'),
            })
        ).toEqual({ kind: 'environment', name: 'staging' })
        expect(
            edgeTarget({
                ...edge('svc-db'),
                previewNode: preview('derive', 'pr-42'),
            })
        ).toEqual({ kind: 'environment', name: 'pr-42' })
        expect(
            edgeTarget({
                ...edge('svc-db'),
                previewNode: preview('mock'),
            })
        ).toEqual({ kind: 'external' })
        expect(
            edgeTarget({
                ...edge('svc-db'),
                previewNode: preview('linked-preview'),
            })
        ).toEqual({ kind: 'environment', name: null })
    })
})

describe('manifest projection (types imported from project-contracts, never copied)', () => {
    it('writes a literal only for a plain value and sync:false for secrets/refs', () => {
        const db = node({
            serviceId: 'svc-db',
            name: 'db',
            port: 5432,
            layers: {
                environment: [
                    {
                        key: 'DATABASE_URL',
                        value: 'postgres://db/app',
                        isSecret: true,
                        ref: 'env:db-row',
                    },
                ],
            },
        })
        const web = node({
            serviceId: 'svc-web',
            name: 'web',
            port: 8080,
            edges: [edge('svc-db')],
            layers: {
                environment: [
                    { key: 'TOKEN', value: 'secret', isSecret: true },
                ],
                service: [
                    { key: 'PLAIN', value: 'plain' },
                    { key: 'DSN', value: '${{dep.db.DATABASE_URL}}' },
                ],
            },
        })
        const result = ok(
            resolveEnvironmentGraph(
                'svc-web',
                new Map([
                    [web.serviceId, web],
                    [db.serviceId, db],
                ])
            )
        )
        const entries = Object.fromEntries(
            result.entries.map((entry) => [entry.key, entry])
        )
        expect(entries.PLAIN?.manifest).toBe('plain')
        expect(entries.TOKEN?.manifest).toEqual({ sync: false })
        expect(entries.DSN?.manifest).toEqual({ sync: false })
        expect(JSON.stringify(result)).not.toContain('postgres://db/app')
    })
})

describe('env resolution: shared variable groups (PROJ-026)', () => {
    it('lets a group beat the environment layer and the service beat the group', () => {
        const root = node({
            serviceId: 'svc-root',
            name: 'web',
            layers: {
                project: [{ key: 'SHARED', value: 'project' }],
                environment: [
                    { key: 'SHARED', value: 'environment' },
                    { key: 'ENV_ONLY', value: 'environment' },
                ],
                group: [
                    { key: 'SHARED', value: 'group' },
                    { key: 'ENV_ONLY', value: 'group' },
                    { key: 'GROUP_ONLY', value: 'group' },
                ],
                service: [{ key: 'GROUP_ONLY', value: 'service' }],
            },
        })
        const result = ok(
            resolveEnvironmentGraph(
                'svc-root',
                new Map([[root.serviceId, root]])
            )
        )
        const entries = Object.fromEntries(
            result.entries.map((entry) => [entry.key, entry])
        )
        expect(entries.SHARED?.value).toBe('group')
        expect(entries.SHARED?.source).toBe('group')
        // The group beats the environment row...
        expect(entries.ENV_ONLY?.value).toBe('group')
        // ...and the service's own value still wins over the group.
        expect(entries.GROUP_ONLY?.value).toBe('service')
        expect(result.layers).toEqual(['environment', 'group', 'service'])
    })

    it('applies groups in the order the store returns them (later wins)', () => {
        // The store orders by priority then name; the resolver must not reorder.
        const root = node({
            serviceId: 'svc-root',
            name: 'web',
            layers: {
                group: [
                    { key: 'REGION', value: 'eu-west-1' },
                    { key: 'REGION', value: 'us-east-1' },
                ],
            },
        })
        const result = ok(
            resolveEnvironmentGraph(
                'svc-root',
                new Map([[root.serviceId, root]])
            )
        )
        expect(result.entries[0]?.value).toBe('us-east-1')
    })
})

describe('env resolution: build vs runtime scope (PROJ-025)', () => {
    it('drops a build-only service variable from the runtime projection', () => {
        const root = node({
            serviceId: 'svc-root',
            name: 'web',
            layers: {
                service: [
                    {
                        key: 'VITE_API_URL',
                        value: 'https://api.test',
                        scope: 'build',
                    },
                    { key: 'PORT', value: '3000' },
                ],
            },
        })
        const result = ok(
            resolveEnvironmentGraph(
                'svc-root',
                new Map([[root.serviceId, root]])
            )
        )

        expect(result.entries.map((entry) => entry.key)).toEqual(['PORT'])
        expect(result.entries[0]?.scope).toBe('runtime')
    })

    it('keeps a `both` variable and reports its scope', () => {
        const root = node({
            serviceId: 'svc-root',
            name: 'web',
            layers: {
                service: [
                    { key: 'NODE_ENV', value: 'production', scope: 'both' },
                ],
            },
        })
        const result = ok(
            resolveEnvironmentGraph(
                'svc-root',
                new Map([[root.serviceId, root]])
            )
        )

        expect(result.entries).toHaveLength(1)
        expect(result.entries[0]).toMatchObject({
            key: 'NODE_ENV',
            scope: 'both',
            value: 'production',
        })
    })

    it('keeps a build-only secret out of the manifest and the value out of the read model', () => {
        const root = node({
            serviceId: 'svc-root',
            name: 'web',
            layers: {
                service: [
                    {
                        key: 'NPM_TOKEN',
                        value: 'npm_live',
                        isSecret: true,
                        scope: 'build',
                    },
                    {
                        key: 'API_TOKEN',
                        value: 'tok_live',
                        isSecret: true,
                        scope: 'runtime',
                    },
                ],
            },
        })
        const result = ok(
            resolveEnvironmentGraph(
                'svc-root',
                new Map([[root.serviceId, root]])
            )
        )

        expect(result.entries.map((entry) => entry.key)).toEqual(['API_TOKEN'])
        expect(JSON.stringify(result.entries)).not.toContain('npm_live')
        expect(JSON.stringify(result.entries)).not.toContain('tok_live')
    })

    it('refuses a build-only variable that is a reference instead of dropping it silently', () => {
        const dependency = node({ serviceId: 'svc-db', name: 'db', port: 5432 })
        const root = node({
            serviceId: 'svc-root',
            name: 'web',
            edges: [edge('svc-db')],
            layers: {
                service: [
                    {
                        key: 'DATABASE_URL',
                        value: '${{dep.db.internalUrl}}',
                        scope: 'build',
                    },
                ],
            },
        })
        const result = resolveEnvironmentGraph(
            'svc-root',
            new Map([
                [root.serviceId, root],
                [dependency.serviceId, dependency],
            ])
        )

        expect(failureOf(result).code).toBe('unresolved_reference')
    })
})
