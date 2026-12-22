import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import { Effect } from 'effect'
import { afterEach, describe, expect, it, vi } from 'vitest'

import type { ManagedDatabase } from '@deployer/contracts-entities'
import { DockerEngine } from '@deployer/docker'
import {
    notConfiguredRemote,
    type BackupDestinationStatus,
    type BackupRemoteState,
} from '@deployer/runtime-contracts'
import { PlatformSecret } from '@deployer/shared/core/modules/auth/orpc/secrets'

import {
    BackupDestination,
    type BackupDestinationShape,
} from '../../../../core/backup/backup-destination/backup-destination.service'
import {
    RuntimeConflict,
    RuntimeInvalid,
    RuntimeNotFound,
} from '../../../../core/runtime.errors'
import { provideTo } from '../../../runners/testing'
import { backupChecksum, sealBackup } from '../../backup/backup.rules'
import { DatabaseDependencyStore } from '../../repositories/database-dependency.repository'
import { DatabaseOperationStore } from '../../repositories/database-operation.repository'
import { HaStore } from '../../repositories/ha.repository'
import { ManagedDatabaseStore } from '../../repositories/managed-database.repository'
import { PitrStore } from '../../repositories/pitr.repository'
import { DatabaseBackupService } from '../database-backup.service'
import { ManagedDatabaseService } from '../managed-database/managed-database.service'

import { ManagedDatabaseLifecycleService } from './managed-database-lifecycle.service'

const NOW = new Date('2026-12-13T12:00:00.000Z')
const DATABASE_ID = '11111111-1111-4111-8111-111111111111'
const PROJECT_ID = '22222222-2222-4222-8222-222222222222'
const EXECUTION_ID = '33333333-3333-4333-8333-333333333333'
const OLD_PASSWORD = 'old-password-value'

function makeDatabase(
    overrides: Partial<ManagedDatabase> = {}
): ManagedDatabase {
    return {
        id: DATABASE_ID,
        projectId: PROJECT_ID,
        serviceId: '44444444-4444-4444-8444-444444444444',
        name: 'orders',
        engine: 'postgres',
        image: 'postgres:16-alpine',
        port: 5432,
        databaseName: 'app',
        username: 'app',
        volumeName: 'deployer-db-orders',
        status: 'running',
        publicPort: null,
        publicPortExpiresAt: null,
        cpuLimitMillicores: null,
        memoryLimitMb: null,
        metadata: null,
        createdAt: NOW,
        updatedAt: NOW,
        ...overrides,
    }
}

type OperationRow = {
    id: string
    projectId: string
    databaseId: string | null
    serviceId: string | null
    databaseName: string
    kind: string
    status: string
    actor: string | null
    attempt: number
    params: Record<string, unknown> | null
    result: Record<string, unknown> | null
    errorCode: string | null
    error: string | null
    startedAt: Date | null
    finishedAt: Date | null
    createdAt: Date
    confirmationTokenHash: string | null
    confirmationExpiresAt: Date | null
}

function publicOperation(row: OperationRow) {
    const {
        confirmationTokenHash: _hash,
        confirmationExpiresAt: _exp,
        ...rest
    } = row
    return rest
}

interface HarnessOptions {
    database?: ManagedDatabase
    branches?: number
    executions?: Record<string, unknown>[]
    pitrEnabled?: boolean
    haEnabled?: boolean
    reconcileFails?: boolean
    probeExitCode?: number
    runningTask?: boolean
    backupExecution?: Record<string, unknown>
    backupDestination?: BackupDestinationShape
}

const PLATFORM_SECRET = 'platform-secret-long-enough'

function disabledDestinationStatus(): BackupDestinationStatus {
    return {
        configured: false,
        misconfigured: false,
        healthy: null,
        endpoint: null,
        bucket: null,
        prefix: null,
        reason: null,
    }
}

function fakeBackupDestination(
    input: {
        readonly download?: BackupDestinationShape['download']
    } = {}
): BackupDestinationShape {
    return {
        status: vi.fn(() => Effect.succeed(disabledDestinationStatus())),
        secondaryStatus: vi.fn(() =>
            Effect.succeed(disabledDestinationStatus())
        ),
        upload: vi.fn(() =>
            Effect.fail(new Error('upload not used'))
        ) as unknown as BackupDestinationShape['upload'],
        download: vi.fn(
            input.download ?? (() => Effect.succeed(null))
        ),
        head: vi.fn(() => Effect.succeed(null)),
        delete: vi.fn(() => Effect.succeed(true)),
        list: vi.fn(() => Effect.succeed([])),
    }
}

/**
 * The lifecycle service over in-memory stores and a fake Docker engine: no
 * Docker, no database. The operation fake implements the ledger transitions
 * (pending → running → succeeded/refused/failed) so a test can read back
 * exactly what the service recorded, and the docker fake records whether any
 * side effect was attempted.
 */
