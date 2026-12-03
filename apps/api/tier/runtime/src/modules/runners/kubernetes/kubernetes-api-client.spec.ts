import { describe, expect, it, vi } from 'vitest'

import { RuntimeInvalid } from '../../../core/runtime.errors'
import { run } from '../testing'

import { KubernetesApiClient } from './kubernetes-api-client'
import {
    resolveKubernetesClusterConfig,
    type KubernetesEnvKey,
} from './kubernetes-cluster-config'

function envOf(values: Partial<Record<KubernetesEnvKey, string>>) {
    return {
        get: (key: KubernetesEnvKey) => values[key],
    }
}

function jsonResponse(body: unknown, status = 200): Response {
    return new Response(JSON.stringify(body), {
        status,
        headers: { 'content-type': 'application/json' },
    })
}

describe('resolveKubernetesClusterConfig', () => {
    it('uses explicit KUBERNETES_API_URL + KUBERNETES_TOKEN', async () => {
        const config = await run(
            resolveKubernetesClusterConfig({
                env: envOf({
                    KUBERNETES_API_URL: 'https://k8s.example.com:6443/',
                    KUBERNETES_TOKEN: 'secret-token',
                    KUBERNETES_NAMESPACE: 'workloads',
                    KUBERNETES_ROUTE_BASE_URL: 'https://apps.example.com/',
                }),
            })
        )

        expect(config).toEqual({
            apiUrl: 'https://k8s.example.com:6443',
            token: 'secret-token',
            caCert: null,
            namespace: 'workloads',
            routeBaseUrl: 'https://apps.example.com',
        })
    })

    it('falls back to the mounted in-cluster credentials', async () => {
        const readFileImpl = vi.fn((path: string): Promise<string | null> => {
            if (path.endsWith('/token')) return Promise.resolve('sa-token\n')
            if (path.endsWith('/ca.crt')) return Promise.resolve('CA PEM')
            if (path.endsWith('/namespace')) {
                return Promise.resolve('deployer\n')
            }
            return Promise.reject(new Error('unexpected path'))
        })
        const config = await run(
            resolveKubernetesClusterConfig({
                env: envOf({
                    KUBERNETES_SERVICE_HOST: '10.0.0.1',
                    KUBERNETES_SERVICE_PORT: '6443',
                }),
                readFileImpl,
            })
        )

        expect(config).toMatchObject({
            apiUrl: 'https://10.0.0.1:6443',
            token: 'sa-token',
            caCert: 'CA PEM',
            namespace: 'deployer',
        })
    })

    it('prefers the configured namespace over the environment and the mounted file', async () => {
        const config = await run(
            resolveKubernetesClusterConfig({
                env: envOf({
                    KUBERNETES_API_URL: 'https://k8s.example.com',
                    KUBERNETES_TOKEN: 'token',
                    KUBERNETES_NAMESPACE: 'from-env',
                }),
                namespace: 'from-runner-config',
                readFileImpl: () => Promise.resolve('from-file'),
            })
        )
        expect(config.namespace).toBe('from-runner-config')
    })

    it('fails clearly when no cluster configuration is present', async () => {
        await expect(
            run(resolveKubernetesClusterConfig({ env: envOf({}) }))
        ).rejects.toBeInstanceOf(RuntimeInvalid)
        await expect(
            run(resolveKubernetesClusterConfig({ env: envOf({}) }))
        ).rejects.toThrow(/No Kubernetes cluster configuration/)
    })

    it('refuses a URL with embedded credentials', async () => {
        await expect(
            run(
                resolveKubernetesClusterConfig({
                    env: envOf({
                        KUBERNETES_API_URL: 'https://user:pass@k8s.example.com',
                        KUBERNETES_TOKEN: 'token',
                    }),
                })
            )
        ).rejects.toThrow(/without credentials/)
    })

    it('fails when the explicit API URL has no token', async () => {
        await expect(
            run(
                resolveKubernetesClusterConfig({
                    env: envOf({
                        KUBERNETES_API_URL: 'https://k8s.example.com',
                    }),
                    readFileImpl: () => Promise.resolve(null),
                })
            )
        ).rejects.toThrow(/No Kubernetes credentials/)
    })
})

