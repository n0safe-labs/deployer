import { Effect, Stream } from 'effect'
import { of } from 'rxjs'
import { describe, expect, it, vi } from 'vitest'

import { provideTo } from '@n0safe-labs/effect-core'

import { DatabasePort } from '@deployer/shared/core/modules/database/storage'

import { DatabasesClientsPort } from '../databases.clients.port'

import { DatabasesService } from './databases.service'

const DATABASE_ID = '11111111-1111-4111-8111-111111111111'

function makeService(runtime: Record<string, unknown>) {
    // The reveal now asks identity for a critical step-up first; every other
    // screen method talks to runtime. Keep the fake shaped per service.
    const effectFor = vi.fn((name: string) =>
        name === 'identity'
            ? { status: () => Effect.succeed({ critical: true }) }
            : runtime
    )
    const service = provideTo(new DatabasesService.live(), (effect) =>
        effect.pipe(
            Effect.provideService(DatabasesClientsPort, {
                effectFor,
            } as never),
            Effect.provideService(DatabasePort, {} as never)
        )
    )
    return { service, effectFor, runtime }
}

describe('the managed-database forwarding surface', () => {
    it('forwards the list input and returns the runtime page unchanged', async () => {
        const page = {
            items: [],
            total: 0,
            page: 1,
            limit: 20,
        }
        const list = vi.fn(() => Effect.succeed(page))
        const { service, effectFor } = makeService({ list })

        const input = {
            query: {
                filter: {
                    projectId: {
                        operator: 'eq' as const,
                        value: '22222222-2222-4222-8222-222222222222',
                    },
                },
                limit: 20,
                offset: 0,
            },
        }
        const result = await Effect.runPromise(service.list(input))

        expect(effectFor).toHaveBeenCalledWith('runtime', expect.anything())
        expect(list).toHaveBeenCalledWith(input)
        expect(result).toBe(page)
    })

    it('forwards the one-time connection string unchanged and never reshapes it', async () => {
        const reveal = {
            url: 'postgres://app:secret@db:5432/app',
            host: 'db',
            port: 5432,
            database: 'app',
            username: 'app',
            password: 'secret',
            publicPort: null,
        }
        const connectionString = vi.fn(() => Effect.succeed(reveal))
        const { service } = makeService({ connectionString })

        // The action route is path-only: an empty body is dropped by the builder.
        const result = await Effect.runPromise(
            service.connectionString({
                params: { id: DATABASE_ID },
            })
        )

        expect(connectionString).toHaveBeenCalledWith({
            params: { id: DATABASE_ID },
        })
        expect(result).toBe(reveal)
        expect(result.url).toContain('secret')
    })

    it('passes a create body, a lifecycle action and a PITR restore through verbatim', async () => {
        const created = { id: DATABASE_ID }
        const running = { id: DATABASE_ID, status: 'running' }
        const restored = { databaseId: DATABASE_ID, message: 'restored' }
        const runtime = {
            create: vi.fn(() => Effect.succeed(created)),
            start: vi.fn(() => Effect.succeed(running)),
            pitrRestore: vi.fn(() => Effect.succeed(restored)),
        }
        const { service } = makeService(runtime)

        const body = {
            projectId: '22222222-2222-4222-8222-222222222222',
            name: 'app-db',
            engine: 'postgres' as const,
        }
        await expect(Effect.runPromise(service.create(body))).resolves.toBe(
            created
        )
        // Same path-only action shape as `connectionString`.
        await expect(
            Effect.runPromise(
                service.start({
                    params: { id: DATABASE_ID },
                })
            )
        ).resolves.toBe(running)

        const restore = {
            targetTime: new Date('2026-12-07T10:00:00.000Z'),
            confirm: true,
        }
        await expect(
            Effect.runPromise(
                service.pitrRestore({
                    params: { id: DATABASE_ID },
                    body: restore,
                })
            )
        ).resolves.toBe(restored)

        expect(runtime.create).toHaveBeenCalledWith(body)
        expect(runtime.start).toHaveBeenCalledWith({
            params: { id: DATABASE_ID },
        })
        expect(runtime.pitrRestore).toHaveBeenCalledWith({
            params: { id: DATABASE_ID },
            body: restore,
        })
    })

    it('forwards the import, its history and the connection helper unchanged', async () => {
        const execution = {
            id: DATABASE_ID,
            databaseId: DATABASE_ID,
            engine: 'postgres' as const,
            filename: 'orders.sql',
            sizeBytes: 128,
            mode: 'append' as const,
            status: 'succeeded' as const,
            startedAt: new Date('2026-12-08T12:00:00.000Z'),
            finishedAt: new Date('2026-12-08T12:00:01.000Z'),
            error: null,
        }
        const history = { data: [execution] }
        const helper = {
            engine: 'postgres' as const,
            host: 'db',
            port: 5432,
            database: 'app',
            username: 'app',
            publicPort: null,
            urlTemplate: 'postgresql://app:<password>@db:5432/app',
            envSnippet:
                "DATABASE_URL='postgresql://app:<password>@db:5432/app'",
            commands: [
                {
                    id: 'psql',
                    label: 'psql',
                    command: 'psql "$DATABASE_URL"',
                },
            ],
            note: 'Replace <password>.',
        }
        const runtime = {
            importDump: vi.fn(() => Effect.succeed(execution)),
            importExecutionList: vi.fn(() => Effect.succeed(history)),
            connectionHelper: vi.fn(() => Effect.succeed(helper)),
        }
        const { service, effectFor } = makeService(runtime)

        const body = {
            filename: 'orders.sql',
            content: 'Q1JFQVRFIFRBQkxF',
            replace: false,
            confirm: false,
        }
        await expect(
            Effect.runPromise(
                service.importDump({
                    params: { id: DATABASE_ID },
                    body,
                })
            )
        ).resolves.toBe(execution)
        await expect(
            Effect.runPromise(
                service.importExecutionList({
                    params: { id: DATABASE_ID },
                    query: { limit: 20 },
                })
            )
        ).resolves.toBe(history)
        await expect(
            Effect.runPromise(
                service.connectionHelper({
                    params: { id: DATABASE_ID },
                })
            )
        ).resolves.toBe(helper)

        expect(effectFor).toHaveBeenCalledWith('runtime', expect.anything())
        expect(runtime.importDump).toHaveBeenCalledWith({
            params: { id: DATABASE_ID },
            body,
        })
        expect(runtime.importExecutionList).toHaveBeenCalledWith({
            params: { id: DATABASE_ID },
            query: { limit: 20 },
        })
        expect(JSON.stringify(helper)).not.toMatch(/"password"\s*:/)
    })

    it('forwards the accepted import as a stream until the runtime ends it', async () => {
        const execution = {
            id: '22222222-2222-4222-8222-222222222222',
            databaseId: DATABASE_ID,
            engine: 'postgres' as const,
            filename: 'orders.sql',
            sizeBytes: 128,
            mode: 'append' as const,
            status: 'succeeded' as const,
            startedAt: new Date('2026-12-08T12:00:00.000Z'),
            finishedAt: new Date('2026-12-08T12:00:01.000Z'),
            error: null,
        }
        const importExecutionStream = vi.fn(() => Effect.succeed(of(execution)))
        const { service } = makeService({ importExecutionStream })

        const rows = await Effect.runPromise(
            Effect.gen(function* () {
                const stream = yield* service.importExecutionStream({
                    params: {
                        id: DATABASE_ID,
                        executionId: execution.id,
                    },
                })
                return yield* Stream.runCollect(stream)
            })
        )

        expect([...rows]).toEqual([execution])
        expect(importExecutionStream).toHaveBeenCalledWith({
            params: { id: DATABASE_ID, executionId: execution.id },
        })
    })

    it('forwards backup scheduling and execution reads unchanged', async () => {
        const schedules = { data: [] }
        const executions = { data: [] }
        const runtime = {
            backupScheduleList: vi.fn(() => Effect.succeed(schedules)),
            backupExecutionList: vi.fn(() => Effect.succeed(executions)),
        }
        const { service } = makeService(runtime)

        await expect(
            Effect.runPromise(
                service.backupScheduleList({
                    query: { databaseId: DATABASE_ID },
                })
            )
        ).resolves.toBe(schedules)
        await expect(
            Effect.runPromise(
                service.backupExecutionList({
                    query: { databaseId: DATABASE_ID, limit: 50 },
                })
            )
        ).resolves.toBe(executions)

        expect(runtime.backupScheduleList).toHaveBeenCalledWith({
            query: { databaseId: DATABASE_ID },
        })
        expect(runtime.backupExecutionList).toHaveBeenCalledWith({
            query: { databaseId: DATABASE_ID, limit: 50 },
        })
    })

    it('forwards the confirmed delete body and the lifecycle reads unchanged', async () => {
        const deleted = {
            success: true as const,
            message: 'Database removed; volume db-vol was kept',
            operationId: DATABASE_ID,
            warnings: ['The data volume was kept'],
        }
        const health = {
            databaseId: DATABASE_ID,
            status: 'ready' as const,
            recordedStatus: 'running' as const,
            replicas: { desired: 1, running: 1 },
            probe: { ok: true, detail: 'postgres answered', latencyMs: 4 },
            connections: { active: 2, max: 100, source: 'engine' as const },
            checkedAt: '2026-12-13T12:00:00.000Z',
        }
        const operations = { data: [] }
        const runtime = {
            delete: vi.fn(() => Effect.succeed(deleted)),
            health: vi.fn(() => Effect.succeed(health)),
            operations: vi.fn(() => Effect.succeed(operations)),
        }
        const { service } = makeService(runtime)

        const body = {
            confirmationToken: 'one-shot-token',
            keepVolume: true,
        }
        await expect(
            Effect.runPromise(
                service.remove({
                    params: { id: DATABASE_ID },
                    body,
                })
            )
        ).resolves.toBe(deleted)
        await expect(
            Effect.runPromise(service.health({ params: { id: DATABASE_ID } }))
        ).resolves.toBe(health)
        await expect(
            Effect.runPromise(
                service.operations({
                    params: { id: DATABASE_ID },
                    query: { limit: 25 },
                })
            )
        ).resolves.toBe(operations)

        expect(runtime.delete).toHaveBeenCalledWith({
            params: { id: DATABASE_ID },
            body,
        })
        expect(runtime.health).toHaveBeenCalledWith({
            params: { id: DATABASE_ID },
        })
        expect(JSON.stringify(deleted)).not.toMatch(/one-shot-token/)
    })

    it('forwards resize, engine upgrade, credential rotation, restore and the delete plan unchanged', async () => {
        const operation = {
            id: DATABASE_ID,
            databaseId: DATABASE_ID,
            databaseName: 'orders',
            kind: 'resize',
            status: 'succeeded',
            actor: 'user-1',
            attempt: 1,
            params: { cpuMillicores: 2000, memoryMb: 2048 },
            result: { cpuMillicores: 2000, memoryMb: 2048 },
            errorCode: null,
            error: null,
            startedAt: new Date('2026-12-13T12:00:00.000Z'),
            finishedAt: new Date('2026-12-13T12:00:01.000Z'),
            createdAt: new Date('2026-12-13T12:00:00.000Z'),
        }
        const deleted = {
            success: true as const,
            message: 'Database removed; volume db-vol was kept',
            operationId: DATABASE_ID,
            warnings: [],
        }
        const plan = {
            databaseId: DATABASE_ID,
            databaseName: 'orders',
            confirmationToken: 'one-shot-token',
            expiresAt: '2026-12-13T12:10:00.000Z',
            volumeName: 'db-vol',
            dependents: {
                branches: 0,
                backupSchedules: 0,
                runningBackups: 0,
                pitrEnabled: false,
                haEnabled: false,
            },
            warnings: [],
        }
        const runtime = {
            resize: vi.fn(() => Effect.succeed(operation)),
            upgradeEngine: vi.fn(() => Effect.succeed(operation)),
            rotateCredentials: vi.fn(() => Effect.succeed(operation)),
            restore: vi.fn(() => Effect.succeed(operation)),
            deletePlan: vi.fn(() => Effect.succeed(plan)),
            operation: vi.fn(() => Effect.succeed(operation)),
            delete: vi.fn(() => Effect.succeed(deleted)),
        }
        const { service } = makeService(runtime)

        await expect(
            Effect.runPromise(
                service.resize({
                    params: { id: DATABASE_ID },
                    body: { cpuMillicores: 2000, memoryMb: 2048 },
                })
            )
        ).resolves.toBe(operation)
        await expect(
            Effect.runPromise(
                service.upgradeEngine({
                    params: { id: DATABASE_ID },
                    body: { image: 'postgres:16.4-bookworm' },
                })
            )
        ).resolves.toBe(operation)
        await expect(
            Effect.runPromise(
                service.rotateCredentials({ params: { id: DATABASE_ID } })
            )
        ).resolves.toBe(operation)
        await expect(
            Effect.runPromise(
                service.restore({
                    params: { id: DATABASE_ID },
                    body: {
                        executionId: '33333333-3333-4333-8333-333333333333',
                        confirm: true,
                    },
                })
            )
        ).resolves.toBe(operation)
        await expect(
            Effect.runPromise(
                service.deletePlan({ params: { id: DATABASE_ID } })
            )
        ).resolves.toBe(plan)
        await expect(
            Effect.runPromise(
                service.operation({
                    params: { id: DATABASE_ID, operationId: DATABASE_ID },
                })
            )
        ).resolves.toBe(operation)
        await expect(
            Effect.runPromise(
                service.remove({
                    params: { id: DATABASE_ID },
                    body: {
                        confirmationToken: 'one-shot-token',
                        keepVolume: true,
                    },
                })
            )
        ).resolves.toBe(deleted)

        expect(runtime.resize).toHaveBeenCalledWith({
            params: { id: DATABASE_ID },
            body: { cpuMillicores: 2000, memoryMb: 2048 },
        })
        expect(runtime.upgradeEngine).toHaveBeenCalledWith({
            params: { id: DATABASE_ID },
            body: { image: 'postgres:16.4-bookworm' },
        })
        expect(runtime.rotateCredentials).toHaveBeenCalledWith({
            params: { id: DATABASE_ID },
        })
        expect(runtime.restore).toHaveBeenCalledWith({
            params: { id: DATABASE_ID },
            body: {
                executionId: '33333333-3333-4333-8333-333333333333',
                confirm: true,
            },
        })
        expect(runtime.deletePlan).toHaveBeenCalledWith({
            params: { id: DATABASE_ID },
        })
        expect(runtime.operation).toHaveBeenCalledWith({
            params: { id: DATABASE_ID, operationId: DATABASE_ID },
        })
        expect(runtime.delete).toHaveBeenCalledWith({
            params: { id: DATABASE_ID },
            body: { confirmationToken: 'one-shot-token', keepVolume: true },
        })
        expect(JSON.stringify(operation)).not.toMatch(/password/i)
        expect(JSON.stringify(deleted)).not.toMatch(/one-shot-token/)
    })

    it('forwards backup schedule update, pause/resume, events and destination status unchanged', async () => {
        const detail = {
            id: '33333333-3333-4333-8333-333333333333',
            databaseId: DATABASE_ID,
            cron: '0 3 * * *',
            retentionDays: 14,
            pausedAt: null,
            destination: 's3' as const,
        }
        const events = { data: [] }
        const destination = {
            state: 'verified',
            configured: true,
            verifiedAt: '2026-12-14T03:00:00.000Z',
            message: 'offsite copy verified',
        }
        const runtime = {
            backupScheduleUpdate: vi.fn(() => Effect.succeed(detail)),
            backupSchedulePause: vi.fn(() => Effect.succeed(detail)),
            backupScheduleResume: vi.fn(() => Effect.succeed(detail)),
            backupScheduleEvents: vi.fn(() => Effect.succeed(events)),
            backupDestinationStatus: vi.fn(() => Effect.succeed(destination)),
        }
        const { service, effectFor } = makeService(runtime)

        const update = {
            params: { id: detail.id },
            body: {
                cron: '0 3 * * *',
                retentionDays: 14,
                destination: 's3' as const,
            },
        }
        await expect(
            Effect.runPromise(service.backupScheduleUpdate(update))
        ).resolves.toBe(detail)
        await expect(
            Effect.runPromise(
                service.backupSchedulePause({ params: { id: detail.id } })
            )
        ).resolves.toBe(detail)
        await expect(
            Effect.runPromise(
                service.backupScheduleResume({ params: { id: detail.id } })
            )
        ).resolves.toBe(detail)
        await expect(
            Effect.runPromise(
                service.backupScheduleEvents({
                    params: { id: DATABASE_ID },
                    query: { limit: 20 },
                })
            )
        ).resolves.toBe(events)
        await expect(
            Effect.runPromise(
                service.backupDestinationStatus({ params: { id: DATABASE_ID } })
            )
        ).resolves.toBe(destination)

        expect(effectFor).toHaveBeenCalledWith('runtime', expect.anything())
        expect(runtime.backupScheduleUpdate).toHaveBeenCalledWith(update)
        expect(runtime.backupSchedulePause).toHaveBeenCalledWith({
            params: { id: detail.id },
        })
        expect(runtime.backupScheduleResume).toHaveBeenCalledWith({
            params: { id: detail.id },
        })
        expect(runtime.backupScheduleEvents).toHaveBeenCalledWith({
            params: { id: DATABASE_ID },
            query: { limit: 20 },
        })
        expect(runtime.backupDestinationStatus).toHaveBeenCalledWith({
            params: { id: DATABASE_ID },
        })
    })

    it('propagates a typed runtime refusal for the backup controls unchanged', async () => {
        const refusal = {
            _tag: 'DatabaseBackupDestinationUnavailable',
            message: 'the destination cannot be reached',
        }
        const runtime = {
            backupScheduleUpdate: vi.fn(() => Effect.fail(refusal)),
            backupScheduleEvents: vi.fn(() => Effect.fail(refusal)),
            backupDestinationStatus: vi.fn(() => Effect.fail(refusal)),
        }
        const { service } = makeService(runtime)

        await expect(
            Effect.runPromise(
                service.backupScheduleUpdate({
                    params: { id: '33333333-3333-4333-8333-333333333333' },
                    body: { retentionDays: 30 },
                })
            )
        ).rejects.toBe(refusal)
        await expect(
            Effect.runPromise(
                service.backupScheduleEvents({
                    params: { id: DATABASE_ID },
                })
            )
        ).rejects.toBe(refusal)
        await expect(
            Effect.runPromise(
                service.backupDestinationStatus({
                    params: { id: DATABASE_ID },
                })
            )
        ).rejects.toBe(refusal)
    })

    it('forwards HA update, PITR history/rollback and volume schedule procedures verbatim', async () => {
        const haStatus = { databaseId: DATABASE_ID, status: 'active' }
        const history = { databaseId: DATABASE_ID, restores: [] }
        const rollback = {
            databaseId: DATABASE_ID,
            restorePointId: DATABASE_ID,
            restoredVolume: 'v-old',
            leftVolume: 'v-new',
            rolledBackAt: new Date(),
            message: 'rolled back',
        }
        const schedule = {
            id: DATABASE_ID,
            serviceId: DATABASE_ID,
            volumeName: 'vol',
            cron: '0 3 * * *',
            enabled: true,
            retention: 7,
            lastRunAt: null,
            nextRunAt: null,
            lastStatus: null,
            lastError: null,
            createdBy: 'user-1',
            updatedBy: 'user-1',
            createdAt: new Date(),
            updatedAt: new Date(),
        }
        const scheduleList = { data: [schedule] }
        const run = { id: DATABASE_ID, status: 'succeeded' }
        const runList = { data: [run] }
        const runtime = {
            haUpdate: vi.fn(() => Effect.succeed(haStatus)),
            pitrRestoreHistory: vi.fn(() => Effect.succeed(history)),
            pitrRollback: vi.fn(() => Effect.succeed(rollback)),
            volumeBackupScheduleList: vi.fn(() => Effect.succeed(scheduleList)),
            volumeBackupScheduleCreate: vi.fn(() => Effect.succeed(schedule)),
            volumeBackupScheduleUpdate: vi.fn(() => Effect.succeed(schedule)),
            volumeBackupScheduleDelete: vi.fn(() =>
                Effect.succeed({ success: true, id: DATABASE_ID, message: 'x' })
            ),
            volumeBackupScheduleRun: vi.fn(() =>
                Effect.succeed({ schedule, run })
            ),
            volumeBackupScheduleRuns: vi.fn(() => Effect.succeed(runList)),
        }
        const { service } = makeService(runtime)

        await expect(
            Effect.runPromise(
                service.haUpdate({
                    params: { id: DATABASE_ID },
                    body: { autoFailover: true, standbyCount: 2 },
                })
            )
        ).resolves.toBe(haStatus)
        await expect(
            Effect.runPromise(
                service.pitrRestoreHistory({
                    params: { id: DATABASE_ID },
                    query: { limit: 10 },
                })
            )
        ).resolves.toBe(history)
        await expect(
            Effect.runPromise(
                service.pitrRollback({
                    params: { id: DATABASE_ID },
                    body: { confirm: true },
                })
            )
        ).resolves.toBe(rollback)
        await expect(
            Effect.runPromise(
                service.volumeBackupScheduleList({
                    query: { serviceId: DATABASE_ID, limit: 20 },
                })
            )
        ).resolves.toBe(scheduleList)
        await expect(
            Effect.runPromise(
                service.volumeBackupScheduleCreate({
                    serviceId: DATABASE_ID,
                    volumeName: 'vol',
                    cron: '0 3 * * *',
                })
            )
        ).resolves.toBe(schedule)
        await expect(
            Effect.runPromise(
                service.volumeBackupScheduleUpdate({
                    params: { id: DATABASE_ID },
                    body: { enabled: false },
                })
            )
        ).resolves.toBe(schedule)
        await expect(
            Effect.runPromise(
                service.volumeBackupScheduleDelete({
                    params: { id: DATABASE_ID },
                })
            )
        ).resolves.toMatchObject({ success: true })
        await expect(
            Effect.runPromise(
                service.volumeBackupScheduleRun({
                    params: { id: DATABASE_ID },
                })
            )
        ).resolves.toMatchObject({ schedule, run })
        await expect(
            Effect.runPromise(
                service.volumeBackupScheduleRuns({
                    params: { id: DATABASE_ID },
                    query: { limit: 10 },
                })
            )
        ).resolves.toBe(runList)
    })

    it('forwards the non-Docker managed database lifecycle surface unchanged', async () => {
        const outcome = {
            operation: {
                id: DATABASE_ID,
                organizationId: 'org-1',
                managedDatabaseId: DATABASE_ID,
                provider: 'kubernetes' as const,
                operation: 'provision' as const,
                status: 'succeeded' as const,
                idempotencyKey: 'key-1',
                requestHash: 'a'.repeat(64),
                externalName: 'deployer-db-1111111111111111',
                externalUid: null,
                refusalCode: null,
                dependency: null,
                manualPath: null,
                error: null,
                result: {},
                startedAt: new Date('2026-01-05T00:00:00.000Z'),
                finishedAt: new Date('2026-01-05T00:00:01.000Z'),
                createdAt: new Date('2026-01-05T00:00:00.000Z'),
            },
            resource: null,
        }
        const resources = { data: [] }
        const runtime = {
            nonDockerProvision: vi.fn(() => Effect.succeed(outcome)),
            nonDockerUpdate: vi.fn(() => Effect.succeed(outcome)),
            nonDockerDelete: vi.fn(() => Effect.succeed(outcome)),
            nonDockerReconcile: vi.fn(() => Effect.succeed(outcome)),
            nonDockerStatus: vi.fn(() => Effect.succeed(outcome)),
            nonDockerResources: vi.fn(() => Effect.succeed(resources)),
        }
        const { service, effectFor } = makeService(runtime)

        const body = {
            provider: 'kubernetes' as const,
            namespace: 'prod',
            idempotencyKey: 'key-1',
        }
        await expect(
            Effect.runPromise(
                service.nonDockerProvision({
                    params: { id: DATABASE_ID },
                    body,
                })
            )
        ).resolves.toBe(outcome)
        await expect(
            Effect.runPromise(
                service.nonDockerUpdate({
                    params: { id: DATABASE_ID },
                    body,
                })
            )
        ).resolves.toBe(outcome)
        await expect(
            Effect.runPromise(
                service.nonDockerDelete({
                    params: { id: DATABASE_ID },
                    body,
                })
            )
        ).resolves.toBe(outcome)
        await expect(
            Effect.runPromise(
                service.nonDockerReconcile({
                    params: { id: DATABASE_ID },
                    body,
                })
            )
        ).resolves.toBe(outcome)
        await expect(
            Effect.runPromise(
                service.nonDockerStatus({
                    params: { id: DATABASE_ID },
                    query: { provider: 'kubernetes', idempotencyKey: 'key-1' },
                })
            )
        ).resolves.toBe(outcome)
        await expect(
            Effect.runPromise(
                service.nonDockerResources({
                    query: { managedDatabaseId: DATABASE_ID },
                })
            )
        ).resolves.toBe(resources)

        expect(effectFor).toHaveBeenCalledWith('runtime', expect.anything())
        expect(runtime.nonDockerProvision).toHaveBeenCalledWith({
            params: { id: DATABASE_ID },
            body,
        })
        expect(runtime.nonDockerUpdate).toHaveBeenCalledWith({
            params: { id: DATABASE_ID },
            body,
        })
        expect(runtime.nonDockerDelete).toHaveBeenCalledWith({
            params: { id: DATABASE_ID },
            body,
        })
        expect(runtime.nonDockerReconcile).toHaveBeenCalledWith({
            params: { id: DATABASE_ID },
            body,
        })
        expect(runtime.nonDockerStatus).toHaveBeenCalledWith({
            params: { id: DATABASE_ID },
            query: { provider: 'kubernetes', idempotencyKey: 'key-1' },
        })
        expect(runtime.nonDockerResources).toHaveBeenCalledWith({
            query: { managedDatabaseId: DATABASE_ID },
        })
    })
})
