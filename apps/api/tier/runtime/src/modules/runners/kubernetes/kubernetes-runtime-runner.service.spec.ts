import { Effect } from 'effect'
import { afterEach, describe, expect, it, vi } from 'vitest'

import { RuntimeInvalid } from '../../../core/runtime.errors'
import { RunnerEnvPort } from '../runners.ports'
import { provideTo, run } from '../testing'

import { KubernetesRuntimeRunner } from './kubernetes-runtime-runner.service'

import type {
    RuntimeExecutionInput,
    ServiceHealthCheckConfig,
} from '../runtime-runner.interface'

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
        runtimeRunnerOptions: {
            runner: 'kubernetes',
            kubernetes: { deploymentName: 'web', namespace: 'deployer' },
        },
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
                Effect.provideService(RunnerEnvPort, envOf(values))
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
                const isServices = url.includes('/services?')
                return json({
                    items: isServices
                        ? [
                              { metadata: { name: 'web' } },
                              { metadata: { name: 'web-old' } },
                          ]
                        : [
                              { metadata: { name: 'web' } },
                              { metadata: { name: 'web-old' } },
                          ],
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

    it('uses the in-cluster Service URL when no route base is configured', async () => {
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
})
