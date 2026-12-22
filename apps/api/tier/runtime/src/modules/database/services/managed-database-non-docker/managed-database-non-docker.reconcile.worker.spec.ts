import { Context, Effect } from 'effect'
import { describe, expect, it, vi } from 'vitest'

import { ControlPlaneLeaderService } from '@deployer/shared/core/modules/database/services/control-plane-leader.service'

import { ManagedDatabaseRuntimeStoreError } from './managed-database-non-docker.errors'
import {
    ManagedDatabaseNonDockerRepository,
    type ManagedDatabaseRuntimeOperationRecord,
    type ManagedDatabaseRuntimeResourceRecord,
} from './managed-database-non-docker.repository'
import {
    MANAGED_DATABASE_NON_DOCKER_RECONCILE_DEFAULT_BATCH_SIZE,
    MANAGED_DATABASE_NON_DOCKER_RECONCILE_DEFAULT_INTERVAL_MS,
    MANAGED_DATABASE_NON_DOCKER_RECONCILE_LEASE,
    ManagedDatabaseNonDockerReconcileWorker,
    managedDatabaseNonDockerReconcileKey,
    resolveManagedDatabaseNonDockerReconcileConfig,
} from './managed-database-non-docker.reconcile.worker'
import { ManagedDatabaseNonDockerLifecycleService } from './managed-database-non-docker.service'

const NOW = new Date('2026-12-22T12:00:00.000Z')
const ORG_ID = '44444444-4444-4444-8444-444444444444'

function resource(
    id: string,
    provider: 'kubernetes' | 'nomad',
    status: 'active' | 'provisioning' | 'failed'
): ManagedDatabaseRuntimeResourceRecord {
    return {
        id: `res-${id}`,
        organizationId: ORG_ID,
        managedDatabaseId: id,
        provider,
        status,
        clusterId: 'cluster-1',
        namespace: 'prod',
        externalName: `deployer-db-${id.slice(0, 8)}`,
        externalUid: 'uid-1',
        externalGeneration: 1,
        externalVolumeName: null,
        specHash: null,
        revision: 1,
        refusalCode: null,
        dependency: null,
        manualPath: null,
        error: null,
        lastOperationId: 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb',
        metadata: {},
        createdAt: NOW,
        updatedAt: NOW,
    }
}

function operation(
    id: string,
    overrides: Partial<ManagedDatabaseRuntimeOperationRecord> = {}
): ManagedDatabaseRuntimeOperationRecord {
    return {
        id,
        organizationId: ORG_ID,
        managedDatabaseId: '66666666-6666-4666-8666-666666666666',
        provider: 'kubernetes',
        operation: 'reconcile',
        status: 'succeeded',
        idempotencyKey: 'non-docker-reconcile:0',
        requestHash: 'a'.repeat(64),
        externalName: 'deployer-db-6666666666664666',
        externalUid: 'uid-1',
        refusalCode: null,
        dependency: null,
        manualPath: null,
        error: null,
        result: {},
        startedAt: NOW,
        finishedAt: NOW,
        createdAt: NOW,
        ...overrides,
    }
}

function leader(options: { acquired?: boolean; fail?: string } = {}) {
    return {
        tryAcquire: vi.fn((lease: string) => {
            expect(lease).toBe(MANAGED_DATABASE_NON_DOCKER_RECONCILE_LEASE)
            return options.fail === undefined
                ? Effect.succeed(options.acquired ?? true)
                : Effect.fail(new Error(options.fail))
        }),
    }
}

function repository(
    candidates: ManagedDatabaseRuntimeResourceRecord[],
    options: { fail?: string } = {}
) {
    const listReconcileCandidates = vi.fn(async (input: { limit: number }) => {
        if (options.fail !== undefined) throw new Error(options.fail)
        return candidates.slice(0, input.limit)
    })
    return {
        listReconcileCandidates,
        beginOperation: async () => {
            throw new Error('not used')
        },
        finishOperation: async () => {
            throw new Error('not used')
        },
        upsertResource: async () => {
            throw new Error('not used')
        },
        getResource: async () => null,
        listResources: async () => [],
    }
}

