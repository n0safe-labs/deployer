import { Effect } from 'effect'
import { describe, expect, it, vi } from 'vitest'

import {
    KUBERNETES_MANUAL_PATH,
    NOMAD_MANUAL_PATH,
} from '../schedule-executors/schedule-executor.errors'
import { specHashOf } from '../schedule-executors/schedule-executor.rules'

import {
    RuntimeAppG03PreconditionError,
    RuntimeAppG03UnavailableError,
} from './runtime-app.g03.errors'
import { testClaims } from './runtime-app.g04.test-helpers'
import {
    buildKubernetesScheduleJobManifest,
    buildNomadScheduleJobManifest,
    kubernetesScheduleJobName,
    nomadScheduleJobName,
} from './runtime-app.schedule-executor.rules'
import {
    RuntimeAppScheduleExecutorPort,
    type RuntimeAppScheduleDispatchInput,
} from './runtime-app.schedule-executors'
import {
    SCHEDULE_TEST_NOW,
    makeRunRecord,
    makeScheduleHarness,
    makeScheduleRecord,
} from './runtime-app.schedule.test-helpers'

const claims = testClaims()
const DIGEST = `sha256:${'b'.repeat(64)}`
const DUE = new Date(SCHEDULE_TEST_NOW.getTime() + 60_000)
const K8S_CONFIG = {
    apiUrl: 'https://k8s.example.test:6443',
    token: 'k8s-token',
    caCert: null,
    namespace: 'jobs',
    routeBaseUrl: null,
}

function json(body: unknown, status = 200): Response {
    return new Response(JSON.stringify(body), {
        status,
        headers: { 'content-type': 'application/json' },
    })
}

function dispatchInput(
    scheduleOverrides: Partial<ReturnType<typeof makeScheduleRecord>> = {},
    overrides: Partial<RuntimeAppScheduleDispatchInput> = {}
): RuntimeAppScheduleDispatchInput {
    return {
        schedule: makeScheduleRecord({
            placement: 'kubernetes',
            kind: 'cron',
            expression: '*/5 * * * *',
            ...scheduleOverrides,
        }),
        runId: 'run-1',
        scheduledFor: DUE,
        claims,
        image: 'registry.example/app',
        imageDigest: DIGEST,
        command: ['node', 'job.js', '--flag'],
        timeoutMs: 1500,
        ttlSeconds: 7200,
        ...overrides,
    }
}

function k8sPort(
    fetchImpl: (url: string, init?: RequestInit) => Promise<Response>,
    options: {
        readonly resolve?: (
            clusterId?: string
        ) => Effect.Effect<typeof K8S_CONFIG, unknown>
        readonly resolveCalls?: (string | undefined)[]
    } = {}
) {
    return new RuntimeAppScheduleExecutorPort.live({
        fetch: fetchImpl,
        kubernetesRegistry: {
            resolve: (clusterId) => {
                options.resolveCalls?.push(clusterId)
                return (
                    options.resolve
                        ? options.resolve(clusterId)
                        : Effect.succeed(K8S_CONFIG)
                )
            },
        },
    })
}

function nomadPort(
    fetchImpl: (url: string, init?: RequestInit) => Promise<Response>,
    env: Record<string, string> = {
        NOMAD_ADDR: 'http://nomad.example.test:4646',
        NOMAD_TOKEN: 'nomad-token',
        NOMAD_NAMESPACE: 'batch',
        NOMAD_DATACENTER: 'dc2',
    }
) {
    return new RuntimeAppScheduleExecutorPort.live({
        fetch: fetchImpl,
        runnerEnv: { get: (key) => env[key] },
    })
}

async function expectFailure<A>(
    effect: Effect.Effect<A, unknown>
): Promise<unknown> {
    try {
        await Effect.runPromise(effect)
    } catch (error) {
        return error
    }
    throw new Error('expected effect to fail')
}