function makeHarness(options: HarnessOptions = {}) {
    const database = options.database ?? makeDatabase()
    const state = {
        database,
        branches: options.branches ?? 0,
        executions: options.executions ?? [],
        pitrEnabled: options.pitrEnabled ?? false,
        haEnabled: options.haEnabled ?? false,
        removed: false,
        storedPassword: null as string | null,
        applied: null as Record<string, unknown> | null,
    }
    const operations: OperationRow[] = []
    let sequence = 0

    const operationStore = {
        insert: vi.fn((input: Record<string, unknown>) => {
            sequence += 1
            const row: OperationRow = {
                id: `00000000-0000-4000-8000-${String(sequence).padStart(12, '0')}`,
                projectId: input.projectId as string,
                databaseId: input.databaseId as string,
                serviceId: (input.serviceId as string | null) ?? null,
                databaseName: input.databaseName as string,
                kind: input.kind as string,
                status: 'pending',
                actor: (input.actor as string | null) ?? null,
                attempt: 0,
                params:
                    (input.params as
                        Record<string, unknown> | null | undefined) ?? null,
                result: null,
                errorCode: null,
                error: null,
                startedAt: null,
                finishedAt: null,
                createdAt: NOW,
                confirmationTokenHash:
                    (input.confirmationTokenHash as string | null) ?? null,
                confirmationExpiresAt:
                    (input.confirmationExpiresAt as Date | null) ?? null,
            }
            operations.push(row)
            return Effect.succeed(publicOperation(row))
        }),
        markRunning: vi.fn((id: string) => {
            const row = operations.find((op) => op.id === id)!
            row.status = 'running'
            row.attempt += 1
            row.startedAt = NOW
            return Effect.succeed(publicOperation(row))
        }),
        succeed: vi.fn((id: string, result: Record<string, unknown>) => {
            const row = operations.find((op) => op.id === id)!
            row.status = 'succeeded'
            row.result = result
            row.errorCode = null
            row.error = null
            row.finishedAt = NOW
            return Effect.succeed(publicOperation(row))
        }),
        refuse: vi.fn((id: string, errorCode: string, error: string) => {
            const row = operations.find((op) => op.id === id)!
            row.status = 'refused'
            row.errorCode = errorCode
            row.error = error
            row.finishedAt = NOW
            return Effect.succeed(publicOperation(row))
        }),
        fail: vi.fn((id: string, errorCode: string, error: string) => {
            const row = operations.find((op) => op.id === id)!
            row.status = 'failed'
            row.errorCode = errorCode
            row.error = error
            row.finishedAt = NOW
            return Effect.succeed(publicOperation(row))
        }),
        findById: vi.fn((id: string) =>
            Effect.succeed(
                operations.find((op) => op.id === id)
                    ? publicOperation(operations.find((op) => op.id === id)!)
                    : null
            )
        ),
        listByDatabase: vi.fn((databaseId: string) =>
            Effect.succeed(
                operations
                    .filter((op) => op.databaseId === databaseId)
                    .map(publicOperation)
            )
        ),
        newestPendingDelete: vi.fn((databaseId: string) => {
            const pending = operations.filter(
                (op) =>
                    op.databaseId === databaseId &&
                    op.kind === 'delete' &&
                    op.status === 'pending'
            )
            return Effect.succeed(pending[pending.length - 1] ?? null)
        }),
    }

    const managedStore = {
        findById: vi.fn(() => Effect.succeed(state.database)),
        findCredentials: vi.fn(() =>
            Effect.succeed({ ...state.database, password: OLD_PASSWORD })
        ),
        updateApplication: vi.fn(
            (_id: string, patch: Record<string, unknown>) => {
                state.applied = patch
                return Effect.succeed(state.database)
            }
        ),
        updatePassword: vi.fn((id: string, password: string) => {
            state.storedPassword = password
            return Effect.succeed({ id })
        }),
        updateStatus: vi.fn(() => Effect.succeed(state.database)),
        remove: vi.fn(() => {
            state.removed = true
            return Effect.succeed(true)
        }),
        listSchedules: vi.fn(() => Effect.succeed([])),
        listExecutions: vi.fn(() => Effect.succeed(state.executions)),
        findExecution: vi.fn(
            (): Effect.Effect<Record<string, unknown> | null> =>
                Effect.succeed(null)
        ),
    }

    const reconcile = vi.fn((_spec: unknown) =>
        options.reconcileFails === true
            ? Effect.fail(new Error('docker unavailable'))
            : Effect.void
    )
    const execCapture = vi.fn((_id: string, cmd: readonly string[]) => {
        const joined = cmd.join(' ')
        if (joined.includes('pg_stat_activity')) {
            return Effect.succeed({ exitCode: 0, output: '3|100' })
        }
        if (joined.includes('information_schema.tables')) {
            return Effect.succeed({ exitCode: 0, output: '3' })
        }
        const exitCode = options.probeExitCode ?? 0
        return Effect.succeed({
            exitCode,
            output: exitCode === 0 ? 'accepting connections' : 'no response',
        })
    })
    const docker = {
        swarmServices: {
            inspect: vi.fn(() =>
                Effect.succeed({
                    Spec: { Mode: { Replicated: { Replicas: 1 } } },
                })
            ),
            listTasks: vi.fn(() =>
                Effect.succeed(
                    options.runningTask === false
                        ? []
                        : [
                              {
                                  Status: {
                                      State: 'running',
                                      ContainerStatus: {
                                          ContainerID: 'container-1',
                                      },
                                  },
                              },
                          ]
                )
            ),
            reconcile,
            remove: vi.fn(() => Effect.void),
        },
        containers: {
            health: vi.fn(() => Effect.succeed({ status: 'healthy' })),
        },
        exec: {
            capture: execCapture,
            run: vi.fn((_id: string, _cmd: readonly string[]) =>
                Effect.succeed({ exitCode: 0, output: '' })
            ),
        },
        volumes: { remove: vi.fn(() => Effect.void) },
    }

    const dependencyStore = {
        countActiveBranches: vi.fn(() => Effect.succeed(state.branches)),
    }
    const haStore = {
        findReplicaSet: vi.fn(() =>
            Effect.succeed(
                state.haEnabled
                    ? {
                          set: { topology: 'replica-set', status: 'active' },
                          members: [],
                      }
                    : null
            )
        ),
    }
    const pitrStore = {
        findConfig: vi.fn(() =>
            Effect.succeed(
                state.pitrEnabled
                    ? { enabled: true, archiveVolume: 'orders-wal-archive' }
                    : null
            )
        ),
    }
    const managedService = {
        findRunningContainer: vi.fn(() =>
            Effect.succeed({
                database: state.database,
                containerId: 'container-1',
            })
        ),
    }
    const backupService = {
        runBackup: vi.fn(() => Effect.succeed(options.backupExecution)),
    }
    const platformSecret = {
        get: vi.fn(() => Effect.succeed(PLATFORM_SECRET)),
        accepted: vi.fn(() => Effect.succeed([PLATFORM_SECRET])),
    }
    const backupDestination =
        options.backupDestination ?? fakeBackupDestination()

    const service = provideTo(ManagedDatabaseLifecycleService.live, (effect) =>
        effect.pipe(
            Effect.provideService(ManagedDatabaseStore, managedStore as never),
            Effect.provideService(
                DatabaseOperationStore,
                operationStore as never
            ),
            Effect.provideService(
                DatabaseDependencyStore,
                dependencyStore as never
            ),
            Effect.provideService(HaStore, haStore as never),
            Effect.provideService(PitrStore, pitrStore as never),
            Effect.provideService(DockerEngine, docker as never),
            Effect.provideService(
                ManagedDatabaseService,
                managedService as never
            ),
            Effect.provideService(
                DatabaseBackupService,
                backupService as never
            ),
            Effect.provideService(
                BackupDestination,
                backupDestination as never
            ),
            Effect.provideService(PlatformSecret, platformSecret as never)
        )
    )

    return {
        service,
        operations,
        state,
        database,
        docker,
        managedStore,
        managedService,
        reconcile,
        backupDestination,
    }
}

