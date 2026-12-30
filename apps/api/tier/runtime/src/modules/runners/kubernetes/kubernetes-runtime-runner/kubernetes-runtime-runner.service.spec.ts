import { Effect } from 'effect'
import { afterEach, describe, expect, it, vi } from 'vitest'

import { RuntimeInvalid } from '../../../../core/runtime.errors'
import { RunnerEnvPort } from '../../runners.ports'
import { provideTo, run } from '../../testing'
import { KubernetesClusterRegistry } from '../registry/kubernetes-cluster-registry.service'

import { KubernetesRuntimeRunner } from './kubernetes-runtime-runner.service'

import type {
    RuntimeExecutionInput,
    ServiceHealthCheckConfig,
} from '../../runtime-runner.interface'

const healthCheck: ServiceHealthCheckConfig = {
    path: '/health',
    port: 3000,
    intervalSeconds: 30,
    timeoutSeconds: 10,
    retries: 3,
    method: 'GET',
    scheme: 'http',
    host: '127.0.0.1',
    startPeriodSeconds: 0,
    expectedStatus: null,
    expectedText: null,
    command: null,
}

function kubernetesOptions(
    options: Record<string, unknown>
): RuntimeExecutionInput['runtimeRunnerOptions'] {
    return {
        runner: 'kubernetes',
        kubernetes: options,
    } as unknown as RuntimeExecutionInput['runtimeRunnerOptions']
}

function makeInput(
    overrides: Partial<RuntimeExecutionInput> = {}
): RuntimeExecutionInput {
    return {
        deployment: {
            deploymentId: 'deployment-1',
            serviceId: 'service-1234567890',
            projectId: null,
            environment: 'production',
            deploymentContainerName: null,
            deploymentContainerImage: 'ghcr.io/acme/web:1',
            healthCheckUrl: null,
            replicas: 1,
            deploymentStrategy: {
                mode: 'rolling',
                progressDeadlineSeconds: 5,
            },
        },
        artifact: {
            containerImage: 'ghcr.io/acme/web:1',
            containerName: null,
            artifactDigest: null,
            artifactSizeBytes: null,
            buildLogsUrl: null,
        },
        healthGateConfig: { maxRetries: 1, retryIntervalMs: 1 },
        healthCheck,
        runtimeRunnerOptions: kubernetesOptions({
            deploymentName: 'web',
            namespace: 'deployer',
        }),
        ...overrides,
    }
}

function envOf(values: Record<string, string>) {
    return {
        get: (key: string) => values[key],
    } as never
}

function serviceWith(values: Record<string, string>) {
    return provideTo(
        new KubernetesRuntimeRunner.live(),
        (effect) =>
            effect.pipe(
                Effect.provideService(
                    RunnerEnvPort,
                    envOf({ NODE_AGENT_RUNTIME_ENABLED: 'false', ...values })
                )
            ) as Effect.Effect<unknown>
    )
}

function serviceWithRegistry(
    registry: unknown,
    values: Record<string, string> = {}
) {
    return provideTo(
        new KubernetesRuntimeRunner.live(),
        (effect) =>
            effect.pipe(
                Effect.provideService(
                    RunnerEnvPort,
                    envOf({ NODE_AGENT_RUNTIME_ENABLED: 'false', ...values })
                ),
                Effect.provideService(
                    KubernetesClusterRegistry,
                    registry as never
                )
            ) as Effect.Effect<unknown>
    )
}

function json(body: unknown, status = 200): Response {
    return new Response(JSON.stringify(body), {
        status,
        headers: { 'content-type': 'application/json' },
    })
}

function healthyDeployment() {
    return {
        metadata: { name: 'web', uid: 'uid-1', generation: 2 },
        spec: { replicas: 1 },
        status: {
            observedGeneration: 2,
            updatedReplicas: 1,
            availableReplicas: 1,
            conditions: [],
        },
    }
}