describe('runtime-app schedule manifest builders', () => {
    it('builds deterministic hardened K8s Job manifests and stable spec hashes', () => {
        const input = dispatchInput()
        const manifest = buildKubernetesScheduleJobManifest({
            schedule: input.schedule,
            runId: input.runId,
            scheduledFor: input.scheduledFor,
            claims: input.claims,
            image: input.image,
            imageDigest: input.imageDigest,
            command: input.command,
            timeoutMs: input.timeoutMs,
            ttlSeconds: input.ttlSeconds,
            namespace: 'jobs',
        }) as {
            readonly kind: string
            readonly metadata: {
                readonly name: string
                readonly namespace: string
                readonly labels: Record<string, string>
            }
            readonly spec: {
                readonly backoffLimit: number
                readonly activeDeadlineSeconds: number
                readonly ttlSecondsAfterFinished: number
                readonly template: {
                    readonly metadata: {
                        readonly labels: Record<string, string>
                    }
                    readonly spec: {
                        readonly restartPolicy: string
                        readonly containers: readonly {
                            readonly name: string
                            readonly image: string
                            readonly command: string[]
                            readonly args?: string[]
                            readonly env: unknown[]
                            readonly securityContext: Record<string, unknown>
                        }[]
                    }
                }
            }
        }
        expect(manifest.kind).toBe('Job')
        expect(manifest.metadata.namespace).toBe('jobs')
        expect(manifest.metadata.name).toMatch(/^rapp-[a-z0-9]{8}-[0-9a-f]{8}$/)
        expect(manifest.metadata.name.length).toBeLessThanOrEqual(63)
        expect(manifest.metadata.labels).toMatchObject({
            'deployer.managed': 'true',
            'deployer.managed_by': 'runtime_app_schedule',
            'deployer.organization_id': claims.organizationId,
            'deployer.project_id': claims.projectId,
            'deployer.service_id': claims.serviceId,
            'deployer.deployment_id': claims.deploymentId,
            'deployer.environment': claims.environment,
            'deployer.workload_id': input.schedule.workloadId,
            'deployer.schedule_id': input.schedule.id,
            'deployer.schedule_run_id': 'run-1',
        })
        expect(manifest.metadata.labels).not.toHaveProperty('deployer.child')
        expect(manifest.metadata.labels).not.toHaveProperty(
            'deployer.managed_reason'
        )
        expect(manifest.spec.backoffLimit).toBe(0)
        expect(manifest.spec.activeDeadlineSeconds).toBe(2)
        expect(manifest.spec.ttlSecondsAfterFinished).toBe(7200)
        expect(manifest.spec.template.metadata.labels).toEqual(
            manifest.metadata.labels
        )
        const container = manifest.spec.template.spec.containers[0]!
        expect(manifest.spec.template.spec.restartPolicy).toBe('Never')
        expect(container.name).toBe('app')
        expect(container.image).toBe(`registry.example/app@${DIGEST}`)
        expect(container.command).toEqual(['node'])
        expect(container.args).toEqual(['job.js', '--flag'])
        expect(container.env).toEqual([])
        expect(container.securityContext).toMatchObject({
            runAsUser: 1000,
            runAsGroup: 1000,
            runAsNonRoot: true,
            allowPrivilegeEscalation: false,
            readOnlyRootFilesystem: true,
            capabilities: { drop: ['ALL'] },
            seccompProfile: { type: 'RuntimeDefault' },
        })
        const again = buildKubernetesScheduleJobManifest({
            schedule: input.schedule,
            runId: input.runId,
            scheduledFor: input.scheduledFor,
            claims: input.claims,
            image: input.image,
            imageDigest: input.imageDigest,
            command: input.command,
            timeoutMs: input.timeoutMs,
            ttlSeconds: input.ttlSeconds,
            namespace: 'jobs',
        })
        expect(specHashOf(manifest as never)).toBe(specHashOf(again))
        expect(specHashOf(manifest as never)).toMatch(/^[0-9a-f]{64}$/)
        expect(
            kubernetesScheduleJobName({
                scheduleId: input.schedule.id,
                scheduledFor: DUE,
                runId: 'other-run',
            })
        ).toBe(manifest.metadata.name)
    })

    it('builds one-shot Nomad batch manifests with optional groups/tasks/services/constraints', () => {
        const input = dispatchInput({
            placement: 'nomad',
            externalNamespace: 'batch',
            externalDatacenter: 'dc2',
        })
        const manifest = buildNomadScheduleJobManifest({
            schedule: input.schedule,
            runId: input.runId,
            scheduledFor: input.scheduledFor,
            claims: input.claims,
            image: input.image,
            imageDigest: input.imageDigest,
            command: input.command,
            namespace: 'batch',
            datacenter: 'dc2',
            services: [{ Name: 'svc', PortLabel: 'http' }],
            constraints: [{ LTarget: '${attr.kernel.name}', RTarget: 'linux' }],
            tasks: [{ Name: 'sidecar', Driver: 'raw_exec', Config: {} }],
            taskGroups: [{ Name: 'extra', Count: 1, Tasks: [] }],
        }) as {
            readonly ID: string
            readonly Name: string
            readonly Namespace: string
            readonly Datacenters: string[]
            readonly Type: string
            readonly Meta: Record<string, string>
            readonly Periodic?: unknown
            readonly TaskGroups: readonly {
                readonly Name: string
                readonly Count: number
                readonly RestartPolicy: { readonly Attempts: number }
                readonly Services?: unknown[]
                readonly Constraints?: unknown[]
                readonly Tasks: readonly {
                    readonly Name: string
                    readonly Driver: string
                    readonly Config: {
                        readonly image: string
                        readonly command: string
                        readonly args?: string[]
                        readonly user?: string
                        readonly readonly_rootfs?: boolean
                        readonly cap_drop?: string[]
                        readonly cap_add?: string[]
                        readonly security_opt?: string[]
                        readonly pids_limit?: number
                    }
                    readonly LogConfig?: {
                        readonly MaxFiles: number
                        readonly MaxFileSize: number
                    }
                }[]
            }[]
        }
        expect(manifest.Type).toBe('batch')
        expect(manifest.Periodic).toBeUndefined()
        expect(manifest.ID).toBe(manifest.Name)
        expect(manifest.ID).toMatch(/^rapp-[a-z0-9]{8}-[0-9a-f]{8}$/)
        expect(manifest.Namespace).toBe('batch')
        expect(manifest.Datacenters).toEqual(['dc2'])
        expect(manifest.Meta).toMatchObject({
            'deployer.managed': 'true',
            'deployer.managed_by': 'runtime_app_schedule',
            'deployer.schedule_id': input.schedule.id,
        })
        expect(manifest.TaskGroups).toHaveLength(2)
        const group = manifest.TaskGroups[0]!
        expect(group.Name).toBe('app')
        expect(group.Count).toBe(1)
        expect(group.RestartPolicy.Attempts).toBe(0)
        expect(group.Services).toEqual([{ Name: 'svc', PortLabel: 'http' }])
        expect(group.Constraints).toHaveLength(1)
        expect(group.Tasks.map((task) => task.Name)).toEqual(['app', 'sidecar'])
        expect(group.Tasks[0]!.Driver).toBe('docker')
        expect(group.Tasks[0]!.Config).toMatchObject({
            image: `registry.example/app@${DIGEST}`,
            command: 'node',
            args: ['job.js', '--flag'],
            user: '1000:1000',
            readonly_rootfs: true,
            cap_drop: ['ALL'],
            cap_add: [],
            security_opt: ['no-new-privileges:true'],
            pids_limit: 256,
        })
        expect(group.Tasks[0]!.LogConfig).toEqual({
            MaxFiles: 5,
            MaxFileSize: 10,
        })
        expect(manifest.TaskGroups[1]!.Name).toBe('extra')
        expect(
            nomadScheduleJobName({
                scheduleId: input.schedule.id,
                scheduledFor: DUE,
                runId: 'other-run',
            })
        ).toBe(manifest.ID)
    })
})