function reasonOf(error: unknown): string {
    return (error as { reason?: string }).reason ?? String(error)
}

describe('managed-database lifecycle delete', () => {
    it('deletes only after the plan token matches, and closes the ledger row succeeded', async () => {
        const h = makeHarness()
        const plan = await Effect.runPromise(
            h.service.deletePlan({ databaseId: DATABASE_ID, actor: 'user-1' })
        )

        const result = await Effect.runPromise(
            h.service.delete({
                databaseId: DATABASE_ID,
                confirmationToken: plan.confirmationToken,
                keepVolume: true,
                actor: 'user-1',
            })
        )

        expect(result.success).toBe(true)
        expect(h.docker.swarmServices.remove).toHaveBeenCalled()
        expect(h.managedStore.remove).toHaveBeenCalledWith(DATABASE_ID)
        expect(h.operations).toHaveLength(1)
        expect(h.operations[0]?.kind).toBe('delete')
        expect(h.operations[0]?.status).toBe('succeeded')
        expect(h.operations[0]?.result?.volumeKept).toBe(true)
    })

    it('refuses with confirmation_required when no delete plan exists and removes nothing', async () => {
        const h = makeHarness()

        const error = await Effect.runPromise(
            Effect.flip(
                h.service.delete({
                    databaseId: DATABASE_ID,
                    confirmationToken: 'some-token',
                    keepVolume: true,
                    actor: 'user-1',
                })
            )
        )

        expect(reasonOf(error)).toContain('confirmation_required')
        expect(h.managedStore.remove).not.toHaveBeenCalled()
        expect(h.docker.swarmServices.remove).not.toHaveBeenCalled()
        expect(h.operations).toHaveLength(0)
    })

    it('refuses with confirmation_required when the token is missing and removes nothing', async () => {
        const h = makeHarness()
        await Effect.runPromise(
            h.service.deletePlan({ databaseId: DATABASE_ID, actor: 'user-1' })
        )

        const error = await Effect.runPromise(
            Effect.flip(
                h.service.delete({
                    databaseId: DATABASE_ID,
                    confirmationToken: '',
                    keepVolume: true,
                    actor: 'user-1',
                })
            )
        )

        expect(reasonOf(error)).toContain('confirmation_required')
        expect(h.managedStore.remove).not.toHaveBeenCalled()
        expect(h.docker.swarmServices.remove).not.toHaveBeenCalled()
        expect(h.operations[0]?.status).toBe('refused')
        expect(h.operations[0]?.errorCode).toBe('confirmation_required')
    })

    it('refuses with confirmation_invalid for an unknown token and removes nothing', async () => {
        const h = makeHarness()
        await Effect.runPromise(
            h.service.deletePlan({ databaseId: DATABASE_ID, actor: 'user-1' })
        )

        const error = await Effect.runPromise(
            Effect.flip(
                h.service.delete({
                    databaseId: DATABASE_ID,
                    confirmationToken: 'not-the-token',
                    keepVolume: true,
                    actor: 'user-1',
                })
            )
        )

        expect(reasonOf(error)).toContain('confirmation_invalid')
        expect(h.managedStore.remove).not.toHaveBeenCalled()
        expect(h.docker.swarmServices.remove).not.toHaveBeenCalled()
        expect(h.operations[0]?.status).toBe('refused')
        expect(h.operations[0]?.errorCode).toBe('confirmation_invalid')
    })

    it('refuses with confirmation_expired for an expired plan token and removes nothing', async () => {
        const h = makeHarness()
        const plan = await Effect.runPromise(
            h.service.deletePlan({ databaseId: DATABASE_ID, actor: 'user-1' })
        )
        // Expire the minted plan after the fact, as the clock would.
        h.operations[0]!.confirmationExpiresAt = new Date(Date.now() - 1000)

        const error = await Effect.runPromise(
            Effect.flip(
                h.service.delete({
                    databaseId: DATABASE_ID,
                    confirmationToken: plan.confirmationToken,
                    keepVolume: true,
                    actor: 'user-1',
                })
            )
        )

        expect(reasonOf(error)).toContain('confirmation_expired')
        expect(h.managedStore.remove).not.toHaveBeenCalled()
        expect(h.docker.swarmServices.remove).not.toHaveBeenCalled()
        expect(h.operations[0]?.status).toBe('refused')
        expect(h.operations[0]?.errorCode).toBe('confirmation_expired')
    })

    it('refuses with dependent_branches while branches exist and removes nothing', async () => {
        const h = makeHarness({ branches: 2 })
        const plan = await Effect.runPromise(
            h.service.deletePlan({ databaseId: DATABASE_ID, actor: 'user-1' })
        )
        expect(plan.dependents.branches).toBe(2)
        expect(plan.warnings.join(' ')).toMatch(/active branches/)

        const error = await Effect.runPromise(
            Effect.flip(
                h.service.delete({
                    databaseId: DATABASE_ID,
                    confirmationToken: plan.confirmationToken,
                    keepVolume: true,
                    actor: 'user-1',
                })
            )
        )

        expect(error).toBeInstanceOf(RuntimeConflict)
        expect(reasonOf(error)).toContain('dependent_branches')
        expect(h.managedStore.remove).not.toHaveBeenCalled()
        expect(h.docker.swarmServices.remove).not.toHaveBeenCalled()
        expect(h.operations[0]?.status).toBe('refused')
        expect(h.operations[0]?.errorCode).toBe('dependent_branches')
    })

    it('refuses with operation_in_progress while a backup is running and removes nothing', async () => {
        const h = makeHarness({
            executions: [{ id: EXECUTION_ID, status: 'running' }],
        })
        const plan = await Effect.runPromise(
            h.service.deletePlan({ databaseId: DATABASE_ID, actor: 'user-1' })
        )
        expect(plan.dependents.runningBackups).toBe(1)

        const error = await Effect.runPromise(
            Effect.flip(
                h.service.delete({
                    databaseId: DATABASE_ID,
                    confirmationToken: plan.confirmationToken,
                    keepVolume: true,
                    actor: 'user-1',
                })
            )
        )

        expect(reasonOf(error)).toContain('operation_in_progress')
        expect(h.managedStore.remove).not.toHaveBeenCalled()
        expect(h.docker.swarmServices.remove).not.toHaveBeenCalled()
        expect(h.operations[0]?.status).toBe('refused')
        expect(h.operations[0]?.errorCode).toBe('operation_in_progress')
    })

    it('warns on PITR and HA in the delete plan instead of acting silently', async () => {
        const h = makeHarness({ pitrEnabled: true, haEnabled: true })

        const plan = await Effect.runPromise(
            h.service.deletePlan({ databaseId: DATABASE_ID, actor: 'user-1' })
        )

        expect(plan.dependents.pitrEnabled).toBe(true)
        expect(plan.dependents.haEnabled).toBe(true)
        expect(plan.warnings.join('\n')).toMatch(/Point-in-time recovery/)
        expect(plan.warnings.join('\n')).toMatch(/High availability/)
    })
})

