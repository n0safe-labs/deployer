import { Effect } from 'effect'
import { describe, expect, it, vi } from 'vitest'

import { DockerEngine } from '@deployer/docker'
import { PlatformSecret } from '@deployer/shared/core/modules/auth/orpc/secrets'
import { ServiceClient } from '@deployer/shared/server'

import { SecretRotationScheduler } from './secret-rotation-scheduler.service'
import { SecretRotationEngine } from './secret-rotation-engine.service'
import { SecretRotationNotifier } from './secret-rotation.notifier'

import {
    RuntimeDatabasePort,
    RuntimeDb,
} from '../../../../core/database/runtime-db'
import { SecretRotationRepository } from '../repositories/secret-rotation.repository'
import { ApiKeyRotationTarget } from '../targets/api-key-rotation.target'
import { EnvironmentVariableRotationTarget } from '../targets/environment-variable-rotation.target'
import { ManagedDatabaseRotationTarget } from '../targets/managed-database-rotation.target'
import { ProviderCredentialRotationTarget } from '../targets/provider-credential-rotation.target'

import type {
    SecretRotationPolicy,
    SecretRotationState,
} from '../repositories/secret-rotation.repository'
import type { SecretRotationRepositoryShape } from '../repositories/secret-rotation.repository'

const POLICY_ID = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa'

const policy = (): SecretRotationPolicy => ({
    id: POLICY_ID,
    organizationId: 'org-1',
    name: 'database password',
    targetKind: 'managed_database_user',
    targetRef: { databaseId: '44444444-4444-4444-8444-444444444444' },
    intervalSeconds: 3600,
    leaseTtlSeconds: 0,
    status: 'active',
    enabled: true,
    lastRotatedAt: null,
    nextRotationAt: new Date(Date.now() - 1000),
    lastOutcome: null,
    unsupportedReason: null,
    createdBy: 'operator',
    createdAt: new Date(),
    updatedAt: new Date(),
    rowVersion: 1,
})

function harness(initial?: Partial<SecretRotationState>) {
    let state: SecretRotationState = {
        id: 'default',
        leaseOwner: null,
        leaseExpiresAt: null,
        lastTickAt: null,
        lastSuccessAt: null,
        lastError: null,
        updatedAt: new Date(),
        ...initial,
    }
    const acquireLease = vi.fn(
        (input: { owner: string; now: Date; ttlMs: number }) =>
            Effect.sync(() => {
                const free =
                    state.leaseExpiresAt === null ||
                    state.leaseExpiresAt.getTime() < input.now.getTime() ||
                    state.leaseOwner === input.owner
                if (!free) return null
                state = {
                    ...state,
                    leaseOwner: input.owner,
                    leaseExpiresAt: new Date(input.now.getTime() + input.ttlMs),
                    lastTickAt: input.now,
                }
                return state
            })
    )
    const repository = {
        readState: vi.fn(() => Effect.sync(() => state)),
        acquireLease,
        duePolicies: vi.fn(() => Effect.succeed([policy()])),
        markTickSuccess: vi.fn((now: Date) =>
            Effect.sync(() => {
                state = {
                    ...state,
                    lastTickAt: now,
                    lastSuccessAt: now,
                    lastError: null,
                }
            })
        ),
        markTickError: vi.fn((message: string, now: Date) =>
            Effect.sync(() => {
                state = {
                    ...state,
                    lastTickAt: now,
                    lastError: message,
                }
            })
        ),
    }
    const engine = {
        sweepExpiredLeases: vi.fn(() =>
            Effect.succeed({ expired: [], stale: 0 })
        ),
        rotatePolicy: vi.fn(() => Effect.succeed({ status: 'succeeded' })),
    }
    const notices: unknown[] = []
    const notifier = {
        notify: vi.fn((notice: unknown) => {
            notices.push(notice)
            return Effect.succeed(true)
        }),
    }

    const scheduler = new SecretRotationScheduler.live()
    const tick = () =>
        Effect.runPromise(
            scheduler.runTick().pipe(
                Effect.provideService(
                    // The fake implements the methods one tick calls.
                    SecretRotationRepository,
                    repository as unknown as SecretRotationRepositoryShape
                ),
                Effect.provideService(SecretRotationEngine, engine as never),
                Effect.provideService(SecretRotationNotifier, notifier),
                Effect.provideService(RuntimeDb, {} as never),
                Effect.provideService(RuntimeDatabasePort, {} as never),
                Effect.provideService(
                    EnvironmentVariableRotationTarget,
                    {} as never
                ),
                Effect.provideService(ApiKeyRotationTarget, {} as never),
                Effect.provideService(
                    ManagedDatabaseRotationTarget,
                    {} as never
                ),
                Effect.provideService(
                    ProviderCredentialRotationTarget,
                    {} as never
                ),
                Effect.provideService(DockerEngine, {} as never),
                Effect.provideService(PlatformSecret, {
                    get: () => Effect.succeed('platform-secret'),
                    accepted: () => Effect.succeed(['platform-secret']),
                }),
                Effect.provideService(ServiceClient, {} as never)
            )
        )

    return { tick, repository, engine, notices, state: () => state }
}