describe('runtime-app schedule K8s/Nomad executors', () => {
    it('dispatches a real K8s Job over injectable fetch, resolves clusters and binds namespace', async () => {
        const calls: {
            url: string
            init: RequestInit & { tls?: { ca?: string } }
        }[] = []
        const fetchImpl = vi.fn(async (url: string, init?: RequestInit) => {
            await Promise.resolve();
            calls.push({ url, init: init ?? {} })
            return json({
                metadata: { name: 'rapp-job', uid: 'uid-1' },
                status: { active: 1 },
            })
        })
        const resolveCalls: (string | undefined)[] = []
        const port = k8sPort(fetchImpl, { resolveCalls })
        const input = dispatchInput({
            externalClusterId: 'prod-cluster',
        })
        const result = await Effect.runPromise(port.dispatch(input))
        expect(resolveCalls).toEqual(['prod-cluster'])
        expect(calls).toHaveLength(1)
        const call = calls[0]!
        expect(call.url).toBe(
            'https://k8s.example.test:6443/apis/batch/v1/namespaces/jobs/jobs'
        )
        expect(call.init.method).toBe('POST')
        expect(call.init.headers).toMatchObject({
            Accept: 'application/json',
            Authorization: 'Bearer k8s-token',
            'Content-Type': 'application/json',
        })
        if (typeof call.init.body !== 'string') {
            throw new Error('expected JSON request body')
        }
        const body = JSON.parse(call.init.body) as {
            readonly metadata: {
                readonly name: string
                readonly labels: Record<string, string>
            }
            readonly spec: {
                readonly template: {
                    readonly spec: {
                        readonly containers: readonly {
                            readonly image: string
                            readonly command: string[]
                            readonly args: string[]
                        }[]
                    }
                }
            }
        }
        expect(body.metadata.name).toMatch(/^rapp-/)
        expect(body.metadata.labels['deployer.managed_by']).toBe(
            'runtime_app_schedule'
        )
        expect(body.spec.template.spec.containers[0]!.image).toBe(
            `registry.example/app@${DIGEST}`
        )
        expect(body.spec.template.spec.containers[0]!.command).toEqual(['node'])
        expect(body.spec.template.spec.containers[0]!.args).toEqual([
            'job.js',
            '--flag',
        ])
        expect(result).toMatchObject({
            provider: 'kubernetes',
            clusterId: 'prod-cluster',
            namespace: 'jobs',
            externalName: 'rapp-job',
            externalUid: 'uid-1',
            externalStatus: 'active',
        })
        expect(result.specHash).toMatch(/^[0-9a-f]{64}$/)

        const defaultResolveCalls: (string | undefined)[] = []
        const defaultPort = k8sPort(fetchImpl, {
            resolveCalls: defaultResolveCalls,
        })
        await Effect.runPromise(defaultPort.dispatch(dispatchInput()))
        expect(defaultResolveCalls).toEqual([undefined])
    })

    it('reuses existing owned K8s Jobs on 409 and refuses foreign ownership', async () => {
        const input = dispatchInput()
        const name = kubernetesScheduleJobName({
            scheduleId: input.schedule.id,
            scheduledFor: DUE,
            runId: input.runId,
        })
        const ownedFetch = vi.fn(async (_url: string, init?: RequestInit) => {
            await Promise.resolve();
            if (init?.method === 'POST') return json({}, 409)
            return json({
                metadata: {
                    name,
                    uid: 'uid-existing',
                    labels: {
                        'deployer.managed': 'true',
                        'deployer.managed_by': 'runtime_app_schedule',
                        'deployer.schedule_id': input.schedule.id,
                    },
                },
            })
        })
        const reused = await Effect.runPromise(
            k8sPort(ownedFetch).dispatch(input)
        )
        expect(reused.externalUid).toBe('uid-existing')
        expect(reused.externalName).toBe(name)
        expect(ownedFetch).toHaveBeenCalledTimes(2)

        const foreignFetch = vi.fn(async (_url: string, init?: RequestInit) => {
            await Promise.resolve();
            if (init?.method === 'POST') return json({}, 409)
            return json({
                metadata: {
                    name,
                    uid: 'uid-foreign',
                    labels: {
                        'deployer.managed': 'true',
                        'deployer.managed_by': 'something_else',
                    },
                },
            })
        })
        const conflict = await expectFailure(
            k8sPort(foreignFetch).dispatch(input)
        )
        expect(conflict).toBeInstanceOf(RuntimeAppG03PreconditionError)
        expect((conflict as RuntimeAppG03PreconditionError).reason).toBe(
            'ownership_conflict'
        )
        expect(
            (conflict as RuntimeAppG03PreconditionError).details
        ).toMatchObject({
            code: 'ownership_conflict',
            provider: 'kubernetes',
            manualPath: KUBERNETES_MANUAL_PATH,
        })
    })

    it('maps K8s dependency, namespace and upstream failures to typed refusals', async () => {
        const missingCreds = k8sPort(
            vi.fn(async () => {
                await Promise.resolve();
                return json({})
            }),
            {
                resolve: () =>
                    Effect.fail(
                        new Error(
                            'No Kubernetes cluster configuration or credentials for cluster x'
                        )
                    ),
            }
        )
        const credsError = await expectFailure(
            missingCreds.dispatch(dispatchInput())
        )
        expect(credsError).toBeInstanceOf(RuntimeAppG03PreconditionError)
        expect((credsError as RuntimeAppG03PreconditionError).reason).toBe(
            'schedule_executor_dependency_missing'
        )
        expect(
            (credsError as RuntimeAppG03PreconditionError).details
        ).toMatchObject({
            code: 'dependency_missing',
            dependency: 'kubernetes-cluster-credentials',
            manualPath: KUBERNETES_MANUAL_PATH,
            provider: 'kubernetes',
        })

        const missingCluster = k8sPort(
            vi.fn(async () => {
                await Promise.resolve();
                return json({})
            }),
            {
                resolve: () =>
                    Effect.fail(new Error('cluster prod is unknown')),
            }
        )
        const clusterError = await expectFailure(
            missingCluster.dispatch(dispatchInput())
        )
        expect(
            (clusterError as RuntimeAppG03PreconditionError).details
        ).toMatchObject({ dependency: 'kubernetes-cluster' })

        const namespaceMismatch = await expectFailure(
            k8sPort(vi.fn(async () => {
                await Promise.resolve();
                return json({})
            })).dispatch(
                dispatchInput({ externalNamespace: 'other' })
            )
        )
        expect(
            (namespaceMismatch as RuntimeAppG03PreconditionError).reason
        ).toBe('namespace_not_allowed')
        expect(
            (namespaceMismatch as RuntimeAppG03PreconditionError).details
        ).toMatchObject({
            code: 'namespace_not_allowed',
            dependency: 'kubernetes-namespace',
            manualPath: KUBERNETES_MANUAL_PATH,
        })

        const missingNamespace = await expectFailure(
            k8sPort(
                vi.fn(async () => {
                    await Promise.resolve();
                    return json({})
                }),
                {
                    resolve: () =>
                        Effect.succeed({ ...K8S_CONFIG, namespace: '' }),
                }
            ).dispatch(dispatchInput())
        )
        expect(
            (missingNamespace as RuntimeAppG03PreconditionError).reason
        ).toBe('schedule_executor_dependency_missing')
        expect(
            (missingNamespace as RuntimeAppG03PreconditionError).details
        ).toMatchObject({
            code: 'dependency_missing',
            dependency: 'kubernetes-namespace',
            manualPath: KUBERNETES_MANUAL_PATH,
        })

        const upstream = await expectFailure(
            k8sPort(vi.fn(async () => {
                await Promise.resolve();
                return json({ message: 'boom' }, 500)
            })).dispatch(
                dispatchInput()
            )
        )
        expect(upstream).toBeInstanceOf(RuntimeAppG03UnavailableError)
        expect((upstream as RuntimeAppG03UnavailableError).reason).toBe(
            'schedule_executor_upstream_failed'
        )
        expect(
            (upstream as RuntimeAppG03UnavailableError).details
        ).toMatchObject({
            code: 'upstream_failed',
            provider: 'kubernetes',
            operation: 'POST /apis/batch/v1/namespaces/jobs/jobs',
            status: 500,
            retryable: true,
            dependency: 'kubernetes-api',
            manualPath: KUBERNETES_MANUAL_PATH,
        })
    })

    it('dispatches, reuses, refuses and maps failures for Nomad batch jobs', async () => {
        const input = dispatchInput({
            placement: 'nomad',
            externalNamespace: '',
            externalDatacenter: '',
        })
        const calls: { url: string; init: RequestInit }[] = []
        const fetchImpl = vi.fn(async (url: string, init?: RequestInit) => {
            await Promise.resolve();
            calls.push({ url, init: init ?? {} })
            if (init?.method === 'GET') {
                if (url.includes('/v1/job/')) {
                    if (
                        calls.filter((call) => call.init.method === 'GET')
                            .length === 1
                    ) {
                        return json({}, 404)
                    }
                    return json({
                        ID: nomadScheduleJobName({
                            scheduleId: input.schedule.id,
                            scheduledFor: DUE,
                            runId: input.runId,
                        }),
                        Name: 'existing-nomad',
                        Status: 'running',
                        Meta: {
                            'deployer.managed': 'true',
                            'deployer.managed_by': 'runtime_app_schedule',
                            'deployer.schedule_id': input.schedule.id,
                        },
                    })
                }
            }
            return json({ EvalID: 'eval-1' })
        })
        const port = nomadPort(fetchImpl)
        const result = await Effect.runPromise(port.dispatch(input))
        expect(result).toMatchObject({
            provider: 'nomad',
            clusterId: '',
            namespace: 'batch',
            datacenter: 'dc2',
            externalStatus: 'provisioned',
        })
        expect(result.externalName).toMatch(/^rapp-/)
        expect(result.specHash).toMatch(/^[0-9a-f]{64}$/)
        const getCall = calls.find((call) => call.init.method === 'GET')!
        expect(getCall.url).toContain('http://nomad.example.test:4646/v1/job/')
        expect(getCall.url).toContain('namespace=batch')
        expect(getCall.init.headers).toMatchObject({
            'X-Nomad-Token': 'nomad-token',
        })
        const postCall = calls.find((call) => call.init.method === 'POST')!
        expect(postCall.url).toContain('/v1/jobs')
        expect(postCall.url).toContain('namespace=batch')
        if (typeof postCall.init.body !== 'string') {
            throw new Error('expected JSON request body')
        }
        const payload = JSON.parse(postCall.init.body) as {
            Job: {
                Type: string
                Namespace: string
                Datacenters: string[]
                Meta: Record<string, string>
                TaskGroups: readonly {
                    Tasks: readonly {
                        Config: {
                            image: string
                            command: string
                            args: string[]
                        }
                    }[]
                }[]
            }
        }
        expect(payload.Job.Type).toBe('batch')
        expect(payload.Job.Namespace).toBe('batch')
        expect(payload.Job.Datacenters).toEqual(['dc2'])
        expect(payload.Job.Meta['deployer.managed_by']).toBe(
            'runtime_app_schedule'
        )
        expect(payload.Job.TaskGroups[0]!.Tasks[0]!.Config).toMatchObject({
            image: `registry.example/app@${DIGEST}`,
            command: 'node',
            args: ['job.js', '--flag'],
        })

        // Existing owned job is reused without POST.
        const reuseCalls: string[] = []
        const reusePort = nomadPort(
            vi.fn(async (url: string, init?: RequestInit) => {
                await Promise.resolve();
                reuseCalls.push(`${init?.method ?? 'GET'} ${url}`)
                return json({
                    ID: 'existing-id',
                    Name: 'existing-nomad',
                    Status: 'running',
                    Meta: {
                        'deployer.managed': 'true',
                        'deployer.managed_by': 'runtime_app_schedule',
                        'deployer.schedule_id': input.schedule.id,
                    },
                })
            })
        )
        const reused = await Effect.runPromise(reusePort.dispatch(input))
        expect(reused.externalName).toBe('existing-nomad')
        expect(reused.externalStatus).toBe('active')
        expect(reuseCalls.some((call) => call.startsWith('POST'))).toBe(false)

        const foreign = await expectFailure(
            nomadPort(
                vi.fn(async () =>
                    {
                    await Promise.resolve();
                    return json({
                        ID: 'foreign',
                        Meta: { 'deployer.managed': 'true' },
                    })
                }
                )
            ).dispatch(input)
        )
        expect((foreign as RuntimeAppG03PreconditionError).reason).toBe(
            'ownership_conflict'
        )

        const missingAddr = await expectFailure(
            nomadPort(
                vi.fn(async () => {
                    await Promise.resolve();
                    return json({})
                }),
                {}
            ).dispatch(input)
        )
        expect(missingAddr).toBeInstanceOf(RuntimeAppG03PreconditionError)
        expect((missingAddr as RuntimeAppG03PreconditionError).reason).toBe(
            'schedule_executor_dependency_missing'
        )
        expect(
            (missingAddr as RuntimeAppG03PreconditionError).details
        ).toMatchObject({
            code: 'dependency_missing',
            dependency: 'NOMAD_ADDR',
            manualPath: NOMAD_MANUAL_PATH,
            provider: 'nomad',
        })

        const missingToken = await expectFailure(
            nomadPort(
                vi.fn(async () => {
                    await Promise.resolve();
                    return json({})
                }),
                {
                    NOMAD_ADDR: 'http://nomad.example.test:4646',
                }
            ).dispatch(input)
        )
        expect(
            (missingToken as RuntimeAppG03PreconditionError).details
        ).toMatchObject({
            dependency: 'NOMAD_TOKEN',
            manualPath: NOMAD_MANUAL_PATH,
        })

        const namespaceMismatch = await expectFailure(
            nomadPort(
                vi.fn(async () => {
                    await Promise.resolve();
                    return json({})
                }),
                {
                    NOMAD_ADDR: 'http://nomad.example.test:4646',
                    NOMAD_TOKEN: 'nomad-token',
                    NOMAD_NAMESPACE: 'batch',
                }
            ).dispatch(
                dispatchInput({
                    placement: 'nomad',
                    externalNamespace: 'other',
                })
            )
        )
        expect(
            (namespaceMismatch as RuntimeAppG03PreconditionError).reason
        ).toBe('namespace_not_allowed')
        expect(
            (namespaceMismatch as RuntimeAppG03PreconditionError).details
        ).toMatchObject({
            code: 'namespace_not_allowed',
            dependency: 'nomad-namespace',
            manualPath: NOMAD_MANUAL_PATH,
        })

        const upstream = await expectFailure(
            nomadPort(
                vi.fn(async () => {
                    await Promise.resolve();
                    return json({ message: 'boom' }, 500)
                })
            ).dispatch(input)
        )
        expect(upstream).toBeInstanceOf(RuntimeAppG03UnavailableError)
        expect((upstream as RuntimeAppG03UnavailableError).reason).toBe(
            'schedule_executor_upstream_failed'
        )
        expect(
            (upstream as RuntimeAppG03UnavailableError).details
        ).toMatchObject({
            code: 'upstream_failed',
            provider: 'nomad',
            retryable: true,
            dependency: 'nomad-api',
            manualPath: NOMAD_MANUAL_PATH,
        })
    })
})