function lifecycle(reconcile: ReturnType<typeof vi.fn>) {
    return { reconcile }
}

async function tickWorker(options: {
    readonly env?: Readonly<Record<string, string | undefined>>
    readonly now?: Date
    readonly leader?: ReturnType<typeof leader>
    readonly repo?: ReturnType<typeof repository>
    readonly service?: ReturnType<typeof lifecycle>
}) {
    const worker = new ManagedDatabaseNonDockerReconcileWorker.live({
        env: options.env ?? {},
        now: () => NOW,
    })
    const context = Context.empty().pipe(
        Context.add(
            ManagedDatabaseNonDockerRepository,
            (options.repo ?? repository([])) as never
        ),
        Context.add(
            ManagedDatabaseNonDockerLifecycleService,
            (options.service ??
                lifecycle(
                    vi.fn(() =>
                        Effect.succeed({
                            operation: operation('op-1'),
                            resource: null,
                        })
                    )
                )) as never
        ),
        Context.add(
            ControlPlaneLeaderService,
            (options.leader ?? leader()) as never
        )
    )
    return Effect.runPromise(
        worker.tick({ now: options.now ?? NOW }).pipe(Effect.provide(context))
    )
}

describe('ManagedDatabaseNonDockerReconcileWorker', () => {
    it('resolves env config: enabled by default, configurable interval and bounded batch', () => {
        expect(resolveManagedDatabaseNonDockerReconcileConfig({})).toEqual({
            enabled: true,
            intervalMs:
                MANAGED_DATABASE_NON_DOCKER_RECONCILE_DEFAULT_INTERVAL_MS,
            batchSize: MANAGED_DATABASE_NON_DOCKER_RECONCILE_DEFAULT_BATCH_SIZE,
        })
        expect(
            resolveManagedDatabaseNonDockerReconcileConfig({
                MANAGED_DATABASE_NON_DOCKER_RECONCILE_ENABLED: 'false',
                MANAGED_DATABASE_NON_DOCKER_RECONCILE_INTERVAL_MS: '60000',
                MANAGED_DATABASE_NON_DOCKER_RECONCILE_BATCH_SIZE: '500',
            })
        ).toEqual({
            enabled: false,
            intervalMs: 60_000,
            batchSize: 100,
        })
    })

    it('skips when disabled without touching the lease or repository', async () => {
        const l = leader()
        const repo = repository([])
        const result = await tickWorker({
            env: { MANAGED_DATABASE_NON_DOCKER_RECONCILE_ENABLED: 'false' },
            leader: l,
            repo,
        })
        expect(result).toMatchObject({
            ran: false,
            skipped: true,
            reason: 'disabled',
            error: null,
        })
        expect(l.tryAcquire).not.toHaveBeenCalled()
        expect(repo.listReconcileCandidates).not.toHaveBeenCalled()
    })

    it('skips when another replica holds the named lease', async () => {
        const repo = repository([])
        const result = await tickWorker({
            leader: leader({ acquired: false }),
            repo,
        })
        expect(result).toMatchObject({
            ran: false,
            skipped: true,
            reason: 'lease_held',
            bucket: Math.floor(NOW.getTime() / 300_000),
            error: null,
        })
        expect(repo.listReconcileCandidates).not.toHaveBeenCalled()
    })

    it('reconciles a bounded batch with deterministic per-window keys and records refusals/failures', async () => {
        const dbActive = '11111111-1111-4111-8111-111111111111'
        const dbRefused = '22222222-2222-4222-8222-222222222222'
        const dbFailed = '33333333-3333-4333-8333-333333333333'
        const candidates = [
            resource(dbActive, 'kubernetes', 'active'),
            resource(dbRefused, 'nomad', 'provisioning'),
            resource(dbFailed, 'kubernetes', 'failed'),
        ]
        const repo = repository(candidates)
        const outcomeActive = {
            operation: operation('op-1'),
            resource: resource(dbActive, 'kubernetes', 'active'),
        }
        const outcomeRefused = {
            operation: operation('op-2', {
                provider: 'nomad',
                status: 'refused',
                refusalCode: 'managed_db_runtime_unavailable',
                dependency: 'NOMAD_TOKEN',
                manualPath: 'Set NOMAD_TOKEN and run `nomad job run` manually',
                error: 'Nomad token is missing',
            }),
            resource: {
                ...resource(dbRefused, 'nomad', 'provisioning'),
                status: 'refused',
                refusalCode: 'managed_db_runtime_unavailable',
                dependency: 'NOMAD_TOKEN',
                manualPath: 'Set NOMAD_TOKEN and run `nomad job run` manually',
                error: 'Nomad token is missing',
            },
        }
        const reconcile = vi
            .fn()
            .mockReturnValueOnce(Effect.succeed(outcomeActive))
            .mockReturnValueOnce(Effect.succeed(outcomeRefused))
            .mockReturnValueOnce(
                Effect.fail(
                    new ManagedDatabaseRuntimeStoreError('store unavailable')
                )
            )
        const result = await tickWorker({
            env: { MANAGED_DATABASE_NON_DOCKER_RECONCILE_BATCH_SIZE: '5' },
            repo,
            service: lifecycle(reconcile),
        })
        const bucket = Math.floor(NOW.getTime() / 300_000)
        const key = managedDatabaseNonDockerReconcileKey(bucket)
        expect(repo.listReconcileCandidates).toHaveBeenCalledWith({
            limit: 5,
        })
        expect(result).toMatchObject({
            ran: true,
            skipped: false,
            bucket,
            examined: 3,
            succeeded: 1,
            refused: 1,
            failed: 1,
            error: null,
        })
        expect(reconcile).toHaveBeenCalledTimes(3)
        expect(reconcile).toHaveBeenNthCalledWith(1, {
            organizationId: ORG_ID,
            managedDatabaseId: dbActive,
            provider: 'kubernetes',
            idempotencyKey: key,
            clusterId: 'cluster-1',
            namespace: 'prod',
        })
        expect(result.items[1]).toMatchObject({
            managedDatabaseId: dbRefused,
            provider: 'nomad',
            idempotencyKey: key,
            operationStatus: 'refused',
            resourceStatus: 'refused',
            refusalCode: 'managed_db_runtime_unavailable',
            dependency: 'NOMAD_TOKEN',
            manualPath: 'Set NOMAD_TOKEN and run `nomad job run` manually',
            error: 'Nomad token is missing',
        })
        expect(result.items[2]).toMatchObject({
            managedDatabaseId: dbFailed,
            operationStatus: null,
            error: 'store unavailable',
        })
    })

    it('uses the same bucket key within a window and a new key after it', async () => {
        const keyAt = (now: Date) =>
            managedDatabaseNonDockerReconcileKey(
                Math.floor(now.getTime() / 300_000)
            )
        expect(keyAt(NOW)).toBe(keyAt(new Date(NOW.getTime() + 1000)))
        expect(keyAt(NOW)).not.toBe(keyAt(new Date(NOW.getTime() + 300_000)))
    })

    it('records failed reconcile calls in the result without crashing the batch', async () => {
        const dbId = '11111111-1111-4111-8111-111111111111'
        const repo = repository([resource(dbId, 'kubernetes', 'failed')])
        const reconcile = vi.fn(() =>
            Effect.fail(new Error('provider call failed'))
        )
        const result = await tickWorker({
            repo,
            service: lifecycle(reconcile),
        })
        expect(result).toMatchObject({
            ran: true,
            examined: 1,
            succeeded: 0,
            failed: 1,
            refused: 0,
            error: null,
        })
        expect(result.items[0]).toMatchObject({
            managedDatabaseId: dbId,
            operationId: null,
            error: 'provider call failed',
        })
    })

    it('returns a lease error and candidate read error without throwing', async () => {
        const leaseFailure = await tickWorker({
            leader: leader({ fail: 'db unavailable' }),
        })
        expect(leaseFailure).toMatchObject({
            ran: false,
            skipped: false,
            error: 'db unavailable',
        })
        const readFailure = await tickWorker({
            repo: repository([], { fail: 'store down' }),
        })
        expect(readFailure).toMatchObject({
            ran: false,
            skipped: false,
            error: 'store down',
        })
    })
})