describe('the rotation scheduler', () => {
    it('lets exactly one replica run a due policy', async () => {
        const shared = harness()
        const first = new SecretRotationScheduler.live()
        const second = new SecretRotationScheduler.live()

        const run = (
            scheduler: InstanceType<typeof SecretRotationScheduler.live>
        ) =>
            Effect.runPromise(
                scheduler.runTick().pipe(
                    Effect.provideService(
                        SecretRotationRepository,
                        shared.repository as unknown as SecretRotationRepositoryShape
                    ),
                    Effect.provideService(
                        SecretRotationEngine,
                        shared.engine as never
                    ),
                    Effect.provideService(SecretRotationNotifier, {
                        notify: () => Effect.succeed(true),
                    } as never),
                    Effect.provideService(RuntimeDb, {} as never),
                    Effect.provideService(RuntimeDatabasePort, {} as never),
                    Effect.provideService(
                        EnvironmentVariableRotationTarget,
                        {} as never
                    ),
                    Effect.provideService(ApiKeyRotationTarget, {} as never),
                    Effect.provideService(
                        ManagedDatabaseRotationTarget,
                        {} as never
                    ),
                    Effect.provideService(
                        ProviderCredentialRotationTarget,
                        {} as never
                    ),
                    Effect.provideService(DockerEngine, {} as never),
                    Effect.provideService(PlatformSecret, {
                        get: () => Effect.succeed('platform-secret'),
                        accepted: () => Effect.succeed(['platform-secret']),
                    }),
                    Effect.provideService(ServiceClient, {} as never)
                )
            )

        const firstResult = await run(first)
        const secondResult = await run(second)
        expect(firstResult.leader).toBe(true)
        expect(firstResult.succeeded).toBe(1)
        expect(secondResult.leader).toBe(false)
        expect(shared.engine.rotatePolicy).toHaveBeenCalledTimes(1)
    })

    it('alerts once on the transition into stale, then once on recovery', async () => {
        const shared = harness({
            leaseOwner: 'dead-node',
            leaseExpiresAt: new Date(Date.now() - 60_000),
            lastTickAt: new Date(Date.now() - 10 * 60_000),
            lastSuccessAt: new Date(Date.now() - 10 * 60_000),
        })
        await shared.tick()
        await shared.tick()
        const stale = shared.notices.filter(
            (notice) =>
                (notice as { event?: string }).event === 'secret-rotation.stale'
        )
        const recovered = shared.notices.filter(
            (notice) =>
                (notice as { event?: string }).event ===
                'secret-rotation.recovered'
        )
        expect(stale).toHaveLength(1)
        expect(recovered).toHaveLength(1)
    })

    it('does nothing when a live peer holds the lease', async () => {
        const shared = harness({
            leaseOwner: 'peer',
            leaseExpiresAt: new Date(Date.now() + 60_000),
            lastTickAt: new Date(),
            lastSuccessAt: new Date(),
        })
        const result = await shared.tick()
        expect(result.leader).toBe(false)
        expect(shared.engine.rotatePolicy).not.toHaveBeenCalled()
    })

    it('reports the leases the sweep found stale', async () => {
        const shared = harness()
        shared.engine.sweepExpiredLeases.mockReturnValue(
            Effect.succeed({
                expired: [],
                stale: 2,
            }) as never
        )
        const result = await shared.tick()
        expect(result.staleLeases).toBe(2)
    })

    it('does not let one failing policy abort the tick', async () => {
        const shared = harness()
        shared.engine.rotatePolicy
            .mockReturnValueOnce(
                Effect.die(new Error('adapter crashed')) as never
            )
            .mockReturnValueOnce(
                Effect.succeed({ status: 'succeeded' }) as never
            )
        shared.repository.duePolicies.mockReturnValue(
            Effect.succeed([policy(), { ...policy(), id: 'policy-2' }]) as never
        )
        const result = await shared.tick()
        expect(result.leader).toBe(true)
        expect(result.due).toBe(2)
        expect(result.succeeded).toBe(1)
        expect(result.skipped).toBe(1)
    })
})