describe('runtime-app schedule external run reconciliation', () => {
    const k8sSchedule = makeScheduleRecord({
        id: 'dddddddd-dddd-4ddd-8ddd-dddddddddddd',
        placement: 'kubernetes',
        externalNamespace: 'jobs',
    })
    const k8sRun = makeRunRecord({
        scheduleId: k8sSchedule.id,
        externalProvider: 'kubernetes',
        externalClusterId: 'prod-cluster',
        externalNamespace: 'jobs',
        externalName: 'rapp-job-1',
    })
    const nomadSchedule = makeScheduleRecord({
        id: 'eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee',
        placement: 'nomad',
        externalNamespace: 'batch',
    })
    const nomadRun = makeRunRecord({
        scheduleId: nomadSchedule.id,
        externalProvider: 'nomad',
        externalClusterId: '',
        externalNamespace: 'batch',
        externalName: 'rapp-job-1',
    })

    it('reconciles K8s Job succeeded, failed, active and missing states', async () => {
        const reconcile = (body: unknown, status = 200) =>
            Effect.runPromise(
                k8sPort(
                    vi.fn(async (url: string, init?: RequestInit) => {
                        await Promise.resolve();
                        expect(init?.method).toBe('GET')
                        expect(url).toContain(
                            '/apis/batch/v1/namespaces/jobs/jobs/rapp-job-1'
                        )
                        return json(body, status)
                    })
                ).reconcileRun({ schedule: k8sSchedule, run: k8sRun })
            )
        await expect(reconcile({ status: { succeeded: 1 } })).resolves.toEqual({
            status: 'succeeded',
            externalStatus: 'provisioned',
            error: null,
        })
        await expect(
            reconcile({
                status: {
                    conditions: [{ type: 'Failed', status: 'True' }],
                },
            })
        ).resolves.toEqual({
            status: 'failed',
            externalStatus: 'failed',
            error: 'external_job_failed',
        })
        await expect(reconcile({ status: { failed: 1 } })).resolves.toEqual({
            status: 'failed',
            externalStatus: 'failed',
            error: 'external_job_failed',
        })
        await expect(reconcile({ status: { active: 1 } })).resolves.toEqual({
            status: 'enqueued',
            externalStatus: 'active',
            error: null,
        })
        await expect(reconcile({}, 404)).resolves.toEqual({
            status: 'failed',
            externalStatus: 'failed',
            error: 'external_job_missing',
        })
    })

    it('reconciles Nomad running/dead/failed jobs and refuses missing dependencies', async () => {
        const runningFetch = vi.fn(async () =>
            {
            await Promise.resolve();
            return json({ ID: 'rapp-job-1', Name: 'rapp-job-1', Status: 'running' })
        }
        )
        await expect(
            Effect.runPromise(
                nomadPort(runningFetch).reconcileRun({
                    schedule: nomadSchedule,
                    run: nomadRun,
                })
            )
        ).resolves.toEqual({
            status: 'enqueued',
            externalStatus: 'active',
            error: null,
        })

        const deadFetch = (
            allocations: readonly Record<string, unknown>[],
            status = 200
        ) =>
            vi.fn(async (url: string) => {
                await Promise.resolve();
                if (url.includes('/allocations'))
                    return json(allocations, status)
                if (url.includes('/v1/job/')) {
                    return json(
                        {
                            ID: 'rapp-job-1',
                            Name: 'rapp-job-1',
                            Status: 'dead',
                        },
                        status
                    )
                }
                return json({}, 404)
            })
        await expect(
            Effect.runPromise(
                nomadPort(
                    deadFetch([
                        {
                            ClientStatus: 'complete',
                            TaskStates: {
                                app: {
                                    State: 'dead',
                                    Failed: false,
                                    Events: [{ ExitCode: 0 }],
                                },
                            },
                        },
                    ])
                ).reconcileRun({
                    schedule: nomadSchedule,
                    run: nomadRun,
                })
            )
        ).resolves.toEqual({
            status: 'succeeded',
            externalStatus: 'provisioned',
            error: null,
        })
        await expect(
            Effect.runPromise(
                nomadPort(
                    deadFetch([
                        {
                            ClientStatus: 'failed',
                            TaskStates: {
                                app: {
                                    State: 'dead',
                                    Failed: true,
                                    Events: [{ ExitCode: 1 }],
                                },
                            },
                        },
                    ])
                ).reconcileRun({
                    schedule: nomadSchedule,
                    run: nomadRun,
                })
            )
        ).resolves.toEqual({
            status: 'failed',
            externalStatus: 'failed',
            error: 'external_job_failed',
        })
        await expect(
            Effect.runPromise(
                nomadPort(deadFetch([], 404)).reconcileRun({
                    schedule: nomadSchedule,
                    run: nomadRun,
                })
            )
        ).resolves.toEqual({
            status: 'failed',
            externalStatus: 'failed',
            error: 'external_job_missing',
        })

        const unusedFetch = vi.fn(async () => {
            await Promise.resolve();
            return json({})
        })
        const missing = await expectFailure(
            nomadPort(unusedFetch, {}).reconcileRun({
                schedule: nomadSchedule,
                run: nomadRun,
            })
        )
        expect(missing).toBeInstanceOf(RuntimeAppG03PreconditionError)
        expect((missing as RuntimeAppG03PreconditionError).reason).toBe(
            'schedule_executor_dependency_missing'
        )
        expect(
            (missing as RuntimeAppG03PreconditionError).details
        ).toMatchObject({
            dependency: 'NOMAD_ADDR',
            manualPath: NOMAD_MANUAL_PATH,
        })
        expect(unusedFetch).not.toHaveBeenCalled()
    })
})

