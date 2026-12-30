import { Effect } from 'effect'
import { afterEach, describe, expect, it, vi } from 'vitest'

import { RuntimeInvalid } from '../../../../core/runtime.errors'
import { RunnerEnvPort } from '../../runners.ports'
import { provideTo, run } from '../../testing'

import { NomadRuntimeRunner } from './nomad-runtime-runner.service'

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

function makeInput(progressDeadlineSeconds = 5): RuntimeExecutionInput {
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
                progressDeadlineSeconds,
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
            runner: 'nomad',
            nomad: { jobName: 'web', nomadNamespace: 'deployer' },
        },
    }
}

function envOf(values: Record<string, string>) {
    return {
        get: (key: string) => values[key],
    } as never
}

function serviceWith(values: Record<string, string>) {
    return provideTo(
        new NomadRuntimeRunner.live(),
        (effect) =>
            effect.pipe(
                Effect.provideService(
                    RunnerEnvPort,
                    envOf({ NODE_AGENT_RUNTIME_ENABLED: 'false', ...values })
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

const runningAllocation = {
    ID: 'alloc-1',
    ClientStatus: 'running',
    NodeID: 'node-1',
    NodeName: 'node-1',
    AllocatedResources: {
        Shared: {
            Ports: [{ Label: 'http', Value: 32000, To: 3000 }],
        },
    },
}

function deployment(status: string, healthy: number) {
    return {
        Status: status,
        StatusDescription:
            status === 'successful' ? 'Deployment completed' : '',
        TaskGroups: {
            app: {
                DesiredTotal: 1,
                HealthyAllocations: healthy > 0 ? ['alloc-1'] : [],
            },
        },
    }
}

const configuredEnv = {
    NOMAD_ADDR: 'http://nomad:4646',
    NOMAD_TOKEN: 'token',
}

afterEach(() => {
    vi.unstubAllGlobals()
})

describe('NomadRuntimeRunner', () => {
    it('fails clearly when Nomad is not configured', async () => {
        await expect(
            run(serviceWith({}).executeRuntime(makeInput()))
        ).rejects.toThrow(/No Nomad configuration/)
    })

    it('submits the job, watches the deployment to healthy and returns the service address', async () => {
        let deploymentPolls = 0
        const fetchImpl = vi.fn(async (input: string, init?: RequestInit) => {
            await Promise.resolve()
            const url = input
            if (init?.method === 'POST') {
                return json({ EvalID: 'eval-1' })
            }
            if (url.includes('/deployment')) {
                deploymentPolls += 1
                return deploymentPolls === 1
                    ? json(deployment('running', 0))
                    : json(deployment('successful', 1))
            }
            if (url.includes('/allocations')) {
                return json([runningAllocation])
            }
            if (url.includes('/v1/node/')) {
                return json({ Address: '10.0.0.10' })
            }
            return json({})
        })
        vi.stubGlobal('fetch', fetchImpl)

        const result = await run(
            serviceWith(configuredEnv).executeRuntime(makeInput())
        )

        expect(result.routeTarget).toEqual({
            kind: 'url',
            url: 'http://10.0.0.10:32000',
        })
        expect(result.containerName).toBe('web')
        expect(result.healthGate.mode).toBe('nomad_allocation')
        expect(result.healthGate.healthCheckPath).toBe('/health')
        expect(deploymentPolls).toBe(2)

        const submitted = fetchImpl.mock.calls.find(
            ([, init]) => init?.method === 'POST'
        )
        expect(submitted).toBeDefined()
        const submittedInit = submitted![1]
        expect(typeof submittedInit?.body).toBe('string')
        const body = JSON.parse(submittedInit?.body as string) as {
            Job: Record<string, unknown>
        }
        expect(body.Job).toMatchObject({
            ID: 'web',
            Namespace: 'deployer',
            Datacenters: ['dc1'],
        })
        expect(
            (body.Job.TaskGroups as Record<string, unknown>[])[0]
        ).toMatchObject({ Count: 1 })
    })

    it('uses NOMAD_ROUTE_BASE_URL without asking for a node address', async () => {
        const fetchImpl = vi.fn(async (input: string, init?: RequestInit) => {
            await Promise.resolve()
            if (init?.method === 'POST') return json({ EvalID: 'eval-1' })
            if (input.includes('/deployment')) {
                return json(deployment('successful', 1))
            }
            return json([runningAllocation])
        })
        vi.stubGlobal('fetch', fetchImpl)

        const result = await run(
            serviceWith({
                ...configuredEnv,
                NOMAD_ROUTE_BASE_URL: 'https://nomad-apps.example.com/',
            }).executeRuntime(makeInput())
        )

        expect(result.routeTarget).toEqual({
            kind: 'url',
            url: 'https://nomad-apps.example.com',
        })
        expect(
            fetchImpl.mock.calls.some(([url]) => url.includes('/v1/node/'))
        ).toBe(false)
    })

    it('fails when the deployment reports a failure', async () => {
        const fetchImpl = vi.fn(async (input: string, init?: RequestInit) => {
            await Promise.resolve()
            if (init?.method === 'POST') return json({ EvalID: 'eval-1' })
            if (input.includes('/deployment')) {
                return json({
                    ...deployment('failed', 0),
                    StatusDescription: 'Task exited with code 1',
                })
            }
            return json([])
        })
        vi.stubGlobal('fetch', fetchImpl)

        await expect(
            run(serviceWith(configuredEnv).executeRuntime(makeInput()))
        ).rejects.toBeInstanceOf(RuntimeInvalid)
    })

    it('fails when no allocation ever becomes healthy', async () => {
        const fetchImpl = vi.fn(async (input: string, init?: RequestInit) => {
            await Promise.resolve()
            if (init?.method === 'POST') return json({ EvalID: 'eval-1' })
            if (input.includes('/deployment')) return json({}, 404)
            return json([])
        })
        vi.stubGlobal('fetch', fetchImpl)

        await expect(
            run(
                serviceWith({
                    ...configuredEnv,
                    // Keep the wait short: the runner has a real wall-clock deadline.
                }).executeRuntime(makeInput(1))
            )
        ).rejects.toThrow(/did not become healthy/)
    }, 10_000)
})