describe('managed-database lifecycle health', () => {
    it('reports ready only when the in-container probe answers, with the recorded status beside it', async () => {
        const h = makeHarness()

        const health = await Effect.runPromise(h.service.health(DATABASE_ID))

        expect(health.status).toBe('ready')
        expect(health.recordedStatus).toBe('running')
        expect(health.probe?.ok).toBe(true)
        expect(health.connections).toEqual({
            active: 3,
            max: 100,
            source: 'engine',
        })
        expect(health.replicas).toEqual({ desired: 1, running: 1 })
    })

    it('reports unreachable when the probe does not answer, even though the row says running', async () => {
        const h = makeHarness({ probeExitCode: 1 })

        const health = await Effect.runPromise(h.service.health(DATABASE_ID))

        expect(health.status).toBe('unreachable')
        expect(health.recordedStatus).toBe('running')
        expect(health.probe?.ok).toBe(false)
    })

    it('reports starting while a provisioning database task has not answered the probe', async () => {
        const h = makeHarness({
            database: makeDatabase({ status: 'provisioning' }),
            probeExitCode: 1,
        })

        const health = await Effect.runPromise(h.service.health(DATABASE_ID))

        expect(health.status).toBe('starting')
        expect(health.recordedStatus).toBe('provisioning')
    })

    it('reports stopped with no probe when no task runs', async () => {
        const h = makeHarness({
            database: makeDatabase({ status: 'stopped' }),
            runningTask: false,
        })

        const health = await Effect.runPromise(h.service.health(DATABASE_ID))

        expect(health.status).toBe('stopped')
        expect(health.recordedStatus).toBe('stopped')
        expect(health.probe).toBeNull()
        expect(health.replicas.running).toBe(0)
    })

    it('reports failed when the recorded status is failed and no task runs', async () => {
        const h = makeHarness({
            database: makeDatabase({ status: 'failed' }),
            runningTask: false,
        })

        const health = await Effect.runPromise(h.service.health(DATABASE_ID))

        expect(health.status).toBe('failed')
        expect(health.recordedStatus).toBe('failed')
    })
})