describe('runtime-app schedules service external execution integration', () => {
    it('persists external runs for run-now and due ticks without runtime_jobs rows', async () => {
        const port = {
            calls: [] as RuntimeAppScheduleDispatchInput[],
            dispatch: (input: RuntimeAppScheduleDispatchInput) => {
                port.calls.push(input)
                return Effect.succeed({
                    provider: 'kubernetes' as const,
                    clusterId: input.schedule.externalClusterId,
                    namespace: 'jobs',
                    externalName: 'rapp-job-1',
                    externalUid: 'uid-1',
                    externalStatus: 'provisioned' as const,
                    specHash: 'a'.repeat(64),
                })
            },
            reconcileRun: () =>
                Effect.succeed({
                    status: 'enqueued' as const,
                    externalStatus: 'provisioned' as const,
                    error: null,
                }),
        }
        const h = makeScheduleHarness({ executorPort: port })
        const schedule = await h.run(
            h.schedules.create(claims, {
                name: 'k8s-manual',
                kind: 'interval',
                expression: '60s',
                command: ['node', 'job.js'],
                placement: 'kubernetes',
            })
        )
        const run = await h.run(h.schedules.runNow(claims, schedule.id, {}))
        expect(run.status).toBe('enqueued')
        expect(run.jobId).toBeNull()
        expect(h.repo.state.jobs).toHaveLength(0)
        const persisted = h.repo.state.scheduleRuns[0]!
        expect(persisted).toMatchObject({
            status: 'enqueued',
            externalProvider: 'kubernetes',
            externalNamespace: 'jobs',
            externalName: 'rapp-job-1',
            externalUid: 'uid-1',
            externalStatus: 'provisioned',
            specHash: 'a'.repeat(64),
        })
        expect(port.calls).toHaveLength(1)
        expect(schedule.placement).toBe('kubernetes')
        expect(port.calls[0]?.claims.organizationId).toBe(claims.organizationId)
        expect(h.repo.state.audits.map((a) => a.action)).toContain(
            'schedules.run_now'
        )
        expect(h.repo.state.events.map((e) => e.type)).toContain(
            'app.schedule.run.enqueued'
        )

        const dueSlot = new Date(SCHEDULE_TEST_NOW.getTime() + 60_000)
        h.repo.state.schedules.push(
            makeScheduleRecord({
                id: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaf',
                name: 'k8s-due',
                placement: 'kubernetes',
                nextRunAt: dueSlot,
            })
        )
        h.setNow(new Date(SCHEDULE_TEST_NOW.getTime() + 61_000))
        const results = await h.run(
            h.schedules.runDueSchedules(
                new Date(SCHEDULE_TEST_NOW.getTime() + 61_000)
            )
        )
        const dueResult = results.find(
            (entry) =>
                entry.scheduleId === 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaf'
        )
        expect(dueResult?.action).toBe('run')
        expect(dueResult?.jobId).toBeNull()
        expect(h.repo.state.jobs).toHaveLength(0)
        expect(
            h.repo.state.scheduleRuns.some(
                (row) =>
                    row.scheduleId === 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaf' &&
                    row.externalName === 'rapp-job-1'
            )
        ).toBe(true)
    })

    it('persists typed refusals, never fake-runs external failures and enforces timeout', async () => {
        const refusingPort = {
            dispatch: () =>
                Effect.fail(
                    new RuntimeAppG03PreconditionError(
                        'schedule_executor_dependency_missing',
                        'missing kubernetes credentials',
                        {
                            code: 'dependency_missing',
                            dependency: 'kubernetes-cluster-credentials',
                            manualPath: KUBERNETES_MANUAL_PATH,
                            provider: 'kubernetes',
                        }
                    )
                ),
            reconcileRun: () =>
                Effect.succeed({
                    status: 'enqueued' as const,
                    externalStatus: 'provisioned' as const,
                    error: null,
                }),
        }
        const h = makeScheduleHarness({ executorPort: refusingPort })
        const schedule = await h.run(
            h.schedules.create(claims, {
                name: 'k8s-refused',
                kind: 'interval',
                expression: '60s',
                command: ['node', 'job.js'],
                placement: 'kubernetes',
            })
        )
        const refused = await h.runExit(
            h.schedules.runNow(claims, schedule.id, {})
        )
        expect(refused.ok).toBe(false)
        if (!refused.ok) {
            expect(refused.error).toBeInstanceOf(RuntimeAppG03PreconditionError)
            expect(
                (refused.error).reason
            ).toBe('schedule_executor_dependency_missing')
        }
        expect(h.repo.state.jobs).toHaveLength(0)
        const failedRun = h.repo.state.scheduleRuns[0]!
        expect(failedRun).toMatchObject({
            status: 'failed',
            error: 'schedule_executor_dependency_missing',
            refusalCode: 'dependency_missing',
            dependency: 'kubernetes-cluster-credentials',
            manualPath: KUBERNETES_MANUAL_PATH,
            externalProvider: 'kubernetes',
        })
        expect(h.repo.state.events.map((e) => e.type)).toContain(
            'app.schedule.run.failed'
        )

        const dueSlot = new Date(h.now().getTime() + 60_000)
        h.repo.state.schedules.push(
            makeScheduleRecord({
                id: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaab0',
                name: 'k8s-due-refused',
                placement: 'kubernetes',
                nextRunAt: dueSlot,
            })
        )
        const dueNow = new Date(dueSlot.getTime() + 1_000)
        const results = await h.run(h.schedules.runDueSchedules(dueNow))
        const dueRefusal = results.find(
            (entry) =>
                entry.scheduleId === 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaab0'
        )
        expect(dueRefusal?.action).toBe('failed')
        expect(dueRefusal?.reason).toBe('schedule_executor_dependency_missing')
        expect(
            h.repo.state.jobs.filter(
                (job) =>
                    job.payload.scheduleId ===
                    'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaab0'
            )
        ).toHaveLength(0)
        const dueFailedRun = h.repo.state.scheduleRuns.find(
            (row) => row.scheduleId === 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaab0'
        )!
        expect(dueFailedRun.status).toBe('failed')
        expect(dueFailedRun.refusalCode).toBe('dependency_missing')

        const hangingPort = {
            dispatch: () => Effect.never,
            reconcileRun: () =>
                Effect.succeed({
                    status: 'enqueued' as const,
                    externalStatus: 'provisioned' as const,
                    error: null,
                }),
        }
        const timed = makeScheduleHarness({
            executorPort: hangingPort,
            executorTimeoutMs: 15,
        })
        timed.repo.state.schedules.push(
            makeScheduleRecord({
                id: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaab1',
                name: 'k8s-timeout',
                placement: 'kubernetes',
                nextRunAt: dueSlot,
            })
        )
        const timeoutResults = await timed.run(
            timed.schedules.runDueSchedules(dueNow)
        )
        const timeoutResult = timeoutResults.find(
            (entry) =>
                entry.scheduleId === 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaab1'
        )
        expect(timeoutResult?.action).toBe('failed')
        expect(timeoutResult?.reason).toBe('schedule_executor_timeout')
        const timeoutRun = timed.repo.state.scheduleRuns.find(
            (row) => row.scheduleId === 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaab1'
        )!
        expect(timeoutRun).toMatchObject({
            status: 'failed',
            error: 'schedule_executor_timeout',
            refusalCode: 'schedule_executor_timeout',
            dependency: 'kubernetes-api',
            manualPath: KUBERNETES_MANUAL_PATH,
        })
        expect(timed.repo.state.jobs).toHaveLength(0)
        expect(
            timed.repo.state.schedules.find(
                (row) => row.id === 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaab1'
            )?.dispatchLeaseOwner
        ).toBeNull()
    })

    it('dispatches interval Nomad schedules through the real port from a tick', async () => {
        const fetchImpl = vi.fn(async (url: string, init?: RequestInit) => {
            await Promise.resolve();
            if (init?.method === 'GET' && url.includes('/v1/job/')) {
                return json({}, 404)
            }
            return json({ EvalID: 'eval-1' })
        })
        const port = nomadPort(fetchImpl)
        const h = makeScheduleHarness({ executorPort: port })
        const dueSlot = new Date(SCHEDULE_TEST_NOW.getTime() + 60_000)
        h.repo.state.schedules.push(
            makeScheduleRecord({
                id: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaab2',
                name: 'nomad-interval',
                placement: 'nomad',
                kind: 'interval',
                expression: '60s',
                nextRunAt: dueSlot,
            })
        )
        const now = new Date(SCHEDULE_TEST_NOW.getTime() + 61_000)
        const results = await h.run(h.schedules.runDueSchedules(now))
        expect(results[0]?.action).toBe('run')
        expect(results[0]?.jobId).toBeNull()
        expect(h.repo.state.jobs).toHaveLength(0)
        const run = h.repo.state.scheduleRuns[0]!
        expect(run).toMatchObject({
            status: 'enqueued',
            externalProvider: 'nomad',
            externalClusterId: '',
            externalNamespace: 'batch',
            externalUid: null,
            externalStatus: 'provisioned',
        })
        expect(run.externalName).toMatch(/^rapp-/)
        expect(run.specHash).toMatch(/^[0-9a-f]{64}$/)
        expect(run.startedAt?.getTime()).toBe(now.getTime())
        expect(h.repo.state.schedules[0]?.nextRunAt?.toISOString()).toBe(
            new Date(SCHEDULE_TEST_NOW.getTime() + 120_000).toISOString()
        )
    })

    it('reconciles external runs honestly, keeps refusals enqueued unknown and emits terminal events', async () => {
        const port = {
            dispatch: () => Effect.never,
            reconcileRun: (input: {
                readonly run: ReturnType<typeof makeRunRecord>
            }) => {
                if (input.run.externalName === 'rapp-ok') {
                    return Effect.succeed({
                        status: 'succeeded' as const,
                        externalStatus: 'provisioned' as const,
                        error: null,
                    })
                }
                if (input.run.externalName === 'rapp-fail') {
                    return Effect.succeed({
                        status: 'failed' as const,
                        externalStatus: 'failed' as const,
                        error: 'external_job_failed',
                    })
                }
                return Effect.fail(
                    new RuntimeAppG03PreconditionError(
                        'schedule_executor_dependency_missing',
                        'missing kubernetes credentials',
                        {
                            code: 'dependency_missing',
                            dependency: 'kubernetes-cluster-credentials',
                            manualPath: KUBERNETES_MANUAL_PATH,
                            provider: 'kubernetes',
                        }
                    )
                )
            },
        }
        const h = makeScheduleHarness({ executorPort: port })
        const schedule = makeScheduleRecord({
            id: 'ffffffff-ffff-4fff-8fff-ffffffffffff',
            placement: 'kubernetes',
            externalNamespace: 'jobs',
        })
        h.repo.state.schedules.push(schedule)
        const runBase = {
            scheduleId: schedule.id,
            status: 'enqueued' as const,
            jobId: null,
            externalProvider: 'kubernetes' as const,
            externalClusterId: '',
            externalNamespace: 'jobs',
            externalStatus: 'active' as const,
        }
        const okRun = makeRunRecord({
            ...runBase,
            id: '11111111-1111-4111-8111-111111111111',
            externalName: 'rapp-ok',
        })
        const failRun = makeRunRecord({
            ...runBase,
            id: '11111111-1111-4111-8111-111111111112',
            externalName: 'rapp-fail',
        })
        const refusedRun = makeRunRecord({
            ...runBase,
            id: '11111111-1111-4111-8111-111111111113',
            externalName: 'rapp-refused',
        })
        h.repo.state.scheduleRuns.push(okRun, failRun, refusedRun)
        const summary = await h.run(
            h.schedules.reconcileExternalRuns(SCHEDULE_TEST_NOW)
        )
        expect(summary).toEqual({
            checked: 3,
            enqueued: 0,
            succeeded: 1,
            failed: 1,
            unknown: 1,
        })
        expect(
            h.repo.state.scheduleRuns.find((run) => run.id === okRun.id)
        ).toMatchObject({
            status: 'succeeded',
            finishedAt: SCHEDULE_TEST_NOW,
            error: null,
            externalStatus: 'provisioned',
        })
        expect(
            h.repo.state.scheduleRuns.find((run) => run.id === failRun.id)
        ).toMatchObject({
            status: 'failed',
            finishedAt: SCHEDULE_TEST_NOW,
            error: 'external_job_failed',
            externalStatus: 'failed',
        })
        expect(
            h.repo.state.scheduleRuns.find((run) => run.id === refusedRun.id)
        ).toMatchObject({
            status: 'enqueued',
            finishedAt: null,
            externalStatus: 'unknown',
            error: 'schedule_executor_dependency_missing',
            refusalCode: 'dependency_missing',
            dependency: 'kubernetes-cluster-credentials',
            manualPath: KUBERNETES_MANUAL_PATH,
        })
        const syncAudits = h.repo.state.audits.filter(
            (audit) => audit.action === 'schedules.run_sync'
        )
        expect(syncAudits).toHaveLength(3)
        expect(
            syncAudits.filter((audit) => audit.outcome === 'allowed')
        ).toHaveLength(2)
        expect(
            syncAudits.filter((audit) => audit.outcome === 'denied')
        ).toHaveLength(1)
        const terminalEvents = h.repo.state.events.filter((event) =>
            event.type.startsWith('app.schedule.run.')
        )
        expect(terminalEvents.map((event) => event.type).sort()).toEqual([
            'app.schedule.run.failed',
            'app.schedule.run.succeeded',
        ])
        expect(
            terminalEvents.some(
                (event) => event.payload.runId === refusedRun.id
            )
        ).toBe(false)
    })

    it('bounds external reconciliation and keeps enqueued active runs blocking overlap', async () => {
        const calls: string[] = []
        const port = {
            dispatch: () => Effect.never,
            reconcileRun: (input: {
                readonly run: ReturnType<typeof makeRunRecord>
            }) => {
                calls.push(input.run.id)
                return Effect.succeed({
                    status: 'enqueued' as const,
                    externalStatus: 'active' as const,
                    error: null,
                })
            },
        }
        const h = makeScheduleHarness({ executorPort: port })
        const schedule = makeScheduleRecord({
            id: 'ffffffff-ffff-4fff-8fff-fffffffffff0',
            placement: 'kubernetes',
            overlap: 'skip',
        })
        const dueSlot = new Date(SCHEDULE_TEST_NOW.getTime() + 60_000)
        h.repo.state.schedules.push(
            makeScheduleRecord({ ...schedule, nextRunAt: dueSlot })
        )
        const running = makeRunRecord({
            id: '11111111-1111-4111-8111-111111111114',
            scheduleId: schedule.id,
            jobId: null,
            startedAt: new Date(SCHEDULE_TEST_NOW.getTime() - 10_000),
            externalProvider: 'kubernetes',
            externalNamespace: 'jobs',
            externalName: 'rapp-running',
            externalStatus: 'provisioned',
        })
        h.repo.state.scheduleRuns.push(running)
        const limited = await h.run(
            h.schedules.reconcileExternalRuns(SCHEDULE_TEST_NOW, { limit: 1 })
        )
        expect(limited).toMatchObject({ checked: 1, enqueued: 1 })
        expect(calls).toHaveLength(1)
        const dueNow = new Date(dueSlot.getTime() + 1000)
        const results = await h.run(h.schedules.runDueSchedules(dueNow))
        expect(
            results.find((entry) => entry.scheduleId === schedule.id)
        ).toMatchObject({
            action: 'skip',
        })
        expect(
            h.repo.state.scheduleRuns.find((run) => run.id === running.id)
        ).toMatchObject({ status: 'enqueued', externalStatus: 'active' })
    })
})
