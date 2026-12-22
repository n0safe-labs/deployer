import { Effect } from 'effect'
import { describe, expect, it, vi } from 'vitest'

import { RunnerEnvPort } from '../../../runners/runners.ports'

import { NomadRuntimeDoorAdapter } from './nomad-runtime-door.adapter'
import {
    NOMAD_MANUAL_PATH,
    RuntimeDoorDependencyMissing,
    RuntimeDoorProvisioningRefused,
    RuntimeDoorUpstreamFailed,
} from './runtime-door-provisioning.errors'

function json(body: unknown, status = 200): Response {
    return new Response(JSON.stringify(body), {
        status,
        headers: { 'content-type': 'application/json' },
    })
}

function adapterWith(input: {
    env?: Record<string, string>
    fetchImpl?: (input: string, init?: RequestInit) => Promise<Response>
}) {
    const adapter = new NomadRuntimeDoorAdapter.live({
        ...(input.fetchImpl === undefined
            ? {}
            : { fetchImpl: input.fetchImpl }),
    })
    const env = {
        get: (key: string) => input.env?.[key],
    }
    const runWith = <A, E>(effect: Effect.Effect<A, E, unknown>) =>
        Effect.runPromise(
            effect.pipe(
                Effect.provideService(RunnerEnvPort, env as never)
            ) as Effect.Effect<A, E>
        )
    return { adapter, runWith }
}

describe('NomadRuntimeDoorAdapter config and host volume refusals', () => {
    it('requires NOMAD_ADDR and NOMAD_TOKEN with typed dependency and manual path', async () => {
        const missingAddr = adapterWith({ env: {} })
        const addrFailure = await missingAddr
            .runWith(missingAddr.adapter.resolveConfig())
            .then(
                () => null,
                (caught: unknown) => caught
            )
        expect(addrFailure).toBeInstanceOf(RuntimeDoorDependencyMissing)
        expect(addrFailure).toMatchObject({
            dependency: 'NOMAD_ADDR',
            manualPath: NOMAD_MANUAL_PATH,
        })
        expect(NOMAD_MANUAL_PATH).toContain('NOMAD_TOKEN')

        const missingToken = adapterWith({
            env: { NOMAD_ADDR: 'http://nomad.example.test:4646' },
        })
        const tokenFailure = await missingToken
            .runWith(missingToken.adapter.resolveConfig())
            .then(
                () => null,
                (caught: unknown) => caught
            )
        expect(tokenFailure).toBeInstanceOf(RuntimeDoorDependencyMissing)
        expect(tokenFailure).toMatchObject({
            dependency: 'NOMAD_TOKEN',
            manualPath: NOMAD_MANUAL_PATH,
        })
    })

    it('resolves valid config, binds namespace/datacenter and refuses namespace mismatch', async () => {
        const h = adapterWith({
            env: {
                NOMAD_ADDR: 'http://nomad.example.test:4646/',
                NOMAD_TOKEN: 'nomad-token',
                NOMAD_NAMESPACE: 'batch',
                NOMAD_DATACENTER: 'dc1',
            },
        })
        expect(await h.runWith(h.adapter.resolveConfig())).toEqual({
            address: 'http://nomad.example.test:4646',
            token: 'nomad-token',
            namespace: 'batch',
            datacenter: 'dc1',
        })
        expect(
            await h.runWith(
                h.adapter.resolveConfig({
                    requestedNamespace: 'batch',
                    requestedDatacenter: 'dc2',
                })
            )
        ).toMatchObject({ namespace: 'batch', datacenter: 'dc2' })
        const failure = await h
            .runWith(h.adapter.resolveConfig({ requestedNamespace: 'other' }))
            .then(
                () => null,
                (caught: unknown) => caught
            )
        expect(failure).toBeInstanceOf(RuntimeDoorProvisioningRefused)
        expect(failure).toMatchObject({
            code: 'namespace_not_allowed',
            dependency: 'NOMAD_NAMESPACE',
        })
    })

    it('refuses Nomad host volume provisioning honestly with exact dependency/manual path', async () => {
        const h = adapterWith({
            env: { NOMAD_NAMESPACE: 'batch' },
        })
        const outcome = await h.runWith(h.adapter.runtimeDoorHostVolume())
        expect(outcome).toMatchObject({
            resourceKind: 'host_volume',
            resourceName: 'deployer-runtime',
            namespace: 'batch',
            status: 'refused',
            refusalCode: 'nomad_host_volume_unavailable',
            dependency: 'NOMAD_RUNTIME_HOST_VOLUME',
        })
        expect(outcome.manualPath).toContain('host_volume')
        expect(outcome.specHash).toMatch(/^[0-9a-f]{64}$/)
        const failure = await h
            .runWith(h.adapter.runtimeDoorHostVolume('other'))
            .then(
                () => null,
                (caught: unknown) => caught
            )
        expect(failure).toMatchObject({
            code: 'namespace_not_allowed',
            dependency: 'NOMAD_NAMESPACE',
        })
    })
})

