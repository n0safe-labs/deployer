import { Context, Effect, Result } from 'effect'
import { describe, expect, it } from 'vitest'

import {
    ManagedDatabaseNotFoundError,
    ManagedDatabaseRuntimeDependencyError,
    ManagedDatabaseRuntimeIdempotencyConflictError,
    ManagedDatabaseRuntimeRefusedError,
    ManagedDatabaseRuntimeUpstreamError,
    ManagedDatabaseRuntimeValidationError,
} from './managed-database-non-docker.errors'
import {
    ManagedDatabaseNonDockerRepository,
    ManagedDatabaseNonDockerSourcePort,
    type ManagedDatabaseNonDockerRepositoryShape,
    type ManagedDatabaseRuntimeOperationRecord,
    type ManagedDatabaseRuntimeResourceRecord,
} from './managed-database-non-docker.repository'
import { ManagedDatabaseNonDockerLifecycleService } from './managed-database-non-docker.service'

import type {
    ManagedDatabaseNonDockerDatabase,
    ManagedDatabaseRuntimeAdapter,
    ManagedDatabaseRuntimeApplyResult,
} from './managed-database-non-docker.rules'

const NOW = new Date('2026-01-05T00:00:00.000Z')
const ORG_ID = '44444444-4444-4444-8444-444444444444'
const DB_ID = '66666666-6666-4666-8666-666666666666'
const OTHER_ORG = '99999999-9999-4999-8999-999999999999'