describe('KubernetesApiClient', () => {
    const config = {
        apiUrl: 'https://k8s.example.com',
        token: 'token',
        caCert: 'CA PEM',
        namespace: 'deployer',
        routeBaseUrl: null,
    }

    it('server-side-applies a Deployment with the field manager and bearer token', async () => {
        const fetchImpl = vi.fn(() =>
            Promise.resolve(
                jsonResponse({
                    metadata: { name: 'web', uid: 'uid-1', generation: 1 },
                })
            )
        )
        const client = new KubernetesApiClient({ ...config, fetchImpl })
        const manifest = {
            apiVersion: 'apps/v1',
            kind: 'Deployment',
            metadata: { name: 'web', namespace: 'deployer' },
            spec: { replicas: 1 },
        }

        const applied = await run(
            client.applyResource('deployments', 'deployer', manifest)
        )

        expect(applied).toMatchObject({ metadata: { uid: 'uid-1' } })
        expect(fetchImpl).toHaveBeenCalledOnce()
        const [url, init] = fetchImpl.mock.calls[0] as unknown as [
            string,
            RequestInit & { tls?: { ca?: string } },
        ]
        expect(url).toBe(
            'https://k8s.example.com/apis/apps/v1/namespaces/deployer/deployments/web?fieldManager=deployer&force=true'
        )
        expect(init.method).toBe('PATCH')
        expect((init.headers as Record<string, string>)['Content-Type']).toBe(
            'application/apply-patch+yaml'
        )
        expect((init.headers as Record<string, string>).Authorization).toBe(
            'Bearer token'
        )
        expect(init.body).toBe(JSON.stringify(manifest))
        expect(init.tls).toEqual({ ca: 'CA PEM' })
    })

    it('applies a Service through the core/v1 path', async () => {
        const fetchImpl = vi.fn((_input: string, _init?: RequestInit) =>
            Promise.resolve(jsonResponse({}))
        )
        const client = new KubernetesApiClient({ ...config, fetchImpl })

        await run(
            client.applyResource('services', 'deployer', {
                metadata: { name: 'web' },
            })
        )

        expect(fetchImpl.mock.calls[0]?.[0]).toBe(
            'https://k8s.example.com/api/v1/namespaces/deployer/services/web?fieldManager=deployer&force=true'
        )
    })

    it('lists resources with an encoded label selector', async () => {
        const fetchImpl = vi.fn((_input: string) =>
            Promise.resolve(
                jsonResponse({ items: [{ metadata: { name: 'old' } }] })
            )
        )
        const client = new KubernetesApiClient({ ...config, fetchImpl })

        const items = await run(
            client.listResources(
                'deployments',
                'deployer',
                'deployer.managed=true,deployer.service_id=svc'
            )
        )

        expect(items).toEqual([{ metadata: { name: 'old' } }])
        expect(fetchImpl.mock.calls[0]?.[0]).toContain(
            'labelSelector=deployer.managed%3Dtrue%2Cdeployer.service_id%3Dsvc'
        )
    })

    it('treats a missing resource as gone, not as a failure', async () => {
        const fetchImpl = vi.fn(() =>
            Promise.resolve(jsonResponse({ message: 'not found' }, 404))
        )
        const client = new KubernetesApiClient({ ...config, fetchImpl })

        await expect(
            run(client.deleteResource('services', 'deployer', 'web'))
        ).resolves.toBeUndefined()
    })

    it('reports the API status and body on a real failure', async () => {
        const fetchImpl = vi.fn(() =>
            Promise.resolve(
                jsonResponse({ message: 'deployments.apps is forbidden' }, 403)
            )
        )
        const client = new KubernetesApiClient({ ...config, fetchImpl })

        await expect(
            run(
                client.applyResource('deployments', 'deployer', {
                    metadata: { name: 'web' },
                })
            )
        ).rejects.toThrow(/HTTP 403.*forbidden/)
    })
})
