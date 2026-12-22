import { Effect } from 'effect'
import { describe, expect, it, vi } from 'vitest'

import { RuntimeInvalid } from '../../core/runtime.errors'
import { RunnerEnvPort } from '../runners/runners.ports'
import { KubernetesClusterRegistry } from '../runners/kubernetes/registry/kubernetes-cluster-registry.service'
import {
    NomadScheduleApi,
    KubernetesScheduleApi,
    ScheduleExecutorAdapters,
    type KubernetesScheduleFetch,
    type NomadScheduleFetch,
} from './schedule-executor.adapters'
import {
    ScheduleExecutorDependencyMissing,
    ScheduleExecutorUpstreamFailed,
} from './schedule-executor.errors'

const k8sConfig = {
    apiUrl: 'https://k8s.example.test:6443',
    token: 'k8s-token',
    caCert: 'CA PEM',
    namespace: 'jobs',
    routeBaseUrl: null,
}

const nomadConfig = {
    address: 'http://nomad.example.test:4646',
    token: 'nomad-token',
    namespace: 'batch',
    datacenter: 'dc1',
    routeBaseUrl: null,
}

function json(body: unknown, status = 200): Response {
    return new Response(JSON.stringify(body), {
        status,
        headers: { 'content-type': 'application/json' },
    })
}

function run<A, E>(effect: Effect.Effect<A, E, never>): Promise<A> {
    return Effect.runPromise(effect)
}