describe('managed-database lifecycle resize', () => {
    it('applies the limits through the provider and persists them only after it answered', async () => {
        const h = makeHarness()

        const operation = await Effect.runPromise(
            h.service.resize({
                databaseId: DATABASE_ID,
                cpuMillicores: 2000,
                memoryMb: 2048,
                actor: 'user-1',
            })
        )

        expect(operation.status).toBe('succeeded')
        expect(h.reconcile).toHaveBeenCalledTimes(1)
        const spec = (h.reconcile.mock.calls[0]?.[0] ?? {}) as {
            resourcesLimits?: { nanoCpus?: number; memoryBytes?: number }
            resourcesReservations?: { nanoCpus?: number; memoryBytes?: number }
        }
        expect(spec.resourcesLimits).toEqual({
            nanoCpus: 2_000_000_000,
            memoryBytes: 2048 * 1024 * 1024,
        })
        expect(spec.resourcesReservations).toEqual(spec.resourcesLimits)
        expect(h.managedStore.updateApplication).toHaveBeenCalledWith(
            DATABASE_ID,
            { cpuLimitMillicores: 2000, memoryLimitMb: 2048 }
        )
        expect(h.operations[0]?.status).toBe('succeeded')
        expect(h.operations[0]?.attempt).toBe(1)
    })

    it('reads back through the operations ledger', async () => {
        const h = makeHarness()
        await Effect.runPromise(
            h.service.resize({
                databaseId: DATABASE_ID,
                cpuMillicores: 1000,
                memoryMb: 512,
                actor: 'user-1',
            })
        )

        const page = await Effect.runPromise(
            h.service.operations({ databaseId: DATABASE_ID, limit: 25 })
        )

        expect(page.data).toHaveLength(1)
        expect(page.data[0]?.kind).toBe('resize')
        expect(page.data[0]?.status).toBe('succeeded')
    })

    it('refuses cpu out of bounds as a refused ledger row and never reconciles', async () => {
        const h = makeHarness()

        const error = await Effect.runPromise(
            Effect.flip(
                h.service.resize({
                    databaseId: DATABASE_ID,
                    cpuMillicores: 50,
                    memoryMb: 512,
                    actor: 'user-1',
                })
            )
        )

        expect(error).toBeInstanceOf(RuntimeInvalid)
        expect(reasonOf(error)).toMatch(/cpuMillicores/)
        expect(h.reconcile).not.toHaveBeenCalled()
        expect(h.managedStore.updateApplication).not.toHaveBeenCalled()
        expect(h.operations[0]?.status).toBe('refused')
        expect(h.operations[0]?.errorCode).toBe('resize_out_of_bounds')
    })

    it('refuses memory out of bounds as a refused ledger row and never reconciles', async () => {
        const h = makeHarness()

        const error = await Effect.runPromise(
            Effect.flip(
                h.service.resize({
                    databaseId: DATABASE_ID,
                    cpuMillicores: 1000,
                    memoryMb: 999_999,
                    actor: 'user-1',
                })
            )
        )

        expect(reasonOf(error)).toMatch(/memoryMb/)
        expect(h.reconcile).not.toHaveBeenCalled()
        expect(h.managedStore.updateApplication).not.toHaveBeenCalled()
        expect(h.operations[0]?.status).toBe('refused')
        expect(h.operations[0]?.errorCode).toBe('resize_out_of_bounds')
    })

    it('records a provider failure as failed and persists nothing', async () => {
        const h = makeHarness({ reconcileFails: true })

        const error = await Effect.runPromise(
            Effect.flip(
                h.service.resize({
                    databaseId: DATABASE_ID,
                    cpuMillicores: 2000,
                    memoryMb: 2048,
                    actor: 'user-1',
                })
            )
        )

        expect(error).toBeInstanceOf(RuntimeConflict)
        expect(h.managedStore.updateApplication).not.toHaveBeenCalled()
        expect(h.operations[0]?.status).toBe('failed')
        expect(h.operations[0]?.errorCode).toBe('provider_unavailable')
    })
})

