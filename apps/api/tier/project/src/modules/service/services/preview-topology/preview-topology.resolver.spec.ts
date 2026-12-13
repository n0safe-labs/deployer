import { describe, expect, it } from 'vitest'

import type { ServiceDependencyTargetConfig } from '@deployer/project-contracts/modules/service/dependencies/shared'

import { resolvePreviewTopology } from './preview-topology.resolver'

import type {
    TopologyContext,
    TopologyServiceRecord,
} from './preview-topology.resolver'

const ctxOf = (
    services: TopologyServiceRecord[],
    deps: Record<
        string,
        {
            dependsOnServiceId: string
            isRequired: boolean
            targetConfig?: ServiceDependencyTargetConfig
        }[]
    >
): TopologyContext => ({
    services: new Map(services.map((service) => [service.id, service])),
    deps: new Map(
        Object.entries(deps).map(([id, edges]) => [
            id,
            edges.map((edge) => ({ serviceId: id, ...edge })),
        ])
    ),
    contracts: {},
    input: { environment: 'preview' },
})

const api: TopologyServiceRecord = {
    id: 'api',
    name: 'api',
    preview: { backendResolution: { mode: 'isolated' } },
}

const web: TopologyServiceRecord = { id: 'web', name: 'web' }

const root = (nodes: ReturnType<typeof resolvePreviewTopology>['nodes']) =>
    nodes[0]

