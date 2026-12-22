import { Effect, Result } from 'effect'
import { describe, expect, it } from 'vitest'

import { KubernetesManagedDatabaseAdapter } from './kubernetes-managed-database.adapter'
import {
    ManagedDatabaseRuntimeDependencyError,
    ManagedDatabaseRuntimeRefusedError,
    ManagedDatabaseRuntimeUpstreamError,
} from './managed-database-non-docker.errors'
import {
    managedDatabaseOwnershipLabels,
    managedDatabaseRuntimeExternalName,
    type ManagedDatabaseNonDockerDatabase,
} from './managed-database-non-docker.rules'
import { NomadManagedDatabaseAdapter } from './nomad-managed-database.adapter'

const DB_ID = '66666666-6666-4666-8666-666666666666'

const database: ManagedDatabaseNonDockerDatabase = {
    id: DB_ID,
    organizationId: 'org_abc',
    projectId: '33333333-3333-4333-8333-333333333333',
    serviceId: '11111111-1111-4111-8111-111111111111',
    name: 'shop-db',
    engine: 'postgres',
    image: 'postgres:16-alpine',
    port: 5432,
    databaseName: 'shop',
    username: 'app',
    password: 'SUPER-SECRET',
    status: 'running',
    volumeName: 'deployer-db-1111111111111111',
    metadata: null,
}

const labels = managedDatabaseOwnershipLabels({
    organizationId: database.organizationId,
    projectId: database.projectId,
    serviceId: database.serviceId,
    managedDatabaseId: database.id,
})

type Call = {
    readonly url: string
    readonly method: string
    readonly headers: Record<string, string>
    readonly body: unknown
}

function response(status: number, body?: unknown): Response {
    return new Response(body === undefined ? '' : JSON.stringify(body), {
        status,
        headers: { 'content-type': 'application/json' },
    })
}

async function runResult<A, E>(
    effect: Effect.Effect<A, E>
): Promise<Result.Result<A, E>> {
    return Effect.runPromise(Effect.result(effect))
}