describe('managed-database lifecycle engine upgrade', () => {
    it('refuses a major change with engine_upgrade_requires_restore and the manual path', async () => {
        const h = makeHarness()

        const error = await Effect.runPromise(
            Effect.flip(
                h.service.upgradeEngine({
                    databaseId: DATABASE_ID,
                    image: 'postgres:17-alpine',
                    actor: 'user-1',
                })
            )
        )

        expect(error).toBeInstanceOf(RuntimeInvalid)
        const reason = reasonOf(error)
        expect(reason).toContain('major 17')
        expect(reason).toMatch(/take a backup/)
        expect(reason).toMatch(/create a new managed database/)
        expect(reason).toMatch(/restore the backup into it/)
        expect(reason).toMatch(/switch the connection/)
        expect(h.reconcile).not.toHaveBeenCalled()
        expect(h.managedStore.updateApplication).not.toHaveBeenCalled()
        expect(h.operations[0]?.status).toBe('refused')
        expect(h.operations[0]?.errorCode).toBe(
            'engine_upgrade_requires_restore'
        )
    })

    it('refuses a different engine as engine_unsupported', async () => {
        const h = makeHarness()

        const error = await Effect.runPromise(
            Effect.flip(
                h.service.upgradeEngine({
                    databaseId: DATABASE_ID,
                    image: 'mysql:8.4',
                    actor: 'user-1',
                })
            )
        )

        expect(reasonOf(error)).toMatch(/same engine/)
        expect(h.reconcile).not.toHaveBeenCalled()
        expect(h.operations[0]?.status).toBe('refused')
        expect(h.operations[0]?.errorCode).toBe('engine_unsupported')
    })

    it('applies a same-major image update and persists it', async () => {
        const h = makeHarness()

        const operation = await Effect.runPromise(
            h.service.upgradeEngine({
                databaseId: DATABASE_ID,
                image: 'postgres:16.4-bookworm',
                actor: 'user-1',
            })
        )

        expect(operation.status).toBe('succeeded')
        expect(h.reconcile).toHaveBeenCalledTimes(1)
        expect(h.managedStore.updateApplication).toHaveBeenCalledWith(
            DATABASE_ID,
            { image: 'postgres:16.4-bookworm' }
        )
        expect(h.operations[0]?.result?.previousImage).toBe(
            'postgres:16-alpine'
        )
    })
})

