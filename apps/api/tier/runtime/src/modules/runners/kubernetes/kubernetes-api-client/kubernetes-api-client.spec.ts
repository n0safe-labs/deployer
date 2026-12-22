import { describe, expect, it, vi } from 'vitest'

import { RuntimeInvalid } from '../../../../core/runtime.errors'
import { run } from '../../testing'
import {
    resolveKubernetesClusterConfig,
    type KubernetesEnvKey,
} from '../kubernetes-cluster-config'

import {
    KubernetesApiClient,
    type KubernetesWebSocket,
    type KubernetesWebSocketFactory,
    type KubernetesWebSocketOptions,
} from './kubernetes-api-client'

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

    it('uses the right API group for ingress, route, PVC and HPA kinds', async () => {
        const urls: string[] = []
        const fetchImpl = vi.fn((input: string) => {
            urls.push(input)
            return Promise.resolve(jsonResponse({}))
        })
        const client = new KubernetesApiClient({ ...config, fetchImpl })

        for (const kind of [
            'ingresses',
            'httproutes',
            'persistentvolumeclaims',
            'horizontalpodautoscalers',
        ] as const) {
            await run(
                client.applyResource(kind, 'deployer', {
                    metadata: { name: 'web' },
                })
            )
        }

        expect(urls).toEqual([
            'https://k8s.example.com/apis/networking.k8s.io/v1/namespaces/deployer/ingresses/web?fieldManager=deployer&force=true',
            'https://k8s.example.com/apis/gateway.networking.k8s.io/v1/namespaces/deployer/httproutes/web?fieldManager=deployer&force=true',
            'https://k8s.example.com/api/v1/namespaces/deployer/persistentvolumeclaims/web?fieldManager=deployer&force=true',
            'https://k8s.example.com/apis/autoscaling/v2/namespaces/deployer/horizontalpodautoscalers/web?fieldManager=deployer&force=true',
        ])
    })

    it('supports jobs, cronjobs, networkpolicies, pdbs, daemonsets and configmaps paths', async () => {
        const urls: string[] = []
        const fetchImpl = vi.fn((input: string) => {
            urls.push(input)
            return Promise.resolve(jsonResponse({}))
        })
        const client = new KubernetesApiClient({ ...config, fetchImpl })

        for (const kind of [
            'jobs',
            'cronjobs',
            'networkpolicies',
            'poddisruptionbudgets',
            'daemonsets',
            'configmaps',
        ] as const) {
            await run(
                client.applyResource(kind, 'deployer', {
                    metadata: { name: 'web' },
                })
            )
        }

        expect(urls).toEqual([
            'https://k8s.example.com/apis/batch/v1/namespaces/deployer/jobs/web?fieldManager=deployer&force=true',
            'https://k8s.example.com/apis/batch/v1/namespaces/deployer/cronjobs/web?fieldManager=deployer&force=true',
            'https://k8s.example.com/apis/networking.k8s.io/v1/namespaces/deployer/networkpolicies/web?fieldManager=deployer&force=true',
            'https://k8s.example.com/apis/policy/v1/namespaces/deployer/poddisruptionbudgets/web?fieldManager=deployer&force=true',
            'https://k8s.example.com/apis/apps/v1/namespaces/deployer/daemonsets/web?fieldManager=deployer&force=true',
            'https://k8s.example.com/api/v1/namespaces/deployer/configmaps/web?fieldManager=deployer&force=true',
        ])

        const getUrls: string[] = []
        const fetchGet = vi.fn((input: string) => {
            getUrls.push(input)
            return Promise.resolve(jsonResponse({ metadata: { name: 'web' } }))
        })
        const getClient = new KubernetesApiClient({
            ...config,
            fetchImpl: fetchGet,
        })
        await run(getClient.getResource('networkpolicies', 'deployer', 'web'))
        await run(
            getClient.getResource('poddisruptionbudgets', 'deployer', 'web')
        )
        await run(getClient.getResource('daemonsets', 'deployer', 'web'))
        await run(getClient.getResource('configmaps', 'deployer', 'web'))
        expect(getUrls).toEqual([
            'https://k8s.example.com/apis/networking.k8s.io/v1/namespaces/deployer/networkpolicies/web',
            'https://k8s.example.com/apis/policy/v1/namespaces/deployer/poddisruptionbudgets/web',
            'https://k8s.example.com/apis/apps/v1/namespaces/deployer/daemonsets/web',
            'https://k8s.example.com/api/v1/namespaces/deployer/configmaps/web',
        ])
    })

    it('reads /version and a pod log as text', async () => {
        const urls: string[] = []
        const fetchImpl = vi.fn((input: string) => {
            urls.push(input)
            if (input.endsWith('/version')) {
                return Promise.resolve(jsonResponse({ gitVersion: 'v1.31.0' }))
            }
            return Promise.resolve(
                new Response('line 1\nline 2\n', { status: 200 })
            )
        })
        const client = new KubernetesApiClient({ ...config, fetchImpl })

        const version = await run(client.getVersion())
        expect(version).toEqual({ gitVersion: 'v1.31.0' })
        expect(urls[0]).toBe('https://k8s.example.com/version')

        const logs = await run(
            client.getPodLogs('deployer', 'web', {
                container: 'app',
                tailLines: 10,
                sinceSeconds: 60,
                previous: true,
            })
        )
        expect(logs).toBe('line 1\nline 2\n')
        expect(urls[1]).toBe(
            'https://k8s.example.com/api/v1/namespaces/deployer/pods/web/log?container=app&tailLines=10&sinceSeconds=60&previous=true'
        )
    })
})