describe('KubernetesManagedDatabaseAdapter', () => {
    const baseOptions = {
        apiUrl: 'https://k8s.test',
        token: 'token-1',
        namespace: 'prod',
        storageClass: 'fast-ssd',
        env: {},
    }

    it('server-side applies Secret, Service, PVC and StatefulSet over injectable fetch', async () => {
        const calls: Call[] = []
        const fetchImpl = (
            url: string,
            init?: RequestInit
        ): Promise<Response> => {
            calls.push({
                url,
                method: init?.method ?? 'GET',
                headers: (init?.headers ?? {}) as Record<string, string>,
                body:
                    typeof init?.body === 'string'
                        ? (JSON.parse(init.body) as unknown)
                        : init?.body,
            })
            if (url.includes('/statefulsets/')) {
                return Promise.resolve(
                    response(200, {
                        metadata: {
                            name: managedDatabaseRuntimeExternalName(DB_ID),
                            uid: 'uid-1',
                            generation: 3,
                            namespace: 'prod',
                            labels,
                        },
                        status: {
                            readyReplicas: 1,
                            updatedReplicas: 1,
                            observedGeneration: 3,
                            currentRevision: 'r1',
                            updateRevision: 'r1',
                        },
                    })
                )
            }
            return Promise.resolve(response(200, { metadata: { labels } }))
        }
        const adapter = new KubernetesManagedDatabaseAdapter({
            ...baseOptions,
            fetchImpl,
        })
        const result = await Effect.runPromise(
            adapter.provision({ database, requestedNamespace: 'prod' })
        )
        expect(result).toMatchObject({
            provider: 'kubernetes',
            namespace: 'prod',
            externalName: managedDatabaseRuntimeExternalName(DB_ID),
            externalUid: 'uid-1',
            externalGeneration: 3,
            externalVolumeName: `${managedDatabaseRuntimeExternalName(DB_ID)}-data`,
            status: 'active',
        })
        expect(result.specHash).toMatch(/^[0-9a-f]{64}$/)
        expect(JSON.stringify(result)).not.toContain('SUPER-SECRET')
        expect(calls).toHaveLength(4)
        expect(calls.map((call) => call.method)).toEqual([
            'PATCH',
            'PATCH',
            'PATCH',
            'PATCH',
        ])
        expect(calls[0]?.url).toContain(
            `/api/v1/namespaces/prod/secrets/${managedDatabaseRuntimeExternalName(DB_ID)}-credentials?fieldManager=deployer-managed-database&force=true`
        )
        expect(calls[0]?.headers['Content-Type']).toBe(
            'application/apply-patch+yaml'
        )
        expect(calls[0]?.headers.Authorization).toBe('Bearer token-1')
        expect(calls[1]?.url).toContain('/services/')
        expect(calls[2]?.url).toContain('/persistentvolumeclaims/')
        expect(calls[3]?.url).toContain(
            `/apis/apps/v1/namespaces/prod/statefulsets/${managedDatabaseRuntimeExternalName(DB_ID)}`
        )
        calls.length = 0
        const updated = await Effect.runPromise(
            adapter.update({ database, requestedNamespace: 'prod' })
        )
        expect(updated.status).toBe('active')
        expect(calls).toHaveLength(4)
        expect(calls.every((call) => call.method === 'PATCH')).toBe(true)
    })

    it('refuses missing configuration with named dependencies and kubectl manual path', async () => {
        const noUrl = new KubernetesManagedDatabaseAdapter({
            env: {},
            fetchImpl: () => Promise.resolve(response(500)),
        })
        const missingUrl = await runResult(noUrl.provision({ database }))
        expect(Result.isFailure(missingUrl)).toBe(true)
        if (Result.isFailure(missingUrl)) {
            expect(missingUrl.failure).toBeInstanceOf(
                ManagedDatabaseRuntimeDependencyError
            )
            expect(missingUrl.failure).toMatchObject({
                code: 'managed_db_runtime_unavailable',
                dependency: 'KUBERNETES_API_URL',
            })
            expect(
                (missingUrl.failure as ManagedDatabaseRuntimeDependencyError)
                    .manualPath
            ).toContain('kubectl')
        }
        const noToken = new KubernetesManagedDatabaseAdapter({
            ...baseOptions,
            token: '',
            env: {},
            fetchImpl: () => Promise.resolve(response(500)),
        })
        const missingToken = await runResult(noToken.provision({ database }))
        expect(Result.isFailure(missingToken)).toBe(true)
        if (Result.isFailure(missingToken)) {
            expect(missingToken.failure).toMatchObject({
                dependency: 'KUBERNETES_TOKEN',
            })
        }
        const noStorage = new KubernetesManagedDatabaseAdapter({
            ...baseOptions,
            storageClass: '',
            env: {},
            fetchImpl: () => Promise.resolve(response(500)),
        })
        const missingStorage = await runResult(
            noStorage.provision({ database })
        )
        expect(Result.isFailure(missingStorage)).toBe(true)
        if (Result.isFailure(missingStorage)) {
            expect(missingStorage.failure).toMatchObject({
                dependency: 'kubernetes-storage-class',
            })
        }
        const noCluster = new KubernetesManagedDatabaseAdapter({
            ...baseOptions,
            env: {},
            fetchImpl: () => Promise.resolve(response(500)),
        })
        const missingCluster = await runResult(
            noCluster.provision({ database, clusterId: 'cluster-a' })
        )
        expect(Result.isFailure(missingCluster)).toBe(true)
        if (Result.isFailure(missingCluster)) {
            expect(missingCluster.failure).toMatchObject({
                dependency: 'kubernetes-cluster',
            })
        }
    })

    it('refuses namespace mismatch and ownership conflicts on 409', async () => {
        const adapter = new KubernetesManagedDatabaseAdapter({
            ...baseOptions,
            fetchImpl: () => Promise.resolve(response(500)),
        })
        const mismatch = await runResult(
            adapter.provision({ database, requestedNamespace: 'staging' })
        )
        expect(Result.isFailure(mismatch)).toBe(true)
        if (Result.isFailure(mismatch)) {
            expect(mismatch.failure).toBeInstanceOf(
                ManagedDatabaseRuntimeRefusedError
            )
            expect(mismatch.failure).toMatchObject({
                code: 'namespace_not_allowed',
            })
        }
        const conflictFetch = (
            url: string,
            init?: RequestInit
        ): Promise<Response> => {
            if (url.includes('/statefulsets/')) {
                if (init?.method === 'PATCH')
                    return Promise.resolve(response(409, {}))
                return Promise.resolve(
                    response(200, {
                        metadata: { name: 'other', labels: {} },
                    })
                )
            }
            return Promise.resolve(response(200, { metadata: { labels } }))
        }
        const conflictAdapter = new KubernetesManagedDatabaseAdapter({
            ...baseOptions,
            fetchImpl: conflictFetch,
        })
        const conflict = await runResult(
            conflictAdapter.provision({ database })
        )
        expect(Result.isFailure(conflict)).toBe(true)
        if (Result.isFailure(conflict)) {
            expect(conflict.failure).toMatchObject({
                code: 'ownership_conflict',
            })
        }
    })

    it('observes truthful status and deletes with UID preconditions', async () => {
        const calls: Call[] = []
        let statefulSetMode: 'active' | 'missing' = 'active'
        const fetchImpl = (
            url: string,
            init?: RequestInit
        ): Promise<Response> => {
            calls.push({
                url,
                method: init?.method ?? 'GET',
                headers: (init?.headers ?? {}) as Record<string, string>,
                body:
                    typeof init?.body === 'string'
                        ? (JSON.parse(init.body) as unknown)
                        : init?.body,
            })
            const method = init?.method ?? 'GET'
            if (url.includes('/statefulsets/')) {
                if (method === 'GET') {
                    if (statefulSetMode === 'missing')
                        return Promise.resolve(response(404))
                    return Promise.resolve(
                        response(200, {
                            metadata: {
                                name: managedDatabaseRuntimeExternalName(
                                    DB_ID
                                ),
                                uid: 'uid-ss',
                                labels,
                            },
                            status: { readyReplicas: 0 },
                        })
                    )
                }
                return Promise.resolve(response(200, {}))
            }
            if (method === 'GET')
                return Promise.resolve(
                    response(200, { metadata: { uid: 'uid-x', labels } })
                )
            return Promise.resolve(response(200, {}))
        }
        const adapter = new KubernetesManagedDatabaseAdapter({
            ...baseOptions,
            fetchImpl,
        })
        const observed = await Effect.runPromise(adapter.observe({ database }))
        expect(observed.status).toBe('pending')
        expect(observed.externalUid).toBe('uid-ss')

        calls.length = 0
        const removed = await Effect.runPromise(
            adapter.remove({ database, externalUid: 'uid-ss' })
        )
        expect(removed).toEqual({ deleted: true, externalUid: 'uid-ss' })
        const deletes = calls.filter((call) => call.method === 'DELETE')
        expect(deletes).toHaveLength(4)
        expect(deletes[0]?.url).toContain('propagationPolicy=Background')
        expect(deletes[0]?.body).toMatchObject({
            kind: 'StatefulSet',
            propagationPolicy: 'Background',
            preconditions: { uid: 'uid-ss' },
        })

        statefulSetMode = 'missing'
        const fetchMissing = (
            url: string,
            init?: RequestInit
        ): Promise<Response> => {
            if ((init?.method ?? 'GET') === 'GET')
                return Promise.resolve(response(404))
            return Promise.resolve(response(200, {}))
        }
        const missingAdapter = new KubernetesManagedDatabaseAdapter({
            ...baseOptions,
            fetchImpl: fetchMissing,
        })
        const missing = await Effect.runPromise(
            missingAdapter.observe({ database })
        )
        expect(missing.status).toBe('unknown')
        const idempotentDelete = await Effect.runPromise(
            missingAdapter.remove({ database })
        )
        expect(idempotentDelete).toEqual({
            deleted: true,
            externalUid: null,
        })
    })

    it('maps upstream HTTP failures to typed upstream errors', async () => {
        const adapter = new KubernetesManagedDatabaseAdapter({
            ...baseOptions,
            fetchImpl: () => Promise.resolve(response(500, { message: 'boom' })),
        })
        const result = await runResult(adapter.provision({ database }))
        expect(Result.isFailure(result)).toBe(true)
        if (Result.isFailure(result)) {
            expect(result.failure).toBeInstanceOf(
                ManagedDatabaseRuntimeUpstreamError
            )
            expect(result.failure).toMatchObject({
                code: 'upstream_failed',
                provider: 'kubernetes',
                status: 500,
            })
        }
    })
})