describe('managed-database lifecycle credential rotation', () => {
    it('refuses Redis rotation as engine_unsupported and touches no credential', async () => {
        const h = makeHarness({
            database: makeDatabase({
                engine: 'redis',
                image: 'redis:7-alpine',
            }),
        })

        const error = await Effect.runPromise(
            Effect.flip(
                h.service.rotateCredentials({
                    databaseId: DATABASE_ID,
                    actor: 'user-1',
                })
            )
        )

        expect(error).toBeInstanceOf(RuntimeInvalid)
        expect(reasonOf(error)).toMatch(/Redis/)
        expect(h.docker.exec.run).not.toHaveBeenCalled()
        expect(h.managedStore.updatePassword).not.toHaveBeenCalled()
        expect(h.managedService.findRunningContainer).not.toHaveBeenCalled()
        expect(h.operations[0]?.status).toBe('refused')
        expect(h.operations[0]?.errorCode).toBe('engine_unsupported')
    })

    it('rotates a SQL password through the shared builder, seals it, and returns no credential', async () => {
        const h = makeHarness()

        const operation = await Effect.runPromise(
            h.service.rotateCredentials({
                databaseId: DATABASE_ID,
                actor: 'user-1',
            })
        )

        expect(operation.status).toBe('succeeded')
        expect(operation.kind).toBe('rotate_credentials')
        expect(h.docker.exec.run).toHaveBeenCalledTimes(1)
        const command = (h.docker.exec.run.mock.calls[0]?.[1] as string[]).join(
            ' '
        )
        expect(command).toMatch(/ALTER ROLE/)
        expect(h.state.storedPassword).toBeTruthy()
        expect(h.state.storedPassword).not.toBe(OLD_PASSWORD)
        expect(command).toContain(h.state.storedPassword!)
        expect(h.managedStore.updatePassword).toHaveBeenCalledWith(
            DATABASE_ID,
            h.state.storedPassword
        )
        // The ledger row records the rotation, never the password.
        expect(JSON.stringify(h.operations[0]?.result)).not.toContain(
            h.state.storedPassword!
        )
        expect(JSON.stringify(h.operations[0]?.result)).not.toContain(
            OLD_PASSWORD
        )
    })
})

function remoteState(
    overrides: Partial<BackupRemoteState> = {}
): BackupRemoteState {
    return {
        status: 'ok',
        destination: 's3://bucket/prefix',
        objectKey: 'managed-databases/db/execution.dbk',
        uploadedAt: NOW.toISOString(),
        sizeBytes: 128,
        etag: 'etag',
        error: null,
        ...overrides,
    }
}

function restorableExecution(input: {
    readonly sealed: Buffer
    readonly remote?: BackupRemoteState
    readonly storageKey?: string
}): Record<string, unknown> {
    return {
        id: EXECUTION_ID,
        databaseId: DATABASE_ID,
        scheduleId: null,
        status: 'succeeded',
        startedAt: NOW,
        finishedAt: NOW,
        sizeBytes: input.sealed.length,
        storageKey: input.storageKey ?? `${DATABASE_ID}/${EXECUTION_ID}.dbk`,
        checksum: backupChecksum(input.sealed),
        destination: 's3',
        remote: input.remote ?? notConfiguredRemote(),
        secondary: notConfiguredRemote(),
        encryption: 'aes-256-gcm',
        error: null,
        prunedCount: 0,
        lastDrill: null,
    }
}

