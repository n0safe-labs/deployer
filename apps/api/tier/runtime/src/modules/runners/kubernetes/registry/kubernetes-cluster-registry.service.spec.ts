import { Effect } from 'effect'
import { afterEach, describe, expect, it, vi } from 'vitest'

import {
    RuntimeInvalid,
    RuntimeNotFound,
} from '../../../../core/runtime.errors'
import { RunnerEnvPort } from '../../runners.ports'
import { provideTo, run } from '../../testing'

import { KubernetesClusterRepository } from './kubernetes-cluster.repository'
import { KubernetesClusterRegistry } from './kubernetes-cluster-registry.service'

import type {
    KubernetesClusterRepositoryShape,
    KubernetesClusterView,
} from './kubernetes-cluster.repository'

function view(
    over: Partial<KubernetesClusterView> = {}
): KubernetesClusterView {
    return {
        id: 'cluster-1',
        name: 'production',
        apiUrl: 'https://k8s.example.com',
        namespace: 'deployer',
        authMode: 'token',
        hasToken: true,
        hasCaCert: false,
        routeBaseUrl: null,
        ingressClass: null,
        gatewayName: null,
        gatewayNamespace: null,
        storageClass: null,
        defaultCluster: false,
        status: 'pending',
        lastError: null,
        lastCheckedAt: null,
        createdAt: '2026-12-10T11:20:00.000Z',
        updatedAt: '2026-12-10T11:20:00.000Z',
        ...over,
    }
}

function fakeRepository(
    over: Partial<KubernetesClusterRepositoryShape> = {}
): KubernetesClusterRepositoryShape {
    return {
        list: () => Effect.succeed([]),
        findById: () => Effect.succeed(null),
        credentials: () => Effect.succeed(null),
        insert: (input) =>
            Effect.succeed(
                view({
                    name: input.name ?? 'production',
                    apiUrl: input.apiUrl ?? 'https://k8s.example.com',
                    namespace: input.namespace ?? 'default',
                })
            ),
        update: () => Effect.succeed(null),
        remove: () => Effect.succeed(false),
        clearDefault: () => Effect.void,
        setProbeResult: () => Effect.succeed(null),
        findDefault: () => Effect.succeed(null),
        ...over,
    }
}

function envOf(values: Record<string, string>) {
    return {
        get: (key: string) => values[key],
    } as never
}

function registryWith(
    repository: KubernetesClusterRepositoryShape,
    env: Record<string, string> = {}
) {
    return provideTo(
        new KubernetesClusterRegistry.live(),
        (effect) =>
            effect.pipe(
                Effect.provideService(KubernetesClusterRepository, repository),
                Effect.provideService(RunnerEnvPort, envOf(env))
            ) as Effect.Effect<unknown>
    )
}

function json(body: unknown, status = 200): Response {
    return new Response(JSON.stringify(body), {
        status,
        headers: { 'content-type': 'application/json' },
    })
}

afterEach(() => {
    vi.unstubAllGlobals()
})

