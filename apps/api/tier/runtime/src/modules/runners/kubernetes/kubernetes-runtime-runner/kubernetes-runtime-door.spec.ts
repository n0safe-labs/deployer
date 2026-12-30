import { Effect } from 'effect'
import { afterEach, describe, expect, it, vi } from 'vitest'

import { WorkloadPreconditionFailed } from '../../base/workload-hardening'
import { RunnerEnvPort } from '../../runners.ports'
import { provideTo, run } from '../../testing'

import { KubernetesRuntimeRunner } from './kubernetes-runtime-runner.service'

import type { RuntimeExecutionInput } from '../../runtime-runner.interface'

function makeInput(): RuntimeExecutionInput {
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
        healthCheck: {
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
        },
        runtimeRunnerOptions: {
            runner: 'kubernetes',
            kubernetes: {
                deploymentName: 'web',
                namespace: 'deployer',
            },
        },
    } as unknown as RuntimeExecutionInput
}

function serviceWith(values: Record<string, string>) {
    const env = { NODE_AGENT_RUNTIME_ENABLED: 'false', ...values }
    return provideTo(
        new KubernetesRuntimeRunner.live(),
        (effect) =>
            effect.pipe(
                Effect.provideService(RunnerEnvPort, {
                    get: (key: string) => env[key],
                } as never)
            ) as Effect.Effect<unknown>
    )
}

function json(body: unknown, status = 200): Response {
    return new Response(JSON.stringify(body), {
        status,
        headers: { 'content-type': 'application/json' },
    })
}

const configuredEnv = {
    KUBERNETES_API_URL: 'https://k8s.example.com',
    KUBERNETES_TOKEN: 'token',
    KUBERNETES_ROUTE_BASE_URL: 'https://apps.example.com',
}

type Call = {
    method: string
    url: string
    body: Record<string, unknown> | null
}

function fakeCluster(calls: Call[]) {
    return vi.fn(async (input: string, init?: RequestInit) => {
        await Promise.resolve()
        const method = init?.method ?? 'GET'
        const body =
            typeof init?.body === 'string'
                ? (JSON.parse(init.body) as Record<string, unknown>)
                : null
        calls.push({ method, url: input, body })
        if (method === 'PATCH') {
            return json(
                input.includes('/deployments/')
                    ? {
                          metadata: {
                              name: 'web',
                              uid: 'uid-1',
                              generation: 1,
                          },
                          spec: { replicas: 1 },
                          status: {
                              observedGeneration: 1,
                              updatedReplicas: 1,
                              availableReplicas: 1,
                          },
                      }
                    : { metadata: { name: 'web', uid: 'uid-1' } }
            )
        }
        if (method === 'DELETE') return json({})
        if (input.includes('labelSelector=')) return json({ items: [] })
        return json({
            metadata: { name: 'web', uid: 'uid-1', generation: 1 },
            spec: { replicas: 1 },
            status: {
                observedGeneration: 1,
                updatedReplicas: 1,
                availableReplicas: 1,
            },
        })
    })
}

afterEach(() => {
    vi.unstubAllGlobals()
})