describe('managed-database lifecycle restore', () => {
    const roots: string[] = []
    afterEach(async () => {
        // eslint-disable-next-line turbo/no-undeclared-env-vars -- test overrides runtime backup directory
        delete process.env.DATABASE_BACKUP_DIR
        await Promise.all(
            roots
                .splice(0)
                .map((root) => rm(root, { recursive: true, force: true }))
        )
    })

    async function emptyRoot(): Promise<string> {
        const root = await mkdtemp(join(tmpdir(), 'deployer-restore-'))
        roots.push(root)
        // eslint-disable-next-line turbo/no-undeclared-env-vars -- test overrides runtime backup directory
        process.env.DATABASE_BACKUP_DIR = root
        return root
    }

    it('restores from a verified offsite copy when the local artifact is missing', async () => {
        await emptyRoot()
        const sealed = sealBackup(Buffer.from('dump-bytes'), PLATFORM_SECRET)
        const destination = fakeBackupDestination({
            download: () => Effect.succeed(sealed),
        })
        const h = makeHarness({ backupDestination: destination })
        h.managedStore.findExecution.mockImplementation(() =>
            Effect.succeed(
                restorableExecution({
                    sealed,
                    remote: remoteState(),
                })
            )
        )

        const operation = await Effect.runPromise(
            h.service.restore({
                databaseId: DATABASE_ID,
                executionId: EXECUTION_ID,
                actor: 'user-1',
            })
        )

        expect(operation.status).toBe('succeeded')
        expect(h.operations[0]?.errorCode).toBeNull()
        expect(destination.download).toHaveBeenCalledWith(
            remoteState().objectKey,
            'primary'
        )
        expect(h.docker.exec.run).toHaveBeenCalled()
    })

    it('refuses a restore as backup_missing when local and remote copies are gone', async () => {
        await emptyRoot()
        const sealed = sealBackup(Buffer.from('dump-bytes'), PLATFORM_SECRET)
        const h = makeHarness()
        h.managedStore.findExecution.mockImplementation(() =>
            Effect.succeed(restorableExecution({ sealed }))
        )

        const error = await Effect.runPromise(
            Effect.flip(
                h.service.restore({
                    databaseId: DATABASE_ID,
                    executionId: EXECUTION_ID,
                    actor: 'user-1',
                })
            )
        )

        expect(error).toBeInstanceOf(RuntimeNotFound)
        expect(reasonOf(error)).toMatch(/missing from local storage/)
        expect(h.operations[0]?.status).toBe('refused')
        expect(h.operations[0]?.errorCode).toBe('backup_missing')
        expect(h.docker.exec.run).not.toHaveBeenCalled()
    })

    it('refuses a corrupt remote copy as backup_not_restorable', async () => {
        await emptyRoot()
        const sealed = sealBackup(Buffer.from('dump-bytes'), PLATFORM_SECRET)
        const destination = fakeBackupDestination({
            download: () => Effect.succeed(Buffer.from('tampered')),
        })
        const h = makeHarness({ backupDestination: destination })
        h.managedStore.findExecution.mockImplementation(() =>
            Effect.succeed(
                restorableExecution({ sealed, remote: remoteState() })
            )
        )

        const error = await Effect.runPromise(
            Effect.flip(
                h.service.restore({
                    databaseId: DATABASE_ID,
                    executionId: EXECUTION_ID,
                    actor: 'user-1',
                })
            )
        )

        expect(error).toBeInstanceOf(RuntimeConflict)
        expect(reasonOf(error)).toContain('does not match the recorded SHA-256')
        expect(h.operations[0]?.status).toBe('refused')
        expect(h.operations[0]?.errorCode).toBe('backup_not_restorable')
        expect(h.docker.exec.run).not.toHaveBeenCalled()
    })

    it('refuses a Redis restore as restore_unsupported before touching any artifact', async () => {
        const h = makeHarness({
            database: makeDatabase({
                engine: 'redis',
                image: 'redis:7-alpine',
            }),
        })

        const error = await Effect.runPromise(
            Effect.flip(
                h.service.restore({
                    databaseId: DATABASE_ID,
                    executionId: EXECUTION_ID,
                    actor: 'user-1',
                })
            )
        )

        expect(error).toBeInstanceOf(RuntimeInvalid)
        expect(reasonOf(error)).toMatch(/Redis/)
        expect(h.managedStore.findExecution).not.toHaveBeenCalled()
        expect(h.docker.exec.run).not.toHaveBeenCalled()
        expect(h.operations[0]?.status).toBe('refused')
        expect(h.operations[0]?.errorCode).toBe('restore_unsupported')
    })

    it('refuses a restore of a missing backup as backup_missing', async () => {
        const h = makeHarness()

        const error = await Effect.runPromise(
            Effect.flip(
                h.service.restore({
                    databaseId: DATABASE_ID,
                    executionId: EXECUTION_ID,
                    actor: 'user-1',
                })
            )
        )

        expect(error).toBeInstanceOf(RuntimeNotFound)
        expect(reasonOf(error)).toMatch(/was not found/)
        expect(h.docker.exec.run).not.toHaveBeenCalled()
        expect(h.operations[0]?.status).toBe('refused')
        expect(h.operations[0]?.errorCode).toBe('backup_missing')
    })
})

describe('managed-database lifecycle backup ledger', () => {
    const execution = (status: string, error: string | null) => ({
        id: EXECUTION_ID,
        databaseId: DATABASE_ID,
        scheduleId: null,
        status,
        startedAt: NOW,
        finishedAt: NOW,
        sizeBytes: 0,
        storageKey: null,
        checksum: null,
        destination: 'local',
        remote: notConfiguredRemote(),
        secondary: notConfiguredRemote(),
        encryption: 'aes-256-gcm',
        error,
        prunedCount: 0,
        lastDrill: null,
    })

    it('records a succeeded backup execution as a succeeded operation', async () => {
        const succeeded = execution('succeeded', null)
        const h = makeHarness({ backupExecution: succeeded })

        const result = await Effect.runPromise(
            h.service.backup({ databaseId: DATABASE_ID, actor: 'user-1' })
        )

        expect(result).toEqual(succeeded)
        expect(h.operations[0]?.kind).toBe('backup')
        expect(h.operations[0]?.status).toBe('succeeded')
    })

    it('records a failed backup execution as failed with backup_failed, never as success', async () => {
        const h = makeHarness({
            backupExecution: execution('failed', 'dump command failed'),
        })

        const error = await Effect.runPromise(
            Effect.flip(
                h.service.backup({ databaseId: DATABASE_ID, actor: 'user-1' })
            )
        )

        expect(error).toBeInstanceOf(RuntimeConflict)
        expect(reasonOf(error)).toContain('dump command failed')
        expect(h.operations[0]?.status).toBe('failed')
        expect(h.operations[0]?.errorCode).toBe('backup_failed')
    })
})
