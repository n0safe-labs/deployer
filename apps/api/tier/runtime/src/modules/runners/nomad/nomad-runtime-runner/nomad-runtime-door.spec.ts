import { Effect } from 'effect'
import { afterEach, describe, expect, it, vi } from 'vitest'

import { WorkloadPreconditionFailed } from '../../base/workload-hardening'
import { RunnerEnvPort } from '../../runners.ports'
import { provideTo, run } from '../../testing'

import { NomadRuntimeRunner } from './nomad-runtime-runner.service'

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
            runner: 'nomad',
            nomad: { jobName: 'web', nomadNamespace: 'deployer' },
        },
    } as unknown as RuntimeExecutionInput
}

function serviceWith(values: Record<string, string>) {
    const env = { NODE_AGENT_RUNTIME_ENABLED: 'false', ...values }
    return provideTo(
        new NomadRuntimeRunner.live(),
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
    NOMAD_ADDR: 'http://nomad:4646',
    NOMAD_TOKEN: 'token',
    NOMAD_ROUTE_BASE_URL: 'https://nomad-apps.example.com',
}

function fakeNomad(calls: { url: string; body: unknown }[]) {
    return vi.fn(async (input: string, init?: RequestInit) => {
        await Promise.resolve()
        if (init?.method === 'POST') {
            calls.push({
                url: input,
                body:
                    typeof init.body === 'string'
                        ? JSON.parse(init.body)
                        : null,
            })
            return json({ EvalID: 'eval-1' })
        }
        if (input.includes('/deployment')) {
            return json({
                Status: 'successful',
                TaskGroups: {
                    app: {
                        DesiredTotal: 1,
                        HealthyAllocations: ['alloc-1'],
                    },
                },
            })
        }
        return json([
            {
                ID: 'alloc-1',
                ClientStatus: 'running',
                NodeID: 'node-1',
                NodeName: 'node-1',
            },
        ])
    })
}

afterEach(() => {
    vi.unstubAllGlobals()
})

describe('Nomad runtime socket door', () => {
    it('refuses with typed FAILED_PRECONDITION when the nomad host volume is not configured', async () => {
        const calls: { url: string; body: unknown }[] = []
        vi.stubGlobal('fetch', fakeNomad(calls))
        const service = serviceWith({
            ...configuredEnv,
            NODE_AGENT_RUNTIME_ENABLED: 'true',
            NODE_AGENT_RUNTIME_SOCKET: '/run/deployer-runtime/runtime.sock',
        })
        let error: unknown
        try {
            await run(service.executeRuntime(makeInput()))
        } catch (caught) {
            error = caught
        }
        expect(error).toBeInstanceOf(WorkloadPreconditionFailed)
        expect((error as WorkloadPreconditionFailed).code).toBe(
            'FAILED_PRECONDITION'
        )
        expect((error as Error).message).toMatch(/nomad host volume/)
        expect((error as Error).message).toMatch(/NOMAD_RUNTIME_HOST_VOLUME/)
        expect(calls).toHaveLength(0)
    })

    it('mounts the trusted token directory read-only through the Docker driver and forwards token-file env', async () => {
        const calls: { url: string; body: unknown }[] = []
        vi.stubGlobal('fetch', fakeNomad(calls))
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
            NOMAD_RUNTIME_HOST_VOLUME: 'deployer-runtime',
        })
        await run(service.executeRuntime(input))
        const submitted = calls[0]?.body as {
            Job: {
                TaskGroups: {
                    Volumes?: Record<string, unknown>
                    Tasks: {
                        Config: Record<string, unknown>
                        Env?: Record<string, string>
                        VolumeMounts?: Record<string, unknown>[]
                    }[]
                }[]
            }
        }
        const group = submitted.Job.TaskGroups[0]!
        const task = group.Tasks[0]!
        expect(task.Config.mount).toEqual([
            {
                type: 'bind',
                source: tokenSource,
                target: '/run/deployer-runtime-token',
                readonly: true,
            },
        ])
        expect(task.Env).toMatchObject({
            DEPLOYER_RUNTIME_TOKEN_FILE: '/run/deployer-runtime-token/token',
            DEPLOYER_RUNTIME_TOKEN_FILE_PREVIOUS:
                '/run/deployer-runtime-token/token.previous',
        })
        expect(group.Volumes).toMatchObject({
            'deployer-runtime': {
                Name: 'deployer-runtime',
                Type: 'host',
                ReadOnly: false,
            },
        })
    })

    it('drops the trusted token mount and env while the runtime door is disabled', async () => {
        const calls: { url: string; body: unknown }[] = []
        vi.stubGlobal('fetch', fakeNomad(calls))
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
                DEPLOYER_RUNTIME_SOCKET: '/run/deployer-runtime/runtime.sock',
            },
        }
        await run(
            serviceWith({
                ...configuredEnv,
                NODE_AGENT_RUNTIME_ENABLED: 'false',
                DEPLOYER_RUNTIME_TOKEN_DIR: '/var/lib/deployer/runtime-tokens',
            }).executeRuntime(input)
        )
        const submitted = calls[0]?.body as {
            Job: {
                TaskGroups: {
                    Volumes?: Record<string, unknown>
                    Tasks: {
                        Config: Record<string, unknown>
                        Env?: Record<string, string>
                        VolumeMounts?: Record<string, unknown>[]
                    }[]
                }[]
            }
        }
        const task = submitted.Job.TaskGroups[0]!.Tasks[0]!
        expect(task.Config.mount).toBeUndefined()
        expect(task.Env ?? {}).not.toHaveProperty('DEPLOYER_RUNTIME_TOKEN_FILE')
        expect(
            submitted.Job.TaskGroups[0]!.Volumes ?? undefined
        ).toBeUndefined()
    })

    it('submits the host volume mount and hardened task config when configured', async () => {
        const calls: { url: string; body: unknown }[] = []
        vi.stubGlobal('fetch', fakeNomad(calls))
        const service = serviceWith({
            ...configuredEnv,
            NODE_AGENT_RUNTIME_ENABLED: 'true',
            NODE_AGENT_RUNTIME_SOCKET: '/run/deployer-runtime/runtime.sock',
            NODE_AGENT_SOCKET_UID: '1000',
            NODE_AGENT_SOCKET_GID: '2000',
            NOMAD_RUNTIME_HOST_VOLUME: 'deployer-runtime',
        })
        await run(service.executeRuntime(makeInput()))
        const submitted = calls[0]?.body as {
            Job: {
                TaskGroups: {
                    Volumes?: Record<string, unknown>
                    Tasks: {
                        Config: Record<string, unknown>
                        LogConfig?: Record<string, unknown>
                        VolumeMounts?: Record<string, unknown>[]
                    }[]
                }[]
            }
        }
        const group = submitted.Job.TaskGroups[0]!
        expect(group.Volumes).toEqual({
            'deployer-runtime': {
                Name: 'deployer-runtime',
                Type: 'host',
                ReadOnly: false,
            },
        })
        const task = group.Tasks[0]!
        expect(task.VolumeMounts).toEqual([
            {
                Volume: 'deployer-runtime',
                Destination: '/run/deployer-runtime',
                ReadOnly: false,
            },
        ])
        expect(task.Config).toMatchObject({
            user: '1000:2000',
            readonly_rootfs: true,
            cap_drop: ['ALL'],
            security_opt: ['no-new-privileges:true'],
            pids_limit: 256,
        })
        expect(task.LogConfig).toEqual({ MaxFiles: 5, MaxFileSize: 10 })
    })
})