describe('KubernetesClusterRegistry', () => {
    it('refuses an API URL that embeds credentials', async () => {
        const inserted: unknown[] = []
        const registry = registryWith(
            fakeRepository({
                insert: (input) => {
                    inserted.push(input)
                    return Effect.succeed(view())
                },
            })
        )

        await expect(
            run(
                registry.create({
                    name: 'production',
                    apiUrl: 'https://user:pass@k8s.example.com',
                    token: 'token',
                })
            )
        ).rejects.toThrow(/without credentials/)
        expect(inserted).toEqual([])
    })

    it('requires a token for token auth mode', async () => {
        const registry = registryWith(fakeRepository())
        await expect(
            run(
                registry.create({
                    name: 'production',
                    apiUrl: 'https://k8s.example.com',
                })
            )
        ).rejects.toThrow(/A token is required/)
    })

    it('creates a token cluster and returns a view without the secret', async () => {
        const inserted: unknown[] = []
        const registry = registryWith(
            fakeRepository({
                insert: (input) => {
                    inserted.push(input)
                    return Effect.succeed(view({ defaultCluster: true }))
                },
            })
        )

        const created = await run(
            registry.create({
                name: 'production',
                apiUrl: 'https://k8s.example.com/',
                namespace: 'deployer',
                token: 'secret-token',
                ingressClass: 'nginx',
                storageClass: 'fast',
                defaultCluster: true,
            })
        )

        expect(created).toMatchObject({ name: 'production' })
        expect(created).not.toHaveProperty('token')
        expect(created).not.toHaveProperty('caCert')
        expect(inserted[0]).toMatchObject({
            apiUrl: 'https://k8s.example.com',
            token: 'secret-token',
            ingressClass: 'nginx',
            storageClass: 'fast',
            defaultCluster: true,
        })
    })

    it('resolves the row over the environment and keeps env routing defaults', async () => {
        const registry = registryWith(
            fakeRepository({
                findById: () =>
                    Effect.succeed(
                        view({
                            apiUrl: 'https://registry.example.com',
                            namespace: 'workloads',
                            routeBaseUrl: null,
                            ingressClass: null,
                            storageClass: null,
                        })
                    ),
                credentials: () =>
                    Effect.succeed({ token: 'row-token', caCert: 'CA PEM' }),
            }),
            {
                KUBERNETES_API_URL: 'https://env.example.com',
                KUBERNETES_TOKEN: 'env-token',
                KUBERNETES_ROUTE_BASE_URL: 'https://apps.example.com',
                KUBERNETES_INGRESS_CLASS: 'traefik',
                KUBERNETES_STORAGE_CLASS: 'standard',
            }
        )

        const config = await run(registry.resolve('cluster-1'))

        expect(config).toMatchObject({
            apiUrl: 'https://registry.example.com',
            token: 'row-token',
            caCert: 'CA PEM',
            namespace: 'workloads',
            routeBaseUrl: 'https://apps.example.com',
            ingressClass: 'traefik',
            storageClass: 'standard',
        })
    })

    it('refuses a disabled cluster', async () => {
        const registry = registryWith(
            fakeRepository({
                findById: () => Effect.succeed(view({ status: 'disabled' })),
            })
        )
        await expect(run(registry.resolve('cluster-1'))).rejects.toThrow(
            /is disabled/
        )
    })

    it('fails a missing cluster with a typed not-found', async () => {
        const registry = registryWith(fakeRepository())
        await expect(run(registry.resolve('missing'))).rejects.toBeInstanceOf(
            RuntimeNotFound
        )
    })

    it('probes /version and records ready', async () => {
        const recorded: unknown[] = []
        const fetchImpl = vi.fn(() =>
            Promise.resolve(
                json({ major: '1', minor: '31', gitVersion: 'v1.31.0' })
            )
        )
        vi.stubGlobal('fetch', fetchImpl)
        const registry = registryWith(
            fakeRepository({
                findById: () => Effect.succeed(view()),
                credentials: () =>
                    Effect.succeed({ token: 'row-token', caCert: null }),
                setProbeResult: (id, result) => {
                    recorded.push({ id, result })
                    return Effect.succeed(
                        view({
                            id,
                            status: result.status,
                            lastError: result.lastError,
                            lastCheckedAt: result.lastCheckedAt.toISOString(),
                        })
                    )
                },
            })
        )

        const probed = await run(registry.probe('cluster-1'))

        expect(fetchImpl).toHaveBeenCalledOnce()
        expect(fetchImpl).toHaveBeenCalledWith(
            expect.stringContaining('/version'),
            expect.anything()
        )
        expect(probed.status).toBe('ready')
        expect(recorded[0]).toMatchObject({
            id: 'cluster-1',
            result: { status: 'ready', lastError: null },
        })
    })

    it('records an unreachable status instead of throwing on a failed probe', async () => {
        vi.stubGlobal(
            'fetch',
            vi.fn(() => Promise.resolve(json({ message: 'nope' }, 503)))
        )
        const registry = registryWith(
            fakeRepository({
                findById: () => Effect.succeed(view()),
                credentials: () =>
                    Effect.succeed({ token: 'row-token', caCert: null }),
                setProbeResult: (id, result) =>
                    Effect.succeed(
                        view({
                            id,
                            status: result.status,
                            lastError: result.lastError,
                        })
                    ),
            })
        )

        const probed = await run(registry.probe('cluster-1'))
        expect(probed.status).toBe('unreachable')
        expect(probed.lastError).toContain('HTTP 503')
    })

    it('clears the previous default when a row becomes the default', async () => {
        const cleared: (string | undefined)[] = []
        const registry = registryWith(
            fakeRepository({
                findById: () => Effect.succeed(view()),
                clearDefault: (exceptId) => {
                    cleared.push(exceptId)
                    return Effect.void
                },
                update: () => Effect.succeed(view({ defaultCluster: true })),
            })
        )

        await run(registry.update('cluster-2', { defaultCluster: true }))
        expect(cleared).toEqual(['cluster-2'])
    })

    it('refuses clearing the token on a token-mode row', async () => {
        const registry = registryWith(
            fakeRepository({
                findById: () => Effect.succeed(view({ hasToken: true })),
            })
        )
        await expect(
            run(registry.update('cluster-1', { token: null }))
        ).rejects.toBeInstanceOf(RuntimeInvalid)
    })
})