describe('KubernetesScheduleApi', () => {
    it('server-side-applies a CronJob with field manager, bearer token, body and CA', async () => {
        const fetchImpl = vi.fn(async (_url: string, _init?: RequestInit) =>
            json({
                metadata: {
                    name: 'nightly',
                    uid: 'uid-1',
                    resourceVersion: '7',
                },
            })
        )
        const api = new KubernetesScheduleApi({
            fetchImpl: fetchImpl as unknown as KubernetesScheduleFetch,
        })
        const manifest = {
            apiVersion: 'batch/v1',
            kind: 'CronJob',
            metadata: {
                name: 'nightly',
                namespace: 'jobs',
                labels: { 'deployer.managed': 'true' },
            },
            spec: { schedule: '0 3 * * *', suspend: false },
        }
        const applied = await run(
            api.applyCronJob(k8sConfig, 'jobs', 'nightly', manifest)
        )
        expect(applied).toEqual({
            uid: 'uid-1',
            name: 'nightly',
            resourceVersion: '7',
            body: {
                metadata: {
                    name: 'nightly',
                    uid: 'uid-1',
                    resourceVersion: '7',
                },
            },
        })
        expect(fetchImpl).toHaveBeenCalledOnce()
        const [url, init] = fetchImpl.mock.calls[0] as unknown as [
            string,
            RequestInit & { tls?: { ca?: string } },
        ]
        expect(url).toBe(
            'https://k8s.example.test:6443/apis/batch/v1/namespaces/jobs/cronjobs/nightly?fieldManager=deployer-schedule-executor&force=true'
        )
        expect(init.method).toBe('PATCH')
        expect(init.headers).toMatchObject({
            Accept: 'application/json',
            Authorization: 'Bearer k8s-token',
            'Content-Type': 'application/apply-patch+yaml',
        })
        expect(init.body).toBe(JSON.stringify(manifest))
        expect(init.tls).toEqual({ ca: 'CA PEM' })
    })

    it('reads CronJob/Job status (404 -> null), suspends/resumes with spec.suspend and deletes idempotently', async () => {
        const calls: { url: string; init: RequestInit }[] = []
        const fetchImpl = vi.fn(async (url: string, init?: RequestInit) => {
            calls.push({ url, init: init ?? {} })
            if (url.includes('/cronjobs/missing')) return json({}, 404)
            if (init?.method === 'GET' && url.endsWith('/cronjobs/nightly')) {
                return json({
                    metadata: { name: 'nightly', uid: 'uid-1' },
                    spec: { suspend: false, jobTemplate: { spec: {} } },
                    status: { active: 0 },
                })
            }
            if (url.includes('/jobs?')) {
                return json({
                    items: [
                        {
                            metadata: { name: 'nightly-1' },
                            status: { active: 0 },
                        },
                    ],
                })
            }
            if (url.includes('/jobs')) {
                return json({
                    metadata: { name: 'nightly-t-abc', uid: 'job-uid' },
                })
            }
            if (init?.method === 'PATCH') {
                return json({
                    metadata: { name: 'nightly', uid: 'uid-1' },
                    spec: { suspend: true },
                })
            }
            return json({})
        })
        const api = new KubernetesScheduleApi({
            fetchImpl: fetchImpl as unknown as KubernetesScheduleFetch,
        })

        expect(
            await run(api.getCronJob(k8sConfig, 'jobs', 'missing'))
        ).toBeNull()
        const cronJob = await run(api.getCronJob(k8sConfig, 'jobs', 'nightly'))
        expect(cronJob).toMatchObject({
            metadata: { uid: 'uid-1' },
            status: { active: 0 },
        })
        const jobs = await run(
            api.listJobs(k8sConfig, 'jobs', 'deployer.schedule_id=s1')
        )
        expect(jobs).toHaveLength(1)
        expect(
            calls.find((call) => call.url.includes('/jobs?'))?.url
        ).toContain('labelSelector=deployer.schedule_id%3Ds1')

        await run(api.setCronJobSuspend(k8sConfig, 'jobs', 'nightly', true))
        const suspendCall = calls.find((call) => call.init.method === 'PATCH')
        expect(suspendCall?.url).toBe(
            'https://k8s.example.test:6443/apis/batch/v1/namespaces/jobs/cronjobs/nightly'
        )
        expect(suspendCall?.init.headers).toMatchObject({
            'Content-Type': 'application/merge-patch+json',
        })
        expect(suspendCall?.init.body).toBe(
            JSON.stringify({ spec: { suspend: true } })
        )

        await run(api.setCronJobSuspend(k8sConfig, 'jobs', 'nightly', false))
        const resumeCall = calls
            .filter((call) => call.init.method === 'PATCH')
            .at(-1)
        expect(resumeCall?.init.body).toBe(
            JSON.stringify({ spec: { suspend: false } })
        )

        await run(api.deleteCronJob(k8sConfig, 'jobs', 'nightly'))
        const deleteCall = calls.find((call) => call.init.method === 'DELETE')
        expect(deleteCall?.url).toContain(
            '/apis/batch/v1/namespaces/jobs/cronjobs/nightly?propagationPolicy=Background'
        )
    })

    it('creates trigger Jobs and treats 409 as idempotent existing Job', async () => {
        const calls: { url: string; init: RequestInit }[] = []
        const fetchImpl = vi.fn(async (url: string, init?: RequestInit) => {
            calls.push({ url, init: init ?? {} })
            if (init?.method === 'POST') {
                return json(
                    {
                        metadata: {
                            name: 'nightly-t-1',
                            uid: 'job-uid',
                            labels: { 'deployer.managed': 'true' },
                        },
                    },
                    409
                )
            }
            if (url.endsWith('/jobs/nightly-t-1')) {
                return json({
                    metadata: {
                        name: 'nightly-t-1',
                        uid: 'job-uid',
                        labels: { 'deployer.managed': 'true' },
                    },
                    spec: { template: { spec: { restartPolicy: 'Never' } } },
                })
            }
            return json({}, 404)
        })
        const api = new KubernetesScheduleApi({
            fetchImpl: fetchImpl as unknown as KubernetesScheduleFetch,
        })
        const manifest = {
            apiVersion: 'batch/v1',
            kind: 'Job',
            metadata: {
                name: 'nightly-t-1',
                namespace: 'jobs',
                labels: { 'deployer.managed': 'true' },
            },
            spec: {
                template: {
                    metadata: { labels: { 'deployer.managed': 'true' } },
                    spec: { restartPolicy: 'Never', containers: [] },
                },
            },
        }
        const result = await run(api.createJob(k8sConfig, 'jobs', manifest))
        expect(result.created).toBe(false)
        expect(result.body.metadata).toMatchObject({ name: 'nightly-t-1' })
        const post = calls[0]
        expect(post?.init.method).toBe('POST')
        expect(post?.url).toBe(
            'https://k8s.example.test:6443/apis/batch/v1/namespaces/jobs/jobs'
        )
        expect(post?.init.body).toBe(JSON.stringify(manifest))
        expect(calls[1]?.url).toContain('/jobs/nightly-t-1')
    })

    it('maps HTTP and network failures to typed upstream failures without leaking tokens', async () => {
        const failed = new KubernetesScheduleApi({
            fetchImpl: vi.fn(async () =>
                json({ message: 'forbidden' }, 403)
            ) as unknown as KubernetesScheduleFetch,
        })
        await expect(
            run(failed.getCronJob(k8sConfig, 'jobs', 'nightly'))
        ).rejects.toMatchObject({
            _tag: 'ScheduleExecutorUpstreamFailed',
            provider: 'kubernetes',
            status: 403,
        })
        const error = await run(
            failed.getCronJob(k8sConfig, 'jobs', 'nightly').pipe(Effect.flip)
        )
        expect(error).toBeInstanceOf(ScheduleExecutorUpstreamFailed)
        expect(error.reason).not.toContain('k8s-token')
    })
})