class FakeSocket implements KubernetesWebSocket {
    onopen: ((event: unknown) => void) | null = null
    onmessage: ((event: { readonly data: unknown }) => void) | null = null
    onerror: ((event: unknown) => void) | null = null
    onclose: ((event: unknown) => void) | null = null
    readonly sent: unknown[] = []
    readonly send = vi.fn((data: unknown) => {
        this.sent.push(data)
    })
    readonly close = vi.fn()

    emit(channel: number, payload: string): void {
        const body = new TextEncoder().encode(payload)
        const frame = new Uint8Array(body.length + 1)
        frame[0] = channel
        frame.set(body, 1)
        this.onmessage?.({ data: frame })
    }

    emitStatus(status: Record<string, unknown>): void {
        this.emit(3, JSON.stringify(status))
    }
}

function fakeSockets(): {
    readonly factory: KubernetesWebSocketFactory
    readonly sockets: {
        readonly url: string
        readonly options: KubernetesWebSocketOptions
        readonly socket: FakeSocket
    }[]
} {
    const sockets: {
        url: string
        options: KubernetesWebSocketOptions
        socket: FakeSocket
    }[] = []
    return {
        sockets,
        factory: (url, options) => {
            const socket = new FakeSocket()
            sockets.push({ url, options, socket })
            return socket
        },
    }
}

describe('KubernetesApiClient exec', () => {
    const config = {
        apiUrl: 'https://k8s.example.com',
        token: 'token',
        caCert: null,
        namespace: 'deployer',
        routeBaseUrl: null,
    }

    it('opens the v4 exec channel and collects stdout/stderr until Success', async () => {
        const { factory, sockets } = fakeSockets()
        const client = new KubernetesApiClient({
            ...config,
            webSocketFactory: factory,
        })

        const pending = run(
            client.exec('deployer', 'web', ['sh', '-c', 'echo hi'], {
                container: 'app',
            })
        )
        expect(sockets).toHaveLength(1)
        const opened = sockets[0]!
        expect(opened.url).toBe(
            'wss://k8s.example.com/api/v1/namespaces/deployer/pods/web/exec?command=sh&command=-c&command=echo+hi&stdout=1&stderr=1&tty=0&container=app'
        )
        expect(opened.options.protocols).toEqual(['v4.channel.k8s.io'])
        expect(opened.options.headers.Authorization).toBe('Bearer token')

        opened.socket.emit(1, 'hello ')
        opened.socket.emit(2, 'warn')
        opened.socket.emit(1, 'world')
        opened.socket.emitStatus({ status: 'Success' })

        await expect(pending).resolves.toEqual({
            stdout: 'hello world',
            stderr: 'warn',
        })
        expect(opened.socket.close).toHaveBeenCalled()
    })

    it('rejects on a Failure status and carries its message', async () => {
        const { factory, sockets } = fakeSockets()
        const client = new KubernetesApiClient({
            ...config,
            webSocketFactory: factory,
        })

        const pending = run(client.exec('deployer', 'web', ['false']))
        sockets[0]!.socket.emitStatus({
            status: 'Failure',
            message: 'command terminated with non-zero exit code',
        })

        await expect(pending).rejects.toBeInstanceOf(RuntimeInvalid)
        await expect(pending).rejects.toThrow(/non-zero exit code/)
    })

    it('times out and closes the socket when no status arrives', async () => {
        const { factory, sockets } = fakeSockets()
        const client = new KubernetesApiClient({
            ...config,
            webSocketFactory: factory,
        })

        const pending = run(
            client.exec('deployer', 'web', ['sleep', '60'], {
                timeoutMs: 5,
            })
        )

        await expect(pending).rejects.toThrow(/timed out after 5ms/)
        expect(sockets[0]!.socket.close).toHaveBeenCalled()
    })
})