type AppliedCall = {
    readonly method: string
    readonly url: string
    readonly body: Record<string, unknown> | null
}

/**
 * A fake cluster that accepts every apply, reports an empty old release for
 * every kind, and answers the rollout read with a healthy Deployment.
 */
function healthyCluster(calls: AppliedCall[] = []) {
    return vi.fn(async (input: string, init?: RequestInit) => {
        await Promise.resolve()
        const method = init?.method ?? 'GET'
        const body =
            typeof init?.body === 'string'
                ? (JSON.parse(init.body) as Record<string, unknown>)
                : null
        calls.push({ method, url: input, body })
        if (method === 'PATCH') {
            return json({
                metadata: { name: 'web', uid: 'uid-1' },
            })
        }
        if (method === 'DELETE') return json({})
        if (input.includes('labelSelector=')) return json({ items: [] })
        return json(healthyDeployment())
    })
}

function bodyOf(
    calls: readonly AppliedCall[],
    pathFragment: string
): Record<string, unknown> {
    const call = calls.find(
        (entry) => entry.method === 'PATCH' && entry.url.includes(pathFragment)
    )
    if (call?.body === null || call?.body === undefined) {
        throw new Error(`no PATCH body for ${pathFragment}`)
    }
    return call.body
}

function containerOf(
    deployment: Record<string, unknown>
): Record<string, unknown> {
    const spec = deployment.spec as Record<string, unknown>
    const template = spec.template as Record<string, unknown>
    const podSpec = template.spec as Record<string, unknown>
    return (podSpec.containers as Record<string, unknown>[])[0]!
}

const configuredEnv = {
    KUBERNETES_API_URL: 'https://k8s.example.com',
    KUBERNETES_TOKEN: 'token',
    KUBERNETES_ROUTE_BASE_URL: 'https://apps.example.com',
}

afterEach(() => {
    vi.unstubAllGlobals()
})