describe('resolvePreviewTopology — PROJ-164 dependency modes', () => {
    it('defaults an unconfigured service to isolated-per-preview', () => {
        const { nodes } = resolvePreviewTopology(
            'web',
            ctxOf([web, api], {
                web: [{ dependsOnServiceId: 'api', isRequired: true }],
            })
        )
        const apiNode = nodes.find((node) => node.serviceId === 'api')
        expect(apiNode?.resolution).toBe('isolated')
        expect(apiNode?.teardown).toBe('preview')
        expect(root(nodes)?.teardown).toBe('preview')
    })

    it('resolves staging to a reused instance with its DB strategy', () => {
        const { nodes } = resolvePreviewTopology(
            'web',
            ctxOf(
                [
                    web,
                    {
                        ...api,
                        preview: {
                            backendResolution: {
                                mode: 'staging',
                                database: {
                                    mode: 'seeded',
                                    seed: { kind: 'schema' },
                                },
                            },
                        },
                    },
                ],
                { web: [{ dependsOnServiceId: 'api', isRequired: true }] }
            )
        )
        const apiNode = nodes.find((node) => node.serviceId === 'api')
        expect(apiNode?.resolution).toBe('staging')
        expect(apiNode?.targetEnvironment).toBe('staging')
        expect(apiNode?.teardown).toBe('none')
        expect(apiNode?.database).toEqual({
            mode: 'seeded',
            seedKind: 'schema',
        })
    })

    it('resolves ephemeral to a run-scoped instance', () => {
        const { nodes } = resolvePreviewTopology(
            'web',
            ctxOf(
                [
                    web,
                    {
                        ...api,
                        preview: {
                            backendResolution: { mode: 'ephemeral' },
                        },
                    },
                ],
                { web: [{ dependsOnServiceId: 'api', isRequired: true }] }
            )
        )
        expect(nodes.find((node) => node.serviceId === 'api')?.teardown).toBe(
            'run'
        )
    })

    it('resolves shared to the named long-lived instance', () => {
        const { nodes } = resolvePreviewTopology(
            'web',
            ctxOf(
                [
                    web,
                    {
                        ...api,
                        preview: {
                            backendResolution: {
                                mode: 'shared',
                                targetServiceId: 'api-staging',
                                targetEnvironment: 'staging',
                            },
                        },
                    },
                ],
                { web: [{ dependsOnServiceId: 'api', isRequired: true }] }
            )
        )
        const apiNode = nodes.find((node) => node.serviceId === 'api-staging')
        expect(apiNode?.resolution).toBe('shared')
        expect(apiNode?.teardown).toBe('none')
    })

    it('resolves external links without creating anything', () => {
        const { nodes } = resolvePreviewTopology(
            'web',
            ctxOf(
                [
                    web,
                    {
                        ...api,
                        preview: {
                            backendResolution: {
                                mode: 'external',
                                url: 'https://api.example.com',
                                credentialRef: 'secret/API_TOKEN',
                            },
                        },
                    },
                ],
                { web: [{ dependsOnServiceId: 'api', isRequired: true }] }
            )
        )
        const apiNode = nodes.find((node) => node.serviceId === 'api')
        expect(apiNode?.resolution).toBe('external')
        expect(apiNode?.externalUrl).toBe('https://api.example.com')
        expect(apiNode?.externalCredentialRef).toBe('secret/API_TOKEN')
        expect(apiNode?.teardown).toBe('none')
    })

    it('reports a contract-invalid mock instead of silently swapping', () => {
        const { nodes } = resolvePreviewTopology(
            'web',
            ctxOf(
                [
                    web,
                    {
                        ...api,
                        implementsContract: { contractRef: 'contracts/api' },
                        preview: {
                            backendResolution: { mode: 'mock', mockRef: 'm' },
                        },
                    },
                    {
                        id: 'm',
                        name: 'mock-api',
                        implementsContract: { contractRef: 'contracts/other' },
                    },
                ],
                { web: [{ dependsOnServiceId: 'api', isRequired: true }] }
            )
        )
        const mockNode = nodes.find((node) => node.resolution === 'mock')
        expect(mockNode?.mockValidated).toBe(false)
    })

    it('applies the stored per-edge policy over the dependency template', () => {
        const { nodes } = resolvePreviewTopology(
            'web',
            ctxOf([web, api], {
                web: [
                    {
                        dependsOnServiceId: 'api',
                        isRequired: true,
                        targetConfig: {
                            mode: 'staging',
                            environment: 'qa',
                            link: { API_URL: '${{api.url}}' },
                            seed: 'none',
                            lifecycle: 'destroy',
                        },
                    },
                ],
            })
        )
        const apiNode = nodes.find((node) => node.serviceId === 'api')
        expect(apiNode?.resolution).toBe('staging')
        expect(apiNode?.targetEnvironment).toBe('qa')
        expect(apiNode?.teardown).toBe('none')
        expect(apiNode?.envVar).toBe('API_URL')
    })

    it('follows a linked service own policy for mode=inherit', () => {
        const { nodes } = resolvePreviewTopology(
            'web',
            ctxOf(
                [
                    {
                        ...web,
                        preview: {
                            backendResolution: { mode: 'isolated' },
                            linkedServices: [
                                {
                                    serviceId: 'api',
                                    mode: 'inherit',
                                    envVar: 'API_URL',
                                },
                            ],
                        },
                    },
                    {
                        ...api,
                        preview: {
                            backendResolution: {
                                mode: 'staging',
                                database: {
                                    mode: 'seeded',
                                    seed: { kind: 'schema' },
                                },
                            },
                        },
                    },
                ],
                {}
            )
        )
        const apiNode = nodes.find((node) => node.serviceId === 'api')
        expect(apiNode?.resolution).toBe('staging')
        expect(apiNode?.teardown).toBe('none')
        expect(apiNode?.database).toEqual({
            mode: 'seeded',
            seedKind: 'schema',
        })
        expect(apiNode?.envVar).toBe('API_URL')
    })

    it('records the consumer and env var of a declared link', () => {
        const { nodes } = resolvePreviewTopology(
            'web',
            ctxOf(
                [
                    {
                        ...web,
                        preview: {
                            backendResolution: { mode: 'isolated' },
                            linkedServices: [
                                {
                                    serviceId: 'api',
                                    mode: 'staging',
                                    envVar: 'API_URL',
                                },
                            ],
                        },
                    },
                    api,
                ],
                {}
            )
        )
        const apiNode = nodes.find((node) => node.serviceId === 'api')
        expect(apiNode?.envVar).toBe('API_URL')
        expect(apiNode?.consumerServiceId).toBe('web')
    })
})