describe('KubernetesApiClient pods and metrics', () => {
    const config = {
        apiUrl: 'https://k8s.example.com',
        token: 'token',
        caCert: null,
        namespace: 'deployer',
        routeBaseUrl: null,
    }

    it('lists pods and reads metrics.k8s.io pod metrics with selector and bounded response', async () => {
        const urls: string[] = []
        const fetchImpl = vi.fn((input: string) => {
            urls.push(input)
            if (new URL(input).pathname.startsWith('/apis/metrics.k8s.io/')) {
                return Promise.resolve(
                    jsonResponse({
                        items: [
                            {
                                metadata: { name: 'web-1', namespace: 'prod' },
                                timestamp: '2026-12-15T12:00:00Z',
                                containers: [
                                    {
                                        name: 'app',
                                        usage: { cpu: '250m', memory: '64Mi' },
                                    },
                                ],
                            },
                        ],
                    })
                )
            }
            return Promise.resolve(
                jsonResponse({
                    items: [
                        {
                            metadata: {
                                name: 'web-1',
                                labels: { 'deployer.service_id': 'svc' },
                            },
                            spec: { nodeName: 'node-a' },
                        },
                    ],
                })
            )
        })
        const client = new KubernetesApiClient({ ...config, fetchImpl })
        const pods = await run(
            client.listResources('pods', 'prod', 'deployer.service_id')
        )
        expect(pods).toHaveLength(1)
        expect(urls[0]).toBe(
            'https://k8s.example.com/api/v1/namespaces/prod/pods?labelSelector=deployer.service_id'
        )

        const metrics = await run(
            client.listPodMetrics('prod', {
                labelSelector: 'deployer.service_id=svc',
            })
        )
        expect(metrics).toHaveLength(1)
        expect(urls[1]).toBe(
            'https://k8s.example.com/apis/metrics.k8s.io/v1beta1/namespaces/prod/pods?labelSelector=deployer.service_id%3Dsvc'
        )
    })

    it('supports sinceTime/timestamps pod logs and fails typed on bad metrics responses', async () => {
        const urls: string[] = []
        const fetchImpl = vi.fn((input: string) => {
            urls.push(input)
            if (new URL(input).pathname.startsWith('/apis/metrics.k8s.io/')) {
                return Promise.resolve(
                    new Response('not-json', { status: 200 })
                )
            }
            return Promise.resolve(
                new Response('2026-12-15T12:00:00Z hi\n', { status: 200 })
            )
        })
        const client = new KubernetesApiClient({ ...config, fetchImpl })
        const logs = await run(
            client.getPodLogs('prod', 'web-1', {
                container: 'app',
                sinceTime: '2026-12-15T11:59:00Z',
                timestamps: true,
            })
        )
        expect(logs).toContain('hi')
        expect(urls[0]).toBe(
            'https://k8s.example.com/api/v1/namespaces/prod/pods/web-1/log?container=app&sinceTime=2026-12-15T11%3A59%3A00Z&timestamps=true'
        )
        await expect(run(client.listPodMetrics('prod'))).rejects.toBeInstanceOf(
            RuntimeInvalid
        )
        const tooLarge = new KubernetesApiClient({
            ...config,
            fetchImpl: vi.fn(() =>
                Promise.resolve(
                    jsonResponse({
                        items: [{ metadata: { name: 'x'.repeat(100) } }],
                    })
                )
            ),
        })
        await expect(
            run(tooLarge.listPodMetrics('prod', { maxBytes: 16 }))
        ).rejects.toThrow(/exceeded 16 bytes/)
        const forbidden = new KubernetesApiClient({
            ...config,
            fetchImpl: vi.fn(() =>
                Promise.resolve(jsonResponse({ message: 'forbidden' }, 403))
            ),
        })
        await expect(run(forbidden.listPodMetrics('prod'))).rejects.toThrow(
            /HTTP 403.*forbidden/
        )
    })
})