describe('KubernetesRuntimeRunner', () => {
    it('fails clearly when the cluster is not configured', async () => {
        const service = serviceWith({})
        await expect(run(service.executeRuntime(makeInput()))).rejects.toThrow(
            /No Kubernetes cluster configuration/
        )
    })

    it('applies both manifests, waits for available replicas, then deletes the previous release', async () => {
        let rolloutPolls = 0
        const calls: { method: string; url: string }[] = []
        const fetchImpl = vi.fn(async (input: string, init?: RequestInit) => {
            await Promise.resolve()
            const url = input
            const method = init?.method ?? 'GET'
            calls.push({ method, url })
            if (method === 'PATCH') {
                return url.includes('/services/')
                    ? json({ metadata: { name: 'web' } })
                    : json(healthyDeployment())
            }
            if (url.includes('labelSelector=')) {
                const isDeployment = url.includes('/deployments?')
                const isService = url.includes('/services?')
                return json({
                    items:
                        isDeployment || isService
                            ? [
                                  { metadata: { name: 'web' } },
                                  { metadata: { name: 'web-old' } },
                              ]
                            : [],
                })
            }
            if (method === 'DELETE') return json({})
            rolloutPolls += 1
            return rolloutPolls === 1
                ? json({
                      metadata: { name: 'web', generation: 2 },
                      spec: { replicas: 1 },
                      status: {
                          observedGeneration: 1,
                          updatedReplicas: 0,
                          availableReplicas: 0,
                          conditions: [],
                      },
                  })
                : json(healthyDeployment())
        })
        vi.stubGlobal('fetch', fetchImpl)

        const result = await run(
            serviceWith(configuredEnv).executeRuntime(makeInput())
        )

        expect(result.routeTarget).toEqual({
            kind: 'url',
            url: 'https://apps.example.com',
        })
        expect(result.healthGate.mode).toBe('kubernetes_rollout')
        expect(result.healthGate.healthCheckPath).toBe('/health')
        expect(result.containerName).toBe('web')
        expect(rolloutPolls).toBe(2)

        const appliedPaths = calls
            .filter((call) => call.method === 'PATCH')
            .map((call) => call.url)
        expect(appliedPaths).toHaveLength(2)
        expect(appliedPaths[0]).toContain('/deployments/web?')
        expect(appliedPaths[1]).toContain('/services/web?')

        const deletes = calls.filter((call) => call.method === 'DELETE')
        expect(deletes.map((call) => call.url)).toEqual([
            expect.stringContaining('/deployments/web-old?'),
            expect.stringContaining('/services/web-old?'),
        ])
        // Cleanup is AFTER the healthy poll: no delete may precede the last GET.
        const firstDelete = calls.findIndex((call) => call.method === 'DELETE')
        const lastRolloutPoll = calls.findIndex(
            (call) =>
                call.method === 'GET' &&
                call.url.includes('/deployments/web') &&
                !call.url.includes('labelSelector=')
        )
        expect(firstDelete).toBeGreaterThan(lastRolloutPoll)
    })

    it('uses the in-cluster Service URL and says it is cluster-local when no route is configured', async () => {
        const fetchImpl = vi.fn(async (input: string, init?: RequestInit) => {
            await Promise.resolve()
            const url = input
            if (init?.method === 'PATCH') {
                return url.includes('/services/')
                    ? json({})
                    : json(healthyDeployment())
            }
            if (url.includes('labelSelector=')) return json({ items: [] })
            return json(healthyDeployment())
        })
        vi.stubGlobal('fetch', fetchImpl)

        const result = await run(
            serviceWith({
                KUBERNETES_API_URL: 'https://k8s.example.com',
                KUBERNETES_TOKEN: 'token',
                KUBERNETES_NAMESPACE: 'deployer',
            }).executeRuntime(makeInput())
        )

        expect(result.routeTarget).toEqual({
            kind: 'url',
            url: 'http://web.deployer.svc.cluster.local:3000',
        })
        expect(result.routeVerification.syncResult.message).toContain(
            'not reachable from the platform ingress'
        )
    })

    it('fails on a rollout that exceeds its progress deadline, before deleting anything', async () => {
        const calls: { method: string; url: string }[] = []
        const fetchImpl = vi.fn(async (input: string, init?: RequestInit) => {
            await Promise.resolve()
            const url = input
            calls.push({ method: init?.method ?? 'GET', url })
            if (init?.method === 'PATCH') {
                return url.includes('/services/')
                    ? json({})
                    : json(healthyDeployment())
            }
            return json({
                metadata: { name: 'web', generation: 2 },
                spec: { replicas: 1 },
                status: {
                    observedGeneration: 2,
                    updatedReplicas: 1,
                    availableReplicas: 0,
                    conditions: [
                        {
                            type: 'Progressing',
                            reason: 'ProgressDeadlineExceeded',
                            message: 'ReplicaSet has timed out progressing.',
                        },
                    ],
                },
            })
        })
        vi.stubGlobal('fetch', fetchImpl)

        await expect(
            run(serviceWith(configuredEnv).executeRuntime(makeInput()))
        ).rejects.toBeInstanceOf(RuntimeInvalid)
        expect(calls.some((call) => call.method === 'DELETE')).toBe(false)
    })

    it('uses the registry row when the runner option carries a clusterId', async () => {
        const calls: AppliedCall[] = []
        vi.stubGlobal('fetch', healthyCluster(calls))
        const registry = {
            resolve: () =>
                Effect.succeed({
                    apiUrl: 'https://registry.example.com',
                    token: 'registry-token',
                    caCert: null,
                    namespace: 'workloads',
                    routeBaseUrl: null,
                }),
        }

        const result = await run(
            serviceWithRegistry(registry).executeRuntime(
                makeInput({
                    runtimeRunnerOptions: kubernetesOptions({
                        deploymentName: 'web',
                        clusterId: 'cluster-1',
                    }),
                })
            )
        )

        expect(
            calls.every((call) => {
                const url = new URL(call.url)
                return (
                    url.protocol === 'https:' &&
                    url.hostname === 'registry.example.com'
                )
            })
        ).toBe(true)
        expect(result.routeTarget).toEqual({
            kind: 'url',
            url: 'http://web.workloads.svc.cluster.local:3000',
        })
    })

    it('maps a non-s3 storage binding to a PVC with the configured class and size', async () => {
        const calls: AppliedCall[] = []
        vi.stubGlobal('fetch', healthyCluster(calls))
        const service = serviceWith({
            ...configuredEnv,
            KUBERNETES_STORAGE_CLASS: 'fast',
        })

        await run(
            service.executeRuntime(
                makeInput({
                    storageBinding: {
                        storageType: 'volume',
                        autoRedeployOnUpdate: false,
                        updateStrategy: 'auto_redeploy',
                        mountPath: '/var/lib/data',
                        metadata: { sizeBytes: 5 * 1024 ** 3 },
                    },
                })
            )
        )

        const pvcPath =
            '/api/v1/namespaces/deployer/persistentvolumeclaims/deployer-service-1234-production'
        expect(bodyOf(calls, pvcPath)).toMatchObject({
            apiVersion: 'v1',
            kind: 'PersistentVolumeClaim',
            spec: {
                accessModes: ['ReadWriteOnce'],
                resources: { requests: { storage: '5Gi' } },
                storageClassName: 'fast',
            },
        })
        const deployment = bodyOf(calls, '/deployments/web')
        expect(containerOf(deployment).volumeMounts).toEqual([
            {
                name: 'deployer-service-1234-production',
                mountPath: '/var/lib/data',
            },
        ])
        // Cleanup never deletes a PVC.
        expect(
            calls.some(
                (call) =>
                    call.method === 'DELETE' &&
                    call.url.includes('/persistentvolumeclaims/')
            )
        ).toBe(false)
    })

    it('delivers an s3 binding as env/labels and creates no PVC or mount', async () => {
        const calls: AppliedCall[] = []
        vi.stubGlobal('fetch', healthyCluster(calls))
        const service = serviceWith(configuredEnv)

        await run(
            service.executeRuntime(
                makeInput({
                    storageBinding: {
                        storageType: 's3',
                        autoRedeployOnUpdate: false,
                        updateStrategy: 'auto_redeploy',
                        mountPath: '/var/lib/data',
                        metadata: {
                            delivery: 'object-store',
                            bucketId: 'bucket-1',
                            bucketName: 'acme-media',
                            endpoint: 'https://s3.example.com',
                            region: 'us-east-1',
                            forcePathStyle: true,
                            credentialAccessKeyId: 'AKIAEXAMPLE',
                        },
                    },
                })
            )
        )

        expect(
            calls.some(
                (call) =>
                    call.method === 'PATCH' &&
                    call.url.includes('/persistentvolumeclaims/')
            )
        ).toBe(false)
        const deployment = bodyOf(calls, '/deployments/web')
        const container = containerOf(deployment)
        expect(container.volumeMounts).toBeUndefined()
        expect(
            (container.env as Record<string, unknown>[]).map(
                (entry) => entry.name
            )
        ).toContain('DEPLOYER_STORAGE_BUCKET')
        expect(container.env).toContainEqual({
            name: 'DEPLOYER_STORAGE_BUCKET',
            value: 'acme-media',
        })
    })

    it('applies an Ingress and publishes its host URL', async () => {
        const calls: AppliedCall[] = []
        vi.stubGlobal('fetch', healthyCluster(calls))
        const service = serviceWith(configuredEnv)

        const result = await run(
            service.executeRuntime(
                makeInput({
                    runtimeRunnerOptions: kubernetesOptions({
                        deploymentName: 'web',
                        namespace: 'deployer',
                        ingress: {
                            host: 'web.example.com',
                            className: 'nginx',
                            tlsSecretName: 'web-tls',
                            scheme: 'https',
                        },
                    }),
                })
            )
        )

        const ingress = bodyOf(
            calls,
            '/apis/networking.k8s.io/v1/namespaces/deployer/ingresses/web'
        )
        expect(ingress).toMatchObject({
            apiVersion: 'networking.k8s.io/v1',
            kind: 'Ingress',
            spec: {
                ingressClassName: 'nginx',
                rules: [{ host: 'web.example.com' }],
            },
        })
        expect(result.routeTarget).toEqual({
            kind: 'url',
            url: 'https://web.example.com',
        })
        expect(result.routeVerification.syncResult.message).toContain(
            'published through the configured Ingress'
        )
    })

    it('applies an HPA and starts the Deployment at the minimum replica count', async () => {
        const calls: AppliedCall[] = []
        vi.stubGlobal('fetch', healthyCluster(calls))
        const service = serviceWith(configuredEnv)

        await run(
            service.executeRuntime(
                makeInput({
                    runtimeRunnerOptions: kubernetesOptions({
                        deploymentName: 'web',
                        namespace: 'deployer',
                        autoscaling: {
                            minReplicas: 2,
                            maxReplicas: 5,
                            targetCpuUtilization: 80,
                        },
                    }),
                })
            )
        )

        const hpa = bodyOf(
            calls,
            '/apis/autoscaling/v2/namespaces/deployer/horizontalpodautoscalers/web'
        )
        expect(hpa).toMatchObject({
            apiVersion: 'autoscaling/v2',
            kind: 'HorizontalPodAutoscaler',
            spec: {
                minReplicas: 2,
                maxReplicas: 5,
            },
        })
        const spec = hpa.spec as Record<string, unknown>
        expect((spec.metrics as Record<string, unknown>[])[0]).toMatchObject({
            resource: {
                target: { type: 'Utilization', averageUtilization: 80 },
            },
        })
        const deployment = bodyOf(calls, '/deployments/web')
        expect((deployment.spec as Record<string, unknown>).replicas).toBe(2)
        // Cleanup lists HPAs too.
        expect(
            calls.some(
                (call) =>
                    call.method === 'GET' &&
                    call.url.includes('/horizontalpodautoscalers?')
            )
        ).toBe(true)
    })

    it('injects secret refs with envFrom', async () => {
        const calls: AppliedCall[] = []
        vi.stubGlobal('fetch', healthyCluster(calls))
        const service = serviceWith(configuredEnv)

        await run(
            service.executeRuntime(
                makeInput({
                    runtimeRunnerOptions: kubernetesOptions({
                        deploymentName: 'web',
                        namespace: 'deployer',
                        secretRefs: ['app-env', 'db-env'],
                    }),
                })
            )
        )

        expect(containerOf(bodyOf(calls, '/deployments/web')).envFrom).toEqual([
            { secretRef: { name: 'app-env' } },
            { secretRef: { name: 'db-env' } },
        ])
    })

    it('refuses a bind mount by name before applying anything', async () => {
        const calls: AppliedCall[] = []
        vi.stubGlobal('fetch', healthyCluster(calls))
        const service = serviceWith(configuredEnv)

        await expect(
            run(
                service.executeRuntime(
                    makeInput({
                        deployment: {
                            deploymentId: 'deployment-1',
                            serviceId: 'service-1234567890',
                            projectId: null,
                            environment: 'production',
                            deploymentContainerName: null,
                            deploymentContainerImage: 'ghcr.io/acme/web:1',
                            healthCheckUrl: null,
                            replicas: 1,
                            mounts: [
                                {
                                    type: 'bind',
                                    source: '/srv/acme',
                                    target: '/data',
                                },
                            ],
                        },
                    })
                )
            )
        ).rejects.toThrow(/cannot bind the host path '\/srv\/acme' at '\/data'/)
        expect(calls).toEqual([])
    })
})