describe('Kubernetes runtime socket door', () => {
    it('refuses with typed FAILED_PRECONDITION when the kubernetes runtime socket door is not configured', async () => {
        const calls: Call[] = []
        vi.stubGlobal('fetch', fakeCluster(calls))
        const input = makeInput()
        ;(
            input.deployment as unknown as {
                mounts: unknown[]
            }
        ).mounts = [
            {
                type: 'bind',
                source: '/var/lib/deployer/runtime-tokens/deployment-1/service-1234567890',
                target: '/run/deployer-runtime-token',
                readOnly: true,
            },
        ]
        input.executorOptions = {
            environmentVariables: {
                DEPLOYER_RUNTIME_TOKEN_FILE:
                    '/run/deployer-runtime-token/token',
            },
        }
        const service = serviceWith({
            ...configuredEnv,
            NODE_AGENT_RUNTIME_ENABLED: 'true',
            NODE_AGENT_RUNTIME_SOCKET: '/run/deployer-runtime/runtime.sock',
            DEPLOYER_RUNTIME_TOKEN_DIR: '/var/lib/deployer/runtime-tokens',
        })
        let error: unknown
        try {
            await run(service.executeRuntime(input))
        } catch (caught) {
            error = caught
        }
        expect(error).toBeInstanceOf(WorkloadPreconditionFailed)
        expect((error as WorkloadPreconditionFailed).code).toBe(
            'FAILED_PRECONDITION'
        )
        expect((error as Error).message).toMatch(
            /kubernetes runtime socket door/
        )
        expect((error as Error).message).toMatch(
            /KUBERNETES_RUNTIME_DOOR_HOST_PATH/
        )
        expect(calls).toHaveLength(0)
    })

    it('mounts the trusted token hostPath read-only and forwards token-file env', async () => {
        const calls: Call[] = []
        vi.stubGlobal('fetch', fakeCluster(calls))
        const tokenSource =
            '/var/lib/deployer/runtime-tokens/deployment-1/service-1234567890'
        const input = makeInput()
        ;(
            input.deployment as unknown as {
                mounts: unknown[]
            }
        ).mounts = [
            {
                type: 'bind',
                source: tokenSource,
                target: '/run/deployer-runtime-token',
                readOnly: true,
            },
        ]
        input.executorOptions = {
            environmentVariables: {
                DEPLOYER_RUNTIME_TOKEN_FILE:
                    '/run/deployer-runtime-token/token',
                DEPLOYER_RUNTIME_TOKEN_FILE_PREVIOUS:
                    '/run/deployer-runtime-token/token.previous',
                DEPLOYER_RUNTIME_SOCKET: '/run/deployer-runtime/runtime.sock',
            },
        }
        const service = serviceWith({
            ...configuredEnv,
            NODE_AGENT_RUNTIME_ENABLED: 'true',
            NODE_AGENT_RUNTIME_SOCKET: '/run/deployer-runtime/runtime.sock',
            NODE_AGENT_SOCKET_UID: '1001',
            NODE_AGENT_SOCKET_GID: '1001',
            DEPLOYER_RUNTIME_TOKEN_DIR: '/var/lib/deployer/runtime-tokens',
            KUBERNETES_RUNTIME_DOOR_HOST_PATH:
                '/var/lib/deployer/node-agent/runtime',
        })
        await run(service.executeRuntime(input))
        const deploymentPatch = calls.find(
            (call) =>
                call.method === 'PATCH' && call.url.includes('/deployments/web')
        )
        const spec = deploymentPatch?.body?.spec as Record<string, unknown>
        const template = spec.template as Record<string, unknown>
        const podSpec = template.spec as Record<string, unknown>
        const container = (podSpec.containers as Record<string, unknown>[])[0]!
        expect(podSpec.volumes).toContainEqual({
            name: 'deployer-runtime-token',
            hostPath: {
                path: tokenSource,
                type: 'Directory',
            },
        })
        expect(container.volumeMounts).toContainEqual({
            name: 'deployer-runtime-token',
            mountPath: '/run/deployer-runtime-token',
            readOnly: true,
        })
        expect(container.env).toEqual(
            expect.arrayContaining([
                {
                    name: 'DEPLOYER_RUNTIME_TOKEN_FILE',
                    value: '/run/deployer-runtime-token/token',
                },
                {
                    name: 'DEPLOYER_RUNTIME_TOKEN_FILE_PREVIOUS',
                    value: '/run/deployer-runtime-token/token.previous',
                },
            ])
        )
    })

    it('mounts the configured hostPath runtime door and applies hardening manifests', async () => {
        const calls: Call[] = []
        vi.stubGlobal('fetch', fakeCluster(calls))
        const service = serviceWith({
            ...configuredEnv,
            NODE_AGENT_RUNTIME_ENABLED: 'true',
            NODE_AGENT_RUNTIME_SOCKET: '/run/deployer-runtime/runtime.sock',
            NODE_AGENT_SOCKET_UID: '1000',
            NODE_AGENT_SOCKET_GID: '2000',
            KUBERNETES_RUNTIME_DOOR_HOST_PATH:
                '/var/lib/deployer/node-agent/runtime',
        })
        await run(service.executeRuntime(makeInput()))
        const deploymentPatch = calls.find(
            (call) =>
                call.method === 'PATCH' && call.url.includes('/deployments/web')
        )
        expect(deploymentPatch?.body).toBeDefined()
        const spec = deploymentPatch?.body?.spec as Record<string, unknown>
        const template = spec.template as Record<string, unknown>
        const podSpec = template.spec as Record<string, unknown>
        const container = (podSpec.containers as Record<string, unknown>[])[0]!
        expect(podSpec.securityContext).toMatchObject({
            runAsNonRoot: true,
            runAsUser: 1000,
            runAsGroup: 2000,
            fsGroup: 2000,
            seccompProfile: { type: 'RuntimeDefault' },
        })
        expect(container.securityContext).toMatchObject({
            runAsNonRoot: true,
            allowPrivilegeEscalation: false,
            readOnlyRootFilesystem: true,
            capabilities: { drop: ['ALL'] },
            seccompProfile: { type: 'RuntimeDefault' },
        })
        expect(podSpec.volumes).toContainEqual({
            name: 'deployer-runtime',
            hostPath: {
                path: '/var/lib/deployer/node-agent/runtime',
                type: 'Directory',
            },
        })
        expect(container.volumeMounts).toContainEqual({
            name: 'deployer-runtime',
            mountPath: '/run/deployer-runtime',
        })
        const res = container.resources as
            { limits?: Record<string, string> } | undefined
        expect(res?.limits?.['ephemeral-storage']).toBe('10Gi')
    })

    it('keeps hardening in the deployment even when the runtime door is disabled', async () => {
        const calls: Call[] = []
        vi.stubGlobal('fetch', fakeCluster(calls))
        await run(serviceWith(configuredEnv).executeRuntime(makeInput()))
        const deploymentPatch = calls.find(
            (call) =>
                call.method === 'PATCH' && call.url.includes('/deployments/web')
        )
        const spec = deploymentPatch?.body?.spec as Record<string, unknown>
        const template = spec.template as Record<string, unknown>
        const podSpec = template.spec as Record<string, unknown>
        const container = (podSpec.containers as Record<string, unknown>[])[0]!
        expect(container.securityContext).toMatchObject({
            runAsNonRoot: true,
            readOnlyRootFilesystem: true,
            capabilities: { drop: ['ALL'] },
        })
        expect(
            (podSpec.volumes as Record<string, unknown>[] | undefined)?.some(
                (volume) => volume.name === 'deployer-runtime'
            ) ?? false
        ).toBe(false)
    })

    it('generates DaemonSet + ConfigMap runtime door primitives', async () => {
        const { buildKubernetesRuntimeDoorManifests } =
            await import('../runtime-door/kubernetes-runtime-door')
        const manifests = buildKubernetesRuntimeDoorManifests({
            namespace: 'workloads',
            hostPath: '/var/lib/deployer/node-agent/runtime',
            uid: 1000,
            gid: 2000,
        })
        expect(manifests.daemonSet).toMatchObject({
            kind: 'DaemonSet',
            metadata: { name: 'deployer-runtime-door' },
        })
        expect(manifests.configMap).toMatchObject({
            kind: 'ConfigMap',
            data: expect.objectContaining({
                hostPath: '/var/lib/deployer/node-agent/runtime',
                tokenPath: '/run/deployer-runtime-token/token',
                uid: '1000',
                gid: '2000',
            }),
        })
        const spec = manifests.daemonSet.spec as Record<string, unknown>
        const template = spec.template as Record<string, unknown>
        const podSpec = template.spec as Record<string, unknown>
        expect(podSpec.volumes).toContainEqual({
            name: 'deployer-runtime',
            hostPath: {
                path: '/var/lib/deployer/node-agent/runtime',
                type: 'DirectoryOrCreate',
            },
        })
    })
})