describe('NomadManagedDatabaseAdapter', () => {
    const baseOptions = {
        address: 'http://nomad.test:4646',
        token: 'nomad-token',
        namespace: 'prod',
        hostVolume: 'db-data',
        env: {},
    }

    it('submits, observes and stops a Nomad job without leaking the password', async () => {
        const calls: Call[] = []
        let job: Record<string, unknown> | null = null
        const fetchImpl = (
            url: string,
            init?: RequestInit
        ): Promise<Response> => {
            const method = init?.method ?? 'GET'
            const parsedBody =
                typeof init?.body === 'string'
                    ? (JSON.parse(init.body) as Record<string, unknown>)
                    : undefined
            calls.push({
                url,
                method,
                headers: (init?.headers ?? {}) as Record<string, string>,
                body: parsedBody,
            })
            if (url.includes('/allocations')) {
                return Promise.resolve(
                    response(200, [
                        {
                            ID: 'alloc-1',
                            ClientStatus: 'running',
                            DesiredStatus: 'run',
                            ModifyTime: 2,
                        },
                    ])
                )
            }
            if (url.includes('/v1/jobs') && method === 'POST') {
                job = parsedBody?.Job as Record<string, unknown>
                return Promise.resolve(response(200, { EvalID: 'eval-1' }))
            }
            if (url.includes('/v1/job/') && method === 'GET') {
                return Promise.resolve(
                    job === null
                        ? response(404)
                        : response(200, {
                              ...job,
                              Status: 'running',
                              ModifyIndex: 9,
                          })
                )
            }
            if (url.includes('/v1/job/') && method === 'DELETE') {
                job = null
                return Promise.resolve(response(200, {}))
            }
            return Promise.resolve(response(404))
        }
        const adapter = new NomadManagedDatabaseAdapter({
            ...baseOptions,
            fetchImpl,
        })
        const provided = await Effect.runPromise(
            adapter.provision({ database, requestedNamespace: 'prod' })
        )
        expect(provided).toMatchObject({
            provider: 'nomad',
            namespace: 'prod',
            externalName: managedDatabaseRuntimeExternalName(DB_ID),
            externalUid: '9',
            externalGeneration: 9,
            externalVolumeName: 'db-data',
            status: 'active',
        })
        expect(JSON.stringify(provided)).not.toContain('SUPER-SECRET')
        const submit = calls.find((call) => call.method === 'POST')
        expect(submit?.url).toContain('http://nomad.test:4646/v1/jobs')
        expect(submit?.headers['X-Nomad-Token']).toBe('nomad-token')
        expect(JSON.stringify(submit?.body)).toContain('SUPER-SECRET')
        expect(JSON.stringify(submit?.body)).toContain('db-data')

        const observed = await Effect.runPromise(adapter.observe({ database }))
        expect(observed.status).toBe('active')
        const removed = await Effect.runPromise(adapter.remove({ database }))
        expect(removed).toEqual({ deleted: true, externalUid: '9' })
        const deleteCall = calls.find((call) => call.method === 'DELETE')
        expect(deleteCall?.url).toBe(
            `http://nomad.test:4646/v1/job/${managedDatabaseRuntimeExternalName(DB_ID)}?purge=true&namespace=prod`
        )
    })

    it('refuses ownership conflict, namespace mismatch and missing config', async () => {
        const conflictAdapter = new NomadManagedDatabaseAdapter({
            ...baseOptions,
            fetchImpl: () =>
                Promise.resolve(
                    response(200, { ID: 'x', Meta: { owner: 'other' } })
                ),
        })
        const conflict = await runResult(
            conflictAdapter.provision({ database })
        )
        expect(Result.isFailure(conflict)).toBe(true)
        if (Result.isFailure(conflict)) {
            expect(conflict.failure).toMatchObject({
                code: 'ownership_conflict',
            })
        }
        const mismatch = await runResult(
            conflictAdapter.provision({
                database,
                requestedNamespace: 'staging',
            })
        )
        expect(Result.isFailure(mismatch)).toBe(true)
        if (Result.isFailure(mismatch)) {
            expect(mismatch.failure).toMatchObject({
                code: 'namespace_not_allowed',
            })
        }
        const noAddr = new NomadManagedDatabaseAdapter({
            env: {},
            fetchImpl: () => Promise.resolve(response(500)),
        })
        const missingAddr = await runResult(noAddr.provision({ database }))
        expect(Result.isFailure(missingAddr)).toBe(true)
        if (Result.isFailure(missingAddr)) {
            expect(missingAddr.failure).toMatchObject({
                code: 'managed_db_runtime_unavailable',
                dependency: 'NOMAD_ADDR',
            })
        }
        const noToken = new NomadManagedDatabaseAdapter({
            ...baseOptions,
            token: '',
            env: {},
            fetchImpl: () => Promise.resolve(response(500)),
        })
        const missingToken = await runResult(noToken.provision({ database }))
        expect(Result.isFailure(missingToken)).toBe(true)
        if (Result.isFailure(missingToken)) {
            expect(missingToken.failure).toMatchObject({
                dependency: 'NOMAD_TOKEN',
            })
        }
        const noVolume = new NomadManagedDatabaseAdapter({
            ...baseOptions,
            hostVolume: '',
            env: {},
            fetchImpl: () => Promise.resolve(response(500)),
        })
        const missingVolume = await runResult(noVolume.provision({ database }))
        expect(Result.isFailure(missingVolume)).toBe(true)
        if (Result.isFailure(missingVolume)) {
            expect(missingVolume.failure).toMatchObject({
                dependency: 'nomad-host-volume',
            })
        }
    })
})
