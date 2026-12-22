import { describe, expect, it, vi } from 'vitest'

import { run } from '../../testing'

import { NomadApiClient } from './nomad-api-client'
import {
    resolveNomadClusterConfig,
    type NomadEnvKey,
} from '../nomad-cluster-config'

function envOf(values: Partial<Record<NomadEnvKey, string>>) {
    return {
        get: (key: NomadEnvKey) => values[key],
    }
}

function json(body: unknown, status = 200): Response {
    return new Response(JSON.stringify(body), {
        status,
        headers: { 'content-type': 'application/json' },
    })
}

describe('resolveNomadClusterConfig', () => {
    it('reads NOMAD_ADDR, the token, the namespace and the route base', async () => {
        const config = await run(
            resolveNomadClusterConfig({
                env: envOf({
                    NOMAD_ADDR: 'http://nomad.service.consul:4646/',
                    NOMAD_TOKEN: 'token',
                    NOMAD_NAMESPACE: 'prod',
                    NOMAD_DATACENTER: 'eu',
                    NOMAD_ROUTE_BASE_URL: 'https://nomad-apps.example.com/',
                }),
            })
        )
        expect(config).toEqual({
            address: 'http://nomad.service.consul:4646',
            token: 'token',
            namespace: 'prod',
            datacenter: 'eu',
            routeBaseUrl: 'https://nomad-apps.example.com',
        })
    })

    it('lets the saved runner config win over the environment defaults', async () => {
        const config = await run(
            resolveNomadClusterConfig({
                env: envOf({
                    NOMAD_ADDR: 'http://nomad:4646',
                    NOMAD_NAMESPACE: 'from-env',
                    NOMAD_DATACENTER: 'env-dc',
                }),
                namespace: 'from-runner',
                datacenter: 'runner-dc',
            })
        )
        expect(config.namespace).toBe('from-runner')
        expect(config.datacenter).toBe('runner-dc')
    })

    it('fails clearly when Nomad is not configured', async () => {
        await expect(
            run(resolveNomadClusterConfig({ env: envOf({}) }))
        ).rejects.toThrow(/No Nomad configuration/)
    })

    it('refuses an address with credentials', async () => {
        await expect(
            run(
                resolveNomadClusterConfig({
                    env: envOf({ NOMAD_ADDR: 'http://user:pass@nomad:4646' }),
                })
            )
        ).rejects.toThrow(/without credentials/)
    })
})

describe('NomadApiClient', () => {
    const config = {
        address: 'http://nomad:4646',
        token: 'token',
        namespace: 'deployer',
        datacenter: 'dc1',
        routeBaseUrl: null,
    }

    it('submits the job and carries the Nomad token and namespace', async () => {
        const fetchImpl = vi.fn(() =>
            Promise.resolve(json({ EvalID: 'eval-1', JobModifyIndex: 7 }))
        )
        const client = new NomadApiClient({ ...config, fetchImpl })
        const job = { ID: 'web', TaskGroups: [] }

        const response = await run(client.submitJob(job))

        expect(response).toMatchObject({ EvalID: 'eval-1' })
        const [url, init] = fetchImpl.mock.calls[0] as unknown as [
            string,
            RequestInit,
        ]
        expect(url).toBe('http://nomad:4646/v1/jobs?namespace=deployer')
        expect(init.method).toBe('POST')
        expect((init.headers as Record<string, string>)['X-Nomad-Token']).toBe(
            'token'
        )
        expect(init.body).toBe(JSON.stringify({ Job: job }))
    })

    it('reads the latest deployment and returns null when Nomad has none', async () => {
        const fetchImpl = vi.fn(() =>
            Promise.resolve(json({ Status: 'running' }))
        )
        const client = new NomadApiClient({ ...config, fetchImpl })
        await expect(
            run(client.getJobDeployment('web'))
        ).resolves.toMatchObject({ Status: 'running' })

        const notFound = new NomadApiClient({
            ...config,
            fetchImpl: vi.fn(() => Promise.resolve(json({}, 404))),
        })
        await expect(run(notFound.getJobDeployment('web'))).resolves.toBeNull()
    })

    it('parses the allocations array and the node address', async () => {
        const fetchImpl = vi.fn(async (input: string) => {
            await Promise.resolve()
            if (input.includes('/allocations')) {
                return json([
                    { ID: 'alloc-1', ClientStatus: 'running' },
                    { ID: 'alloc-2', ClientStatus: 'failed' },
                ])
            }
            return json({ Address: '10.0.0.10' })
        })
        const client = new NomadApiClient({ ...config, fetchImpl })

        const allocations = await run(client.listJobAllocations('web'))
        const node = await run(client.getNode('node-1'))

        expect(allocations.map((allocation) => allocation.ID)).toEqual([
            'alloc-1',
            'alloc-2',
        ])
        expect(node).toMatchObject({ Address: '10.0.0.10' })
        expect(fetchImpl.mock.calls[0]?.[0]).toBe(
            'http://nomad:4646/v1/job/web/allocations?all=true&namespace=deployer'
        )
    })

    it('reports the Nomad status on a failed call', async () => {
        const client = new NomadApiClient({
            ...config,
            fetchImpl: vi.fn(() =>
                Promise.resolve(json({ message: 'Permission denied' }, 403))
            ),
        })
        await expect(run(client.submitJob({}))).rejects.toThrow(
            /HTTP 403.*Permission denied/
        )
    })
})