const database: ManagedDatabaseNonDockerDatabase = {
    id: DB_ID,
    organizationId: ORG_ID,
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

const baseResult = (
    overrides: Partial<ManagedDatabaseRuntimeApplyResult> = {}
): ManagedDatabaseRuntimeApplyResult => ({
    provider: 'kubernetes',
    clusterId: null,
    namespace: 'default',
    externalName: 'deployer-db-6666666666664666',
    externalUid: 'uid-1',
    externalGeneration: 1,
    externalVolumeName: 'deployer-db-6666666666664666-data',
    status: 'active',
    specHash: 'a'.repeat(64),
    error: null,
    detail: {},
    ...overrides,
})

class FakeRepository implements ManagedDatabaseNonDockerRepositoryShape {
    operations = new Map<string, ManagedDatabaseRuntimeOperationRecord>()
    resources = new Map<string, ManagedDatabaseRuntimeResourceRecord>()
    events: string[] = []
    private sequence = 0

    private opKey(input: {
        organizationId: string
        managedDatabaseId: string
        provider: string
        idempotencyKey: string
    }) {
        return `${input.organizationId}|${input.managedDatabaseId}|${input.provider}|${input.idempotencyKey}`
    }

    private resourceKey(
        organizationId: string,
        managedDatabaseId: string,
        provider: string
    ) {
        return `${organizationId}|${managedDatabaseId}|${provider}`
    }

    beginOperation(
        input: Parameters<
            ManagedDatabaseNonDockerRepositoryShape['beginOperation']
        >[0]
    ) {
        const key = this.opKey(input)
        const existing = this.operations.get(key)
        if (existing !== undefined) {
            return Promise.resolve(
                existing.requestHash === input.requestHash
                    ? ({ kind: 'replay', operation: { ...existing } } as const)
                    : ({ kind: 'conflict' } as const)
            )
        }
        this.sequence += 1
        const operation: ManagedDatabaseRuntimeOperationRecord = {
            id: `op-${String(this.sequence)}`,
            organizationId: input.organizationId,
            managedDatabaseId: input.managedDatabaseId,
            provider: input.provider,
            operation: input.operation,
            status: 'running',
            idempotencyKey: input.idempotencyKey,
            requestHash: input.requestHash,
            externalName: input.externalName,
            externalUid: null,
            refusalCode: null,
            dependency: null,
            manualPath: null,
            error: null,
            result: {},
            startedAt: input.now,
            finishedAt: null,
            createdAt: input.now,
        }
        this.operations.set(key, operation)
        this.events.push('operation:begin')
        return Promise.resolve({
            kind: 'created' as const,
            operation: { ...operation },
        })
    }

    finishOperation(
        input: Parameters<
            ManagedDatabaseNonDockerRepositoryShape['finishOperation']
        >[0]
    ): Promise<ManagedDatabaseRuntimeOperationRecord> {
        for (const [key, operation] of this.operations) {
            if (
                operation.id === input.operationId &&
                operation.organizationId === input.organizationId
            ) {
                const updated: ManagedDatabaseRuntimeOperationRecord = {
                    ...operation,
                    status: input.status,
                    externalName: input.externalName ?? null,
                    externalUid: input.externalUid ?? null,
                    refusalCode: input.refusalCode ?? null,
                    dependency: input.dependency ?? null,
                    manualPath: input.manualPath ?? null,
                    error: input.error ?? null,
                    result: input.result ?? {},
                    finishedAt: input.finishedAt,
                }
                this.operations.set(key, updated)
                this.events.push(`operation:${input.status}`)
                return Promise.resolve({ ...updated })
            }
        }
        throw new Error('operation not found')
    }

    upsertResource(
        input: Parameters<
            ManagedDatabaseNonDockerRepositoryShape['upsertResource']
        >[0]
    ): Promise<ManagedDatabaseRuntimeResourceRecord> {
        const key = this.resourceKey(
            input.organizationId,
            input.managedDatabaseId,
            input.provider
        )
        const existing = this.resources.get(key)
        const resource: ManagedDatabaseRuntimeResourceRecord = {
            id: existing?.id ?? 'res-1',
            organizationId: input.organizationId,
            managedDatabaseId: input.managedDatabaseId,
            provider: input.provider,
            status: input.status,
            clusterId: input.clusterId ?? null,
            namespace: input.namespace ?? null,
            externalName: input.externalName,
            externalUid: input.externalUid ?? null,
            externalGeneration: input.externalGeneration ?? null,
            externalVolumeName: input.externalVolumeName ?? null,
            specHash: input.specHash ?? null,
            revision: existing === undefined ? 1 : existing.revision + 1,
            refusalCode: input.refusalCode ?? null,
            dependency: input.dependency ?? null,
            manualPath: input.manualPath ?? null,
            error: input.error ?? null,
            lastOperationId: input.lastOperationId ?? null,
            metadata: input.metadata ?? {},
            createdAt: existing?.createdAt ?? input.now,
            updatedAt: input.now,
        }
        this.resources.set(key, resource)
        this.events.push(`resource:${input.status}`)
        return Promise.resolve({ ...resource })
    }

    getResource(input: {
        readonly organizationId: string
        readonly managedDatabaseId: string
        readonly provider: 'kubernetes' | 'nomad'
    }) {
        const row = this.resources.get(
            this.resourceKey(
                input.organizationId,
                input.managedDatabaseId,
                input.provider
            )
        )
        return Promise.resolve(row === undefined ? null : { ...row })
    }

    listResources(input: {
        readonly organizationId: string
        readonly managedDatabaseId?: string | undefined
    }) {
        return Promise.resolve(
            [...this.resources.values()]
                .filter(
                    (row) =>
                        row.organizationId === input.organizationId &&
                        (input.managedDatabaseId === undefined ||
                            row.managedDatabaseId === input.managedDatabaseId)
                )
                .map((row) => ({ ...row }))
        )
    }

    listReconcileCandidates(input: { readonly limit: number }) {
        return Promise.resolve(
            [...this.resources.values()]
                .filter(
                    (row) =>
                        ['active', 'provisioning', 'failed'].includes(
                            row.status
                        ) && row.lastOperationId !== null
                )
                .sort(
                    (left, right) =>
                        left.updatedAt.getTime() - right.updatedAt.getTime()
                )
                .slice(0, input.limit)
                .map((row) => ({ ...row }))
        )
    }
}

type AdapterScript = {
    provision?: () => Effect.Effect<ManagedDatabaseRuntimeApplyResult>
    update?: () => Effect.Effect<ManagedDatabaseRuntimeApplyResult>
    observe?: () => Effect.Effect<ManagedDatabaseRuntimeApplyResult>
    remove?: () => Effect.Effect<{
        readonly deleted: true
        readonly externalUid: string | null
    }>
    failWith?: Error
}

function fakeAdapter(
    events: string[],
    script: AdapterScript = {}
): ManagedDatabaseRuntimeAdapter {
    const fail = <A>(): Effect.Effect<A> =>
        Effect.fail(script.failWith as never)
    const apply = (
        kind: string,
        custom?: () => Effect.Effect<ManagedDatabaseRuntimeApplyResult>
    ) =>
        Effect.gen(function* () {
            events.push(`adapter:${kind}`)
            if (script.failWith !== undefined)
                return yield* fail<ManagedDatabaseRuntimeApplyResult>()
            if (custom !== undefined) return yield* custom()
            return baseResult()
        })
    return {
        provider: 'kubernetes',
        provision: () => apply('provision', script.provision),
        update: () => apply('update', script.update),
        observe: () => apply('observe', script.observe),
        remove: () => {
            events.push('adapter:remove')
            if (script.failWith !== undefined) {
                return Effect.fail(script.failWith as never)
            }
            if (script.remove !== undefined) return script.remove()
            return Effect.succeed({
                deleted: true as const,
                externalUid: 'uid-1',
            })
        },
    }
}

function harness(
    options: {
        script?: AdapterScript
        withSourcePort?: boolean
        source?: ManagedDatabaseNonDockerDatabase | null
    } = {}
) {
    const repository = new FakeRepository()
    const service = new ManagedDatabaseNonDockerLifecycleService.live({
        now: () => NOW,
        kubernetesAdapter: fakeAdapter(repository.events, options.script),
        nomadAdapter: fakeAdapter(repository.events, options.script),
    })
    const sourcePort = {
        resolve: (input: {
            organizationId: string
            managedDatabaseId: string
        }) =>
            Effect.succeed(
                input.organizationId === ORG_ID &&
                    input.managedDatabaseId === DB_ID
                    ? options.source === undefined
                        ? database
                        : options.source
                    : null
            ),
    }
    const context = Context.empty().pipe(
        Context.add(ManagedDatabaseNonDockerRepository, repository),
        ...([] as const)
    )
    const withSource =
        options.withSourcePort === false
            ? context
            : context.pipe(
                  Context.add(ManagedDatabaseNonDockerSourcePort, sourcePort)
              )
    const run = <A, E>(
        effect: Effect.Effect<A, E, ManagedDatabaseNonDockerRepository>
    ) =>
        Effect.runPromise(
            Effect.result(Effect.provide(effect, withSource))
        ).then((result) => result)
    return { repository, service, run }
}

const baseInput = {
    organizationId: ORG_ID,
    managedDatabaseId: DB_ID,
    provider: 'kubernetes',
    idempotencyKey: 'provision-1',
    namespace: 'default',
}

describe('ManagedDatabaseNonDockerLifecycleService', () => {
    it('provisions after writing the operation ledger and persists confirmed active state', async () => {
        const h = harness()
        const result = await h.run(h.service.provision(baseInput))
        expect(Result.isSuccess(result)).toBe(true)
        if (Result.isFailure(result)) return
        expect(result.success.operation.status).toBe('succeeded')
        expect(result.success.resource).toMatchObject({
            status: 'active',
            externalName: 'deployer-db-6666666666664666',
            externalUid: 'uid-1',
            specHash: 'a'.repeat(64),
            namespace: 'default',
        })
        expect(h.repository.events.indexOf('operation:begin')).toBeLessThan(
            h.repository.events.indexOf('adapter:provision')
        )
        expect(h.repository.events.indexOf('adapter:provision')).toBeLessThan(
            h.repository.events.indexOf('resource:active')
        )
        expect(JSON.stringify(result.success)).not.toContain('SUPER-SECRET')
    })

    it('replays the same idempotency key and hash without re-running the adapter, and conflicts on a different hash', async () => {
        const h = harness()
        const first = await h.run(h.service.provision(baseInput))
        expect(Result.isSuccess(first)).toBe(true)
        const adapterCalls = h.repository.events.filter((event) =>
            event.startsWith('adapter:')
        ).length
        const replay = await h.run(h.service.provision(baseInput))
        expect(Result.isSuccess(replay)).toBe(true)
        if (Result.isSuccess(replay) && Result.isSuccess(first)) {
            expect(replay.success.operation.id).toBe(first.success.operation.id)
            expect(replay.success.operation.status).toBe('succeeded')
            expect(replay.success.resource?.status).toBe('active')
        }
        expect(
            h.repository.events.filter((event) => event.startsWith('adapter:'))
                .length
        ).toBe(adapterCalls)
        const conflict = await h.run(
            h.service.provision({ ...baseInput, namespace: 'other' })
        )
        expect(Result.isFailure(conflict)).toBe(true)
        if (Result.isFailure(conflict)) {
            expect(conflict.failure).toBeInstanceOf(
                ManagedDatabaseRuntimeIdempotencyConflictError
            )
            expect(conflict.failure).toMatchObject({
                code: 'idempotency_conflict',
                statusCode: 409,
            })
        }
    })

    it('persists dependency refusals as refused operation and resource with manual path', async () => {
        const h = harness({
            script: {
                failWith: new ManagedDatabaseRuntimeDependencyError(
                    'KUBERNETES_TOKEN',
                    'kubectl apply manually',
                    'missing token',
                    'kubernetes'
                ),
            },
        })
        const result = await h.run(h.service.provision(baseInput))
        expect(Result.isSuccess(result)).toBe(true)
        if (Result.isFailure(result)) return
        expect(result.success.operation).toMatchObject({
            status: 'refused',
            refusalCode: 'managed_db_runtime_unavailable',
            dependency: 'KUBERNETES_TOKEN',
            manualPath: 'kubectl apply manually',
            error: 'missing token',
        })
        expect(result.success.resource).toMatchObject({
            status: 'refused',
            refusalCode: 'managed_db_runtime_unavailable',
            dependency: 'KUBERNETES_TOKEN',
            manualPath: 'kubectl apply manually',
            error: 'missing token',
        })
        expect(JSON.stringify(result.success)).not.toContain('SUPER-SECRET')
    })

    it('persists Nomad adapter dependency refusal with dependency and manual path', async () => {
        const h = harness({
            script: {
                failWith: new ManagedDatabaseRuntimeDependencyError(
                    'NOMAD_TOKEN',
                    'Set NOMAD_TOKEN and run `nomad job run` manually',
                    'Nomad token is missing',
                    'nomad'
                ),
            },
        })
        const result = await h.run(
            h.service.provision({ ...baseInput, provider: 'nomad' })
        )
        expect(Result.isSuccess(result)).toBe(true)
        if (Result.isFailure(result)) return
        expect(result.success.operation).toMatchObject({
            provider: 'nomad',
            status: 'refused',
            refusalCode: 'managed_db_runtime_unavailable',
            dependency: 'NOMAD_TOKEN',
            manualPath: 'Set NOMAD_TOKEN and run `nomad job run` manually',
            error: 'Nomad token is missing',
        })
        expect(result.success.resource).toMatchObject({
            provider: 'nomad',
            status: 'refused',
            refusalCode: 'managed_db_runtime_unavailable',
            dependency: 'NOMAD_TOKEN',
            manualPath: 'Set NOMAD_TOKEN and run `nomad job run` manually',
        })
    })

    it('persists upstream/partial failure and ownership refusals without faking active', async () => {
        const upstream = harness({
            script: {
                failWith: new ManagedDatabaseRuntimeUpstreamError(
                    'kubernetes',
                    'PATCH statefulsets',
                    500,
                    'Kubernetes API failed with HTTP 500'
                ),
            },
        })
        const failed = await upstream.run(upstream.service.provision(baseInput))
        expect(Result.isSuccess(failed)).toBe(true)
        if (Result.isSuccess(failed)) {
            expect(failed.success.operation).toMatchObject({
                status: 'failed',
                error: 'Kubernetes API failed with HTTP 500',
            })
            expect(failed.success.resource).toMatchObject({
                status: 'failed',
                error: 'Kubernetes API failed with HTTP 500',
            })
        }
        const refused = harness({
            script: {
                failWith: new ManagedDatabaseRuntimeRefusedError(
                    'ownership_conflict',
                    'existing job is not owned'
                ),
            },
        })
        const conflict = await refused.run(refused.service.provision(baseInput))
        expect(Result.isSuccess(conflict)).toBe(true)
        if (Result.isSuccess(conflict)) {
            expect(conflict.success.operation).toMatchObject({
                status: 'refused',
                refusalCode: 'ownership_conflict',
                error: 'existing job is not owned',
            })
            expect(conflict.success.resource?.status).toBe('refused')
        }
    })

    it('persists failed provider status from provision and observation status truthfully', async () => {
        const failedStatus = harness({
            script: {
                provision: () =>
                    Effect.succeed(
                        baseResult({
                            status: 'failed',
                            error: 'StatefulSet failed',
                        })
                    ),
            },
        })
        const provisioned = await failedStatus.run(
            failedStatus.service.provision(baseInput)
        )
        expect(Result.isSuccess(provisioned)).toBe(true)
        if (Result.isSuccess(provisioned)) {
            expect(provisioned.success.operation.status).toBe('failed')
            expect(provisioned.success.resource?.status).toBe('failed')
        }
        const observed = harness({
            script: {
                observe: () =>
                    Effect.succeed(baseResult({ status: 'pending' })),
            },
        })
        const status = await observed.run(observed.service.status(baseInput))
        expect(Result.isSuccess(status)).toBe(true)
        if (Result.isSuccess(status)) {
            expect(status.success.operation.status).toBe('succeeded')
            expect(status.success.resource?.status).toBe('pending')
        }
        const reconciled = await observed.run(
            observed.service.reconcile({
                ...baseInput,
                idempotencyKey: 'reconcile-1',
            })
        )
        expect(Result.isSuccess(reconciled)).toBe(true)
        if (Result.isSuccess(reconciled)) {
            expect(reconciled.success.resource?.status).toBe('pending')
        }
    })

    it('updates the managed database mapping through the adapter', async () => {
        const h = harness()
        await h.run(h.service.provision(baseInput))
        const updated = await h.run(
            h.service.update({ ...baseInput, idempotencyKey: 'update-1' })
        )
        expect(Result.isSuccess(updated)).toBe(true)
        if (Result.isFailure(updated)) return
        expect(updated.success.operation).toMatchObject({
            operation: 'update',
            status: 'succeeded',
        })
        expect(updated.success.resource?.status).toBe('active')
        expect(h.repository.events).toContain('adapter:update')
    })

    it('deletes resources and marks the mapping deleted', async () => {
        const h = harness()
        await h.run(h.service.provision(baseInput))
        const removed = await h.run(
            h.service.delete({ ...baseInput, idempotencyKey: 'delete-1' })
        )
        expect(Result.isSuccess(removed)).toBe(true)
        if (Result.isFailure(removed)) return
        expect(removed.success.operation).toMatchObject({
            status: 'succeeded',
            result: { deleted: true, externalUid: 'uid-1' },
        })
        expect(removed.success.resource).toMatchObject({
            status: 'deleted',
            externalUid: 'uid-1',
        })
        expect(h.repository.events).toContain('adapter:remove')
    })

    it('enforces tenant scope, input validation and source dependency refusal', async () => {
        const h = harness()
        const wrongOrg = await h.run(
            h.service.provision({ ...baseInput, organizationId: OTHER_ORG })
        )
        expect(Result.isFailure(wrongOrg)).toBe(true)
        if (Result.isFailure(wrongOrg)) {
            expect(wrongOrg.failure).toBeInstanceOf(
                ManagedDatabaseNotFoundError
            )
        }
        const badProvider = await h.run(
            h.service.provision({ ...baseInput, provider: 'docker' })
        )
        expect(Result.isFailure(badProvider)).toBe(true)
        if (Result.isFailure(badProvider)) {
            expect(badProvider.failure).toBeInstanceOf(
                ManagedDatabaseRuntimeValidationError
            )
            expect(badProvider.failure).toMatchObject({ statusCode: 400 })
        }
        const badKey = await h.run(
            h.service.provision({ ...baseInput, idempotencyKey: 'bad key' })
        )
        expect(Result.isFailure(badKey)).toBe(true)
        const missingPort = harness({ withSourcePort: false })
        const refused = await missingPort.run(
            missingPort.service.provision(baseInput)
        )
        expect(Result.isSuccess(refused)).toBe(true)
        if (Result.isSuccess(refused)) {
            expect(refused.success.operation).toMatchObject({
                status: 'refused',
                refusalCode: 'managed_db_runtime_unavailable',
                dependency: 'managed-database',
            })
        }
        const sourceNull = harness({ source: null })
        const notFound = await sourceNull.run(
            sourceNull.service.provision(baseInput)
        )
        expect(Result.isFailure(notFound)).toBe(true)
        if (Result.isFailure(notFound)) {
            expect(notFound.failure).toBeInstanceOf(
                ManagedDatabaseNotFoundError
            )
        }
        await h.run(h.service.provision(baseInput))
        const own = await Effect.runPromise(
            Effect.provide(
                h.service.getResources({ organizationId: ORG_ID }),
                Context.empty().pipe(
                    Context.add(
                        ManagedDatabaseNonDockerRepository,
                        h.repository
                    )
                )
            )
        )
        expect(own).toHaveLength(1)
        const foreign = await Effect.runPromise(
            Effect.provide(
                h.service.getResources({ organizationId: OTHER_ORG }),
                Context.empty().pipe(
                    Context.add(
                        ManagedDatabaseNonDockerRepository,
                        h.repository
                    )
                )
            )
        )
        expect(foreign).toHaveLength(0)
    })
})