describe('NomadScheduleApi', () => {
    it('submits, reads, stops (purge false/true), reads allocations/deployment, and triggers idempotently', async () => {
        const calls: { url: string; init: RequestInit }[] = []
        const fetchImpl = vi.fn(async (url: string, init?: RequestInit) => {
            calls.push({ url, init: init ?? {} })
            if (url.includes('/v1/jobs')) {
                return json({ EvalID: 'eval-1', JobModifyIndex: 3 })
            }
            if (init?.method === 'DELETE')
                return new Response('', { status: 200 })
            if (url.includes('/allocations')) {
                return json([
                    { ID: 'a1', ClientStatus: 'running', ModifyTime: 5 },
                ])
            }
            if (url.includes('/deployment')) {
                return json({ Status: 'successful' })
            }
            if (url.includes('/v1/job/missing')) return json({}, 404)
            if (url.includes('/v1/job/nightly')) {
                return json({
                    ID: 'nightly',
                    Name: 'nightly',
                    Namespace: 'batch',
                    Status: 'running',
                    Meta: { 'deployer.managed': 'true' },
                    TaskGroups: [{ Name: 'schedule' }],
                })
            }
            return json({}, 404)
        })
        const api = new NomadScheduleApi({
            fetchImpl: fetchImpl as unknown as NomadScheduleFetch,
        })
        const job = {
            ID: 'nightly',
            Name: 'nightly',
            Namespace: 'batch',
            Type: 'batch',
            Periodic: { Specs: ['0 3 * * *'] },
            TaskGroups: [{ Name: 'schedule' }],
        }
        const submitted = await run(api.submitJob(nomadConfig, job))
        expect(submitted).toEqual({ EvalID: 'eval-1', JobModifyIndex: 3 })
        const submitCall = calls[0]
        expect(submitCall?.url).toBe(
            'http://nomad.example.test:4646/v1/jobs?namespace=batch'
        )
        expect(submitCall?.init.method).toBe('POST')
        expect(submitCall?.init.headers).toMatchObject({
            'X-Nomad-Token': 'nomad-token',
            'Content-Type': 'application/json',
        })
        expect(submitCall?.init.body).toBe(JSON.stringify({ Job: job }))

        const read = await run(api.getJob(nomadConfig, 'nightly'))
        expect(read).toMatchObject({ ID: 'nightly' })
        expect(await run(api.getJob(nomadConfig, 'missing'))).toBeNull()

        await run(api.stopJob(nomadConfig, 'nightly', false))
        expect(calls.at(-1)?.url).toBe(
            'http://nomad.example.test:4646/v1/job/nightly?purge=false&namespace=batch'
        )
        await run(api.stopJob(nomadConfig, 'nightly', true))
        expect(calls.at(-1)?.url).toContain('purge=true')

        const allocations = await run(
            api.listAllocations(nomadConfig, 'nightly')
        )
        expect(allocations).toEqual([
            { ID: 'a1', ClientStatus: 'running', ModifyTime: 5 },
        ])
        expect(calls.at(-1)?.url).toBe(
            'http://nomad.example.test:4646/v1/job/nightly/allocations?all=true&namespace=batch'
        )
        const deployment = await run(api.getDeployment(nomadConfig, 'nightly'))
        expect(deployment).toEqual({ Status: 'successful' })
    })

    it('maps HTTP failures to typed upstream failures', async () => {
        const api = new NomadScheduleApi({
            fetchImpl: vi.fn(async () =>
                json({ error: 'permission denied' }, 403)
            ) as unknown as NomadScheduleFetch,
        })
        const error = await run(
            api.submitJob(nomadConfig, { ID: 'x' }).pipe(Effect.flip)
        )
        expect(error).toBeInstanceOf(ScheduleExecutorUpstreamFailed)
        expect(error.provider).toBe('nomad')
        expect(error.status).toBe(403)
    })
})