describe('NomadApiClient collectors endpoints', () => {
    const config = {
        address: 'http://nomad:4646',
        token: 'token',
        namespace: 'deployer',
        datacenter: 'dc1',
        routeBaseUrl: null,
    }

    it('lists jobs, reads allocation logs with offset/task/stream and bounded text', async () => {
        const urls: string[] = []
        const fetchImpl = vi.fn((input: string) => {
            urls.push(input)
            if (input.includes('/logs')) {
                return Promise.resolve(
                    new Response('2026-12-15T12:00:00Z hello\n', {
                        status: 200,
                    })
                )
            }
            return Promise.resolve(
                json([
                    {
                        ID: 'web',
                        Name: 'web',
                        Meta: { 'deployer.service_id': 'svc' },
                    },
                ])
            )
        })
        const client = new NomadApiClient({ ...config, fetchImpl })
        const jobs = await run(client.listJobs())
        expect(jobs).toHaveLength(1)
        expect(urls[0]).toBe('http://nomad:4646/v1/jobs?namespace=deployer')

        const logs = await run(
            client.getAllocationLogs('alloc-1', {
                task: 'app',
                logType: 'stderr',
                offset: 42,
                plain: true,
            })
        )
        expect(logs).toContain('hello')
        expect(urls[1]).toBe(
            'http://nomad:4646/v1/client/allocation/alloc-1/logs?task=app&log_type=stderr&offset=42&plain=true&namespace=deployer'
        )
    })

    it('reads allocation stats and /v1/metrics and fails typed on bad responses', async () => {
        const fetchImpl = vi.fn((input: string) => {
            if (input.includes('/stats')) {
                return Promise.resolve(
                    json({
                        ResourceUsage: {
                            Timestamp: 1765800000000000000,
                            CpuStats: { Percent: 12.5 },
                            MemoryStats: { RSS: 1048576 },
                        },
                    })
                )
            }
            return Promise.resolve(json({ Counters: [] }))
        })
        const client = new NomadApiClient({ ...config, fetchImpl })
        await expect(
            run(client.getAllocationStats('alloc-1'))
        ).resolves.toMatchObject({
            ResourceUsage: { CpuStats: { Percent: 12.5 } },
        })
        await expect(run(client.getMetrics())).resolves.toMatchObject({
            Counters: [],
        })
        const failing = new NomadApiClient({
            ...config,
            fetchImpl: vi.fn(() =>
                Promise.resolve(json({ message: 'denied' }, 403))
            ),
        })
        await expect(
            run(failing.getAllocationStats('alloc-1'))
        ).rejects.toThrow(/HTTP 403.*denied/)
        const oversized = new NomadApiClient({
            ...config,
            fetchImpl: vi.fn(() =>
                Promise.resolve(new Response('x'.repeat(64), { status: 200 }))
            ),
        })
        await expect(
            run(oversized.getAllocationLogs('alloc-1', { maxBytes: 8 }))
        ).rejects.toThrow(/exceeded 8 bytes/)
    })
})