describe('NomadRuntimeDoorAdapter HTTP operations', () => {
    const config = {
        address: 'http://nomad.example.test:4646',
        token: 'nomad-token',
        namespace: 'batch',
        datacenter: 'dc1',
    }

    it('submits jobs with CAS fields, namespace query and auth token', async () => {
        const calls: { url: string; init?: RequestInit }[] = []
        const fetchImpl = vi.fn((url: string, init?: RequestInit) => {
            calls.push({ url, init })
            return Promise.resolve(
                json({ EvalID: 'eval-1', JobModifyIndex: 12 })
            )
        })
        const h = adapterWith({ fetchImpl })
        const submitted = await h.runWith(
            h.adapter.submitJob({
                config,
                job: { ID: 'runtime-job', Name: 'runtime-job' },
                enforceIndex: 5,
            })
        )
        expect(submitted).toEqual({
            evalId: 'eval-1',
            jobModifyIndex: 12,
            body: { EvalID: 'eval-1', JobModifyIndex: 12 },
        })
        expect(calls[0]?.url).toBe(
            'http://nomad.example.test:4646/v1/jobs?namespace=batch'
        )
        expect(calls[0]?.init?.method).toBe('POST')
        expect(calls[0]?.init?.headers).toMatchObject({
            'X-Nomad-Token': 'nomad-token',
            'Content-Type': 'application/json',
        })
        const body = calls[0]?.init?.body
        if (typeof body !== 'string') throw new Error('expected JSON body')
        expect(JSON.parse(body)).toEqual({
            Job: { ID: 'runtime-job', Name: 'runtime-job' },
            EnforceIndex: true,
            JobModifyIndex: 5,
        })
    })

    it('reads/deletes jobs, deployment and allocations and maps HTTP failures', async () => {
        const calls: { url: string; method: string }[] = []
        let mode: 'ok' | '404' | '500' = 'ok'
        const fetchImpl = vi.fn((url: string, init?: RequestInit) => {
            const method = init?.method ?? 'GET'
            calls.push({ url, method })
            if (mode === '404') {
                return Promise.resolve(json({ message: 'not found' }, 404))
            }
            if (mode === '500') {
                return Promise.resolve(
                    json({ message: 'nomad exploded' }, 500)
                )
            }
            if (url.includes('/allocations')) {
                return Promise.resolve(
                    json([
                        { ID: 'alloc-1', ClientStatus: 'running' },
                        { not: 'filtered' } as unknown,
                    ])
                )
            }
            if (url.includes('/deployment')) {
                return Promise.resolve(json({ Status: 'successful' }))
            }
            return Promise.resolve(
                json({ ID: 'runtime-job', Status: 'running' })
            )
        })
        const h = adapterWith({ fetchImpl })
        expect(
            await h.runWith(h.adapter.getJob({ config, jobId: 'runtime-job' }))
        ).toEqual({ ID: 'runtime-job', Status: 'running' })
        expect(
            await h.runWith(
                h.adapter.getJobDeployment({ config, jobId: 'runtime-job' })
            )
        ).toEqual({ Status: 'successful' })
        expect(
            await h.runWith(
                h.adapter.listAllocations({ config, jobId: 'runtime-job' })
            )
        ).toEqual([
            { ID: 'alloc-1', ClientStatus: 'running' },
            { not: 'filtered' },
        ])
        await expect(
            h.runWith(
                h.adapter.deleteJob({
                    config,
                    jobId: 'runtime-job',
                    purge: true,
                })
            )
        ).resolves.toBeUndefined()
        expect(calls[0]?.url).toBe(
            'http://nomad.example.test:4646/v1/job/runtime-job?namespace=batch'
        )
        expect(calls[2]?.url).toBe(
            'http://nomad.example.test:4646/v1/job/runtime-job/allocations?all=true&namespace=batch'
        )
        const deleteCall = calls[calls.length - 1]
        expect(deleteCall?.method).toBe('DELETE')
        expect(deleteCall?.url).toBe(
            'http://nomad.example.test:4646/v1/job/runtime-job?purge=true&namespace=batch'
        )

        mode = '404'
        expect(
            await h.runWith(h.adapter.getJob({ config, jobId: 'missing' }))
        ).toBeNull()
        expect(
            await h.runWith(
                h.adapter.getJobDeployment({ config, jobId: 'missing' })
            )
        ).toBeNull()
        expect(
            await h.runWith(
                h.adapter.listAllocations({ config, jobId: 'missing' })
            )
        ).toEqual([])
        await expect(
            h.runWith(h.adapter.deleteJob({ config, jobId: 'missing' }))
        ).resolves.toBeUndefined()

        mode = '500'
        const failure = await h
            .runWith(
                h.adapter.submitJob({
                    config,
                    job: { ID: 'runtime-job' },
                })
            )
            .then(
                () => null,
                (caught: unknown) => caught
            )
        expect(failure).toBeInstanceOf(RuntimeDoorUpstreamFailed)
        expect(failure).toMatchObject({
            code: 'upstream_failed',
            provider: 'nomad',
            status: 500,
        })
        expect((failure as RuntimeDoorUpstreamFailed).reason).toMatch(
            /HTTP 500.*nomad exploded/
        )
    })
})