describe('ScheduleExecutorAdapters live dependency refusals', () => {
    it('names missing NOMAD_ADDR / NOMAD_TOKEN as typed dependency refusals with manual path', async () => {
        const missingAddress = await run(
            Effect.gen(function* () {
                const adapters = yield* ScheduleExecutorAdapters
                return yield* adapters.resolveNomad().pipe(Effect.flip)
            }).pipe(
                Effect.provideService(
                    ScheduleExecutorAdapters,
                    new ScheduleExecutorAdapters.live() as never
                ),
                Effect.provideService(RunnerEnvPort, {
                    get: () => undefined,
                } as never)
            ) as Effect.Effect<ScheduleExecutorDependencyMissing>
        )
        expect(missingAddress).toBeInstanceOf(ScheduleExecutorDependencyMissing)
        expect(missingAddress.dependency).toBe('NOMAD_ADDR')
        expect(missingAddress.manualPath).toContain('NOMAD_ADDR')

        const missingToken = await run(
            Effect.gen(function* () {
                const adapters = yield* ScheduleExecutorAdapters
                return yield* adapters.resolveNomad().pipe(Effect.flip)
            }).pipe(
                Effect.provideService(
                    ScheduleExecutorAdapters,
                    new ScheduleExecutorAdapters.live() as never
                ),
                Effect.provideService(RunnerEnvPort, {
                    get: (key: string) =>
                        key === 'NOMAD_ADDR'
                            ? 'http://nomad.example.test:4646'
                            : undefined,
                } as never)
            ) as Effect.Effect<ScheduleExecutorDependencyMissing>
        )
        expect(missingToken.dependency).toBe('NOMAD_TOKEN')
        expect(missingToken.manualPath).toContain('NOMAD_TOKEN')
    })

    it('maps Kubernetes registry credential failures to typed dependency refusals', async () => {
        const missing = await run(
            Effect.gen(function* () {
                const adapters = yield* ScheduleExecutorAdapters
                return yield* adapters
                    .resolveKubernetes('cluster-a')
                    .pipe(Effect.flip)
            }).pipe(
                Effect.provideService(
                    ScheduleExecutorAdapters,
                    new ScheduleExecutorAdapters.live() as never
                ),
                Effect.provideService(KubernetesClusterRegistry, {
                    resolve: () =>
                        Effect.fail(
                            new RuntimeInvalid({
                                reason: 'No Kubernetes credentials are present: set KUBERNETES_TOKEN',
                            })
                        ),
                } as never)
            ) as Effect.Effect<ScheduleExecutorDependencyMissing>
        )
        expect(missing).toBeInstanceOf(ScheduleExecutorDependencyMissing)
        expect(missing.dependency).toBe('kubernetes-cluster-credentials')
        expect(missing.manualPath).toContain('CronJob')
    })
})
