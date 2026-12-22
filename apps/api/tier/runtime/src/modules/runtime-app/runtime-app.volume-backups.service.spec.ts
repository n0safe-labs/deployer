import { createHash } from 'node:crypto'
import {
    mkdtempSync,
    mkdirSync,
    readFileSync,
    rmSync,
    statSync,
    writeFileSync,
} from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import { Context, Effect } from 'effect'
import { afterEach, describe, expect, it, vi } from 'vitest'

import type { WorkloadAssertionClaims } from '@deployer/runtime-app-contracts'
import type {
    RuntimeAppVolumeBackupRow,
    RuntimeAppVolumeBackupRunRow,
} from '@deployer/schema/global/runtime/runtime-app-volume-backups'

import { RuntimeAppG03Error } from './runtime-app.g03.errors'
import {
    RuntimeAppG03Repository,
    type RuntimeAppG03RepositoryShape,
} from './runtime-app.g03.repository'
import { NativeVolumeSnapshotPort } from './runtime-app.native-volume-snapshots.port'
import {
    backupConflict,
    backupPrecondition,
} from './runtime-app.volume-backups.errors'
import {
    RuntimeVolumeBackupStoreLive,
    RuntimeVolumeBackupStorePort,
    RuntimeVolumeBackupStatePort,
    type RuntimeVolumeBackupStoreShape,
} from './runtime-app.volume-backups.ports'
import {
    RuntimeAppVolumeBackupsRepository,
    type RuntimeAppVolumeBackupAuditEvent,
    type RuntimeAppVolumeBackupsRepositoryShape,
} from './runtime-app.volume-backups.repository'
import { RuntimeAppVolumeBackupsService } from './runtime-app.volume-backups.service'

import type { WorkloadStorageSource } from './runtime-app.g03.rules'

const NOW = new Date('2026-01-05T00:00:00.000Z')
const OTHER_ID = '99999999-9999-4999-8999-999999999999'

const claims: WorkloadAssertionClaims = {
    v: 1,
    kind: 'workload-delegation',
    aud: 'runtime',
    sub: 'wl_1',
    serviceId: '11111111-1111-4111-8111-111111111111',
    deploymentId: '22222222-2222-4222-8222-222222222222',
    node: 'node_a',
    projectId: '33333333-3333-4333-8333-333333333333',
    organizationId: '44444444-4444-4444-8444-444444444444',
    environment: 'production',
    environmentId: '55555555-5555-4555-8555-555555555555',
    scopes: ['storage.read', 'storage.write'],
    act: 'node-agent',
    jti: 'jti_1',
    requestId: 'req_1',
    traceparent: '00-4bf92f3577b34da6a3ce929d0e0e4736-00f067aa0ba902b7-01',
    iat: 1_800_000_000,
    exp: 1_800_000_060,
}

function storageSource(
    overrides: Partial<WorkloadStorageSource> = {}
): WorkloadStorageSource {
    return {
        deployment: {
            id: claims.deploymentId,
            organizationId: claims.organizationId,
            serviceId: claims.serviceId,
            environment: claims.environment,
            environmentId: claims.environmentId,
            releaseManifest: null,
            metadata: {
                storageBinding: {
                    storageType: 'volume',
                    mountPath: '/data',
                    metadata: { volumeName: 'data' },
                },
            },
            sourceConfig: null,
        },
        service: {
            id: claims.serviceId,
            organizationId: claims.organizationId,
            projectId: claims.projectId,
            metadata: null,
        },
        ...overrides,
    }
}

function backupRow(
    overrides: Partial<RuntimeAppVolumeBackupRow> = {}
): RuntimeAppVolumeBackupRow {
    return {
        id: '00000000-0000-4000-8000-000000000100',
        organizationId: claims.organizationId,
        projectId: claims.projectId,
        environmentId: claims.environmentId,
        environment: claims.environment,
        serviceId: claims.serviceId,
        deploymentId: claims.deploymentId,
        workloadId: claims.sub,
        volumeName: 'data',
        provider: 'local',
        destination: 'local',
        status: 'ready',
        sizeBytes: 123,
        checksum: 'a'.repeat(64),
        compression: 'gzip',
        storageLocation: 'local:volume-backups/x.tar.gz',
        credentialRef: null,
        manifest: { volumeName: 'data' },
        error: null,
        createdBy: null,
        createdAt: NOW,
        updatedAt: NOW,
        deletedAt: null,
        ...overrides,
    }
}

function runRow(
    overrides: Partial<RuntimeAppVolumeBackupRunRow> = {}
): RuntimeAppVolumeBackupRunRow {
    return {
        id: '00000000-0000-4000-8000-000000000200',
        backupId: '00000000-0000-4000-8000-000000000100',
        organizationId: claims.organizationId,
        projectId: claims.projectId,
        environmentId: claims.environmentId,
        environment: claims.environment,
        serviceId: claims.serviceId,
        deploymentId: claims.deploymentId,
        workloadId: claims.sub,
        volumeName: 'data',
        kind: 'backup',
        status: 'succeeded',
        idempotencyKey: null,
        requestHash: null,
        provider: 'local',
        destination: 'local',
        checksum: 'a'.repeat(64),
        error: null,
        detail: {},
        startedAt: NOW,
        finishedAt: NOW,
        createdAt: NOW,
        ...overrides,
    }
}

type StoreOptions = {
    createFails?: RuntimeAppG03Error
    restoreFails?: RuntimeAppG03Error
    drillFails?: RuntimeAppG03Error
    deleteFails?: RuntimeAppG03Error
    drillResult?: {
        checksumVerified: boolean
        manifestValid: boolean
        restoredFileCount: number | null
        message: string
    }
    manifest?: Record<string, unknown>
}

function fakeStore(options: StoreOptions = {}) {
    const create = vi.fn(() =>
        options.createFails !== undefined
            ? Effect.fail(options.createFails)
            : Effect.succeed({
                  sizeBytes: 321,
                  checksum: 'b'.repeat(64),
                  storageLocation: 'local:volume-backups/fake.tar.gz',
                  credentialRef: null,
                  manifest: options.manifest ?? {
                      fileCount: 2,
                      sourceBytes: 100,
                  },
              })
    )
    const restore = vi.fn(() =>
        options.restoreFails !== undefined
            ? Effect.fail(options.restoreFails)
            : Effect.succeed({
                  restoredAt: NOW,
                  restoredFileCount: 2,
              })
    )
    const drill = vi.fn(() =>
        options.drillFails !== undefined
            ? Effect.fail(options.drillFails)
            : Effect.succeed(
                  options.drillResult ?? {
                      checksumVerified: true,
                      manifestValid: true,
                      restoredFileCount: 2,
                      message: 'isolated drill passed',
                  }
              )
    )
    const remove = vi.fn(() =>
        options.deleteFails !== undefined
            ? Effect.fail(options.deleteFails)
            : Effect.succeed(undefined)
    )
    const shape: RuntimeVolumeBackupStoreShape = {
        create,
        restore,
        drill,
        delete: remove,
    }
    return { shape, create, restore, drill, remove }
}

type HarnessOptions = {
    source?: WorkloadStorageSource | null
    rows?: RuntimeAppVolumeBackupRow[]
    runs?: RuntimeAppVolumeBackupRunRow[]
    store?: StoreOptions
    state?: {
        running: boolean
        mounted: boolean
        deploymentStatus: string | null
    } | null
    native?: {
        backup?: (input?: unknown) => unknown
        restore?: (input?: unknown) => unknown
        delete?: (input?: unknown) => unknown
    } | null
    leakForeignRow?: RuntimeAppVolumeBackupRow | null
    countActive?: number | null
}

function harness(options: HarnessOptions = {}) {
    const backups = new Map<string, RuntimeAppVolumeBackupRow>()
    for (const row of options.rows ?? []) backups.set(row.id, { ...row })
    const runs = new Map<string, RuntimeAppVolumeBackupRunRow>()
    for (const row of options.runs ?? []) runs.set(row.id, { ...row })
    const audits: RuntimeAppVolumeBackupAuditEvent[] = []
    const store = fakeStore(options.store)

    const matchesScope = (row: RuntimeAppVolumeBackupRow) =>
        row.organizationId === claims.organizationId &&
        row.serviceId === claims.serviceId &&
        row.deploymentId === claims.deploymentId

    const repository: RuntimeAppVolumeBackupsRepositoryShape = {
        countActiveBackups: async (_claims, volumeName) => {
            await Promise.resolve();
            if (
                options.countActive !== null &&
                options.countActive !== undefined
            ) {
                return options.countActive
            }
            return [...backups.values()].filter(
                (row) =>
                    matchesScope(row) &&
                    row.volumeName === volumeName &&
                    row.deletedAt === null
            ).length
        },
        insertBackup: async (input) => {
            await Promise.resolve();
            const row = backupRow({ ...input })
            backups.set(row.id, row)
            return row
        },
        updateBackupReady: async (input) => {
            await Promise.resolve();
            const row = backups.get(input.backupId)
            if (row === undefined || !matchesScope(row)) return null
            const updated: RuntimeAppVolumeBackupRow = {
                ...row,
                status: input.status ?? 'ready',
                sizeBytes: input.sizeBytes,
                checksum: input.checksum,
                storageLocation: input.storageLocation,
                credentialRef: input.credentialRef,
                manifest: input.manifest,
                error: null,
                updatedAt: input.updatedAt,
            }
            backups.set(row.id, updated)
            return updated
        },
        markBackupFailed: async (input) => {
            await Promise.resolve();
            const row = backups.get(input.backupId)
            if (row === undefined) return
            backups.set(row.id, {
                ...row,
                status: 'failed',
                error: input.error,
                updatedAt: input.updatedAt,
            })
        },
        markBackupDeleted: async (input) => {
            await Promise.resolve();
            const row = backups.get(input.backupId)
            if (row === undefined) return
            backups.set(row.id, {
                ...row,
                deletedAt: input.deletedAt,
                updatedAt: input.deletedAt,
            })
        },
        findBackup: async (input) => {
            await Promise.resolve();
            if (
                input.backupId === options.leakForeignRow?.id
            ) {
                return options.leakForeignRow
            }
            const row = backups.get(input.backupId) ?? null
            if (row === null) return null
            if (!matchesScope(row)) return null
            if (input.includeDeleted !== true && row.deletedAt !== null) {
                return null
            }
            return row
        },
        listBackups: async (_claims, filters) => {
            await Promise.resolve();
            const sorted = [...backups.values()]
                .filter(
                    (row) =>
                        matchesScope(row) &&
                        row.deletedAt === null &&
                        (filters.volumeName === null ||
                            row.volumeName === filters.volumeName)
                )
                .filter((row) => {
                    if (filters.cursor === null) return true
                    if (
                        row.createdAt.getTime() <
                        filters.cursor.createdAt.getTime()
                    ) {
                        return true
                    }
                    return (
                        row.createdAt.getTime() ===
                            filters.cursor.createdAt.getTime() &&
                        row.id < filters.cursor.id
                    )
                })
                .sort(
                    (left, right) =>
                        right.createdAt.getTime() - left.createdAt.getTime() ||
                        right.id.localeCompare(left.id)
                )
            return sorted.slice(0, filters.limit)
        },
        insertRun: async (input) => {
            await Promise.resolve();
            const row = runRow({ ...input })
            runs.set(row.id, row)
            return row
        },
        findRunByIdempotency: async (input) => {
            await Promise.resolve();
            for (const row of runs.values()) {
                if (
                    row.organizationId === claims.organizationId &&
                    row.serviceId === claims.serviceId &&
                    row.deploymentId === claims.deploymentId &&
                    row.kind === input.kind &&
                    row.idempotencyKey === input.idempotencyKey
                ) {
                    return row
                }
            }
            return null
        },
        updateRun: async (input) => {
            await Promise.resolve();
            const row = runs.get(input.runId)
            if (row === undefined) return null
            if (
                row.organizationId !== claims.organizationId ||
                row.serviceId !== claims.serviceId ||
                row.deploymentId !== claims.deploymentId
            ) {
                return null
            }
            const updated: RuntimeAppVolumeBackupRunRow = {
                ...row,
                ...(input.patch.status === undefined
                    ? {}
                    : { status: input.patch.status }),
                ...(input.patch.error === undefined
                    ? {}
                    : { error: input.patch.error }),
                ...(input.patch.checksum === undefined
                    ? {}
                    : { checksum: input.patch.checksum }),
                ...(input.patch.detail === undefined
                    ? {}
                    : { detail: input.patch.detail }),
                ...(input.patch.finishedAt === undefined
                    ? {}
                    : { finishedAt: input.patch.finishedAt }),
            }
            runs.set(row.id, updated)
            return updated
        },
        recordAudit: async (event) => {
            await Promise.resolve();
            audits.push(event)
        },
    }

    const g03Repository: Partial<RuntimeAppG03RepositoryShape> = {
        workloadStorageSource: async () =>
            {
            await Promise.resolve();
            return options.source === undefined ? storageSource() : options.source
        },
    }

    let context = Context.empty().pipe(
        Context.add(RuntimeAppG03Repository, g03Repository as never),
        Context.add(RuntimeAppVolumeBackupsRepository, repository as never),
        Context.add(RuntimeVolumeBackupStorePort, store.shape as never)
    )
    if (options.state !== null) {
        const state = options.state ?? {
            running: false,
            mounted: false,
            deploymentStatus: 'cancelled',
        }
        context = context.pipe(
            Context.add(RuntimeVolumeBackupStatePort, {
                volumeState: () => Effect.succeed(state),
            } as never)
        )
    }
    if (options.native !== null && options.native !== undefined) {
        const native = options.native
        context = context.pipe(
            Context.add(NativeVolumeSnapshotPort, {
                backup: vi.fn((input: unknown) =>
                    (
                        native.backup ??
                        (() =>
                            Effect.succeed({
                                status: 'refused',
                                refusal: null,
                            }))
                    )(input)
                ),
                restore: vi.fn((input: unknown) =>
                    (
                        native.restore ??
                        (() =>
                            Effect.succeed({
                                status: 'refused',
                                refusal: null,
                            }))
                    )(input)
                ),
                delete: vi.fn((input: unknown) =>
                    (
                        native.delete ??
                        (() =>
                            Effect.succeed({
                                status: 'refused',
                                refusal: null,
                            }))
                    )(input)
                ),
            } as never)
        )
    }
    return {
        context,
        backups,
        runs,
        audits,
        store,
        repository,
    }
}

function service() {
    return new RuntimeAppVolumeBackupsService.live({ now: () => NOW })
}

function run<A>(
    h: ReturnType<typeof harness>,
    fn: (
        svc: InstanceType<typeof RuntimeAppVolumeBackupsService.live>
    ) => Effect.Effect<A, RuntimeAppG03Error, unknown>
): Promise<A> {
    return Effect.runPromise<A, RuntimeAppG03Error>(
        fn(service() as never).pipe(Effect.provide(h.context as never)) as never
    )
}

async function failure<A>(
    h: ReturnType<typeof harness>,
    fn: (
        svc: InstanceType<typeof RuntimeAppVolumeBackupsService.live>
    ) => Effect.Effect<A, RuntimeAppG03Error, unknown>
): Promise<RuntimeAppG03Error> {
    return (await run(h, fn).then(
        () => null,
        (error: unknown) => error
    )) as RuntimeAppG03Error
}

const tempDirs: string[] = []
afterEach(() => {
    for (const dir of tempDirs.splice(0)) {
        rmSync(dir, { recursive: true, force: true })
    }
})

describe('RuntimeAppVolumeBackupsService', () => {
    it('backs up, lists, gets, restores, drills, deletes and audits without secrets', async () => {
        const h = harness()
        const created = await run(h, (svc) =>
            svc.create(claims, { volumeName: 'data' })
        )
        expect(created.backup).toMatchObject({
            volumeName: 'data',
            provider: 'local',
            destination: 'local',
            compression: 'gzip',
            status: 'ready',
            sizeBytes: 321,
            checksum: 'b'.repeat(64),
            storageLocation: 'local:volume-backups/fake.tar.gz',
            credentialRef: null,
            error: null,
            deletedAt: null,
            createdAt: NOW.toISOString(),
            updatedAt: NOW.toISOString(),
        })
        expect(created.backup.manifest).toMatchObject({
            volumeName: 'data',
            organizationId: claims.organizationId,
            projectId: claims.projectId,
            serviceId: claims.serviceId,
            deploymentId: claims.deploymentId,
            environment: claims.environment,
            provider: 'local',
            destination: 'local',
            compression: 'gzip',
            status: 'ready',
            fileCount: 2,
            createdAt: NOW.toISOString(),
        })
        expect(created.run).toMatchObject({
            backupId: created.backup.id,
            kind: 'backup',
            status: 'succeeded',
            error: null,
            finishedAt: NOW.toISOString(),
        })
        expect(h.store.create).toHaveBeenCalledTimes(1)

        const listed = await run(h, (svc) => svc.list(claims, {}))
        expect(listed.backups).toEqual([created.backup])
        expect(listed.nextCursor).toBeNull()
        expect(listed.generatedAt).toBe(NOW.toISOString())

        const got = await run(h, (svc) => svc.get(claims, created.backup.id))
        expect(got).toEqual(created.backup)

        const restored = await run(h, (svc) =>
            svc.restore(claims, created.backup.id, { confirm: true })
        )
        expect(restored).toMatchObject({
            backupId: created.backup.id,
            volumeName: 'data',
            source: 'local',
            run: {
                backupId: created.backup.id,
                kind: 'restore',
                status: 'succeeded',
            },
        })
        expect(h.store.restore).toHaveBeenCalledWith(
            expect.objectContaining({
                backupId: created.backup.id,
                targetPath: '/data',
            })
        )

        const drilled = await run(h, (svc) =>
            svc.drill(claims, created.backup.id)
        )
        expect(drilled).toMatchObject({
            backupId: created.backup.id,
            status: 'succeeded',
            checksumVerified: true,
            manifestValid: true,
            restoredFileCount: 2,
            run: { kind: 'drill', status: 'succeeded' },
        })

        const deleted = await run(h, (svc) =>
            svc.delete(claims, created.backup.id)
        )
        expect(deleted).toEqual({ deleted: true, backupId: created.backup.id })
        expect(h.backups.get(created.backup.id)?.deletedAt).toEqual(NOW)
        await expect(
            run(h, (svc) => svc.get(claims, created.backup.id))
        ).rejects.toMatchObject({ reason: 'backup_not_found', statusCode: 404 })
        const deletedAgain = await run(h, (svc) =>
            svc.delete(claims, created.backup.id)
        )
        expect(deletedAgain).toEqual({
            deleted: true,
            backupId: created.backup.id,
        })

        const actions = h.audits.map((event) => [event.action, event.outcome])
        expect(actions).toEqual(
            expect.arrayContaining([
                ['storage.volume_backup.create', 'allowed'],
                ['storage.volume_backup.restore', 'allowed'],
                ['storage.volume_backup.drill', 'allowed'],
                ['storage.volume_backup.delete', 'allowed'],
            ])
        )
        const serialized = JSON.stringify(h.audits)
        expect(serialized).not.toMatch(/secret|password|token|credentialRef/i)
    })

    it('paginates stably with opaque cursor and validates cursor/volume filters', async () => {
        const rows = [
            backupRow({
                id: '00000000-0000-4000-8000-000000000001',
                createdAt: new Date('2026-01-01T00:00:03.000Z'),
                updatedAt: new Date('2026-01-01T00:00:03.000Z'),
            }),
            backupRow({
                id: '00000000-0000-4000-8000-000000000002',
                createdAt: new Date('2026-01-01T00:00:02.000Z'),
                updatedAt: new Date('2026-01-01T00:00:02.000Z'),
            }),
            backupRow({
                id: '00000000-0000-4000-8000-000000000003',
                createdAt: new Date('2026-01-01T00:00:01.000Z'),
                updatedAt: new Date('2026-01-01T00:00:01.000Z'),
                volumeName: 'other',
            }),
            backupRow({
                id: '00000000-0000-4000-8000-000000000004',
                createdAt: new Date('2026-01-01T00:00:01.000Z'),
                updatedAt: new Date('2026-01-01T00:00:01.000Z'),
            }),
        ]
        const h = harness({ rows })
        const page1 = await run(h, (svc) => svc.list(claims, { limit: 2 }))
        expect(page1.backups.map((b) => b.id)).toEqual([
            '00000000-0000-4000-8000-000000000001',
            '00000000-0000-4000-8000-000000000002',
        ])
        expect(page1.nextCursor).toEqual(expect.any(String))
        const page2 = await run(h, (svc) =>
            svc.list(claims, { limit: 2, cursor: page1.nextCursor ?? '' })
        )
        expect(page2.backups.map((b) => b.id)).toEqual([
            '00000000-0000-4000-8000-000000000004',
            '00000000-0000-4000-8000-000000000003',
        ])
        expect(page2.nextCursor).toBeNull()

        const filtered = await run(h, (svc) =>
            svc.list(claims, { limit: 20, volumeName: 'other' })
        )
        expect(filtered.backups.map((b) => b.id)).toEqual([
            '00000000-0000-4000-8000-000000000003',
        ])
        const invalid = await failure(h, (svc) =>
            svc.list(claims, { limit: 20, cursor: 'not-a-cursor' })
        )
        expect(invalid).toMatchObject({
            statusCode: 400,
            reason: 'invalid_cursor',
        })
    })

    it('maps checksum tamper on restore and drill to 409 with failed run and denied audit', async () => {
        const h = harness({
            rows: [backupRow()],
            store: {
                restoreFails: backupConflict(
                    'checksum_mismatch',
                    'Backup artifact checksum does not match the recorded checksum'
                ),
                drillFails: backupConflict(
                    'checksum_mismatch',
                    'Backup artifact checksum does not match the recorded checksum'
                ),
            },
        })
        const restoreError = await failure(h, (svc) =>
            svc.restore(claims, backupRow().id, { confirm: true })
        )
        expect(restoreError).toMatchObject({
            code: 'CONFLICT',
            statusCode: 409,
            reason: 'checksum_mismatch',
        })
        const restoreRun = [...h.runs.values()].find(
            (run) => run.kind === 'restore'
        )
        expect(restoreRun).toMatchObject({ status: 'failed' })
        expect(
            h.audits.some(
                (event) =>
                    event.action === 'storage.volume_backup.restore' &&
                    event.outcome === 'denied' &&
                    event.reason === 'checksum_mismatch'
            )
        ).toBe(true)

        const drillError = await failure(h, (svc) =>
            svc.drill(claims, backupRow().id)
        )
        expect(drillError).toMatchObject({
            code: 'CONFLICT',
            statusCode: 409,
            reason: 'checksum_mismatch',
        })
        const drillRun = [...h.runs.values()].find(
            (run) => run.kind === 'drill'
        )
        expect(drillRun).toMatchObject({ status: 'failed' })
        expect(
            h.audits.some(
                (event) =>
                    event.action === 'storage.volume_backup.drill' &&
                    event.outcome === 'denied' &&
                    event.reason === 'checksum_mismatch'
            )
        ).toBe(true)
    })

    it('honestly fails drill when manifest is invalid and refuses native drill', async () => {
        const invalidHen = harness({
            rows: [backupRow()],
            store: {
                drillResult: {
                    checksumVerified: true,
                    manifestValid: false,
                    restoredFileCount: 1,
                    message: 'manifest mismatch',
                },
            },
        })
        const failedDrill = await run(invalidHen, (svc) =>
            svc.drill(claims, backupRow().id)
        )
        expect(failedDrill).toMatchObject({
            status: 'failed',
            checksumVerified: true,
            manifestValid: false,
            restoredFileCount: 1,
            run: { status: 'failed' },
        })
        expect(
            invalidHen.audits.some(
                (event) =>
                    event.action === 'storage.volume_backup.drill' &&
                    event.outcome === 'failed'
            )
        ).toBe(true)

        const nativeHen = harness({
            rows: [backupRow({ provider: 'kubernetes' })],
        })
        const nativeError = await failure(nativeHen, (svc) =>
            svc.drill(claims, backupRow().id)
        )
        expect(nativeError).toMatchObject({
            code: 'FAILED_PRECONDITION',
            statusCode: 412,
            reason: 'drill_target_unavailable',
            details: {
                dependency: 'k8s-volume-snapshot',
            },
        })
        expect(
            [...nativeHen.runs.values()].find((run) => run.kind === 'drill')
        ).toMatchObject({ status: 'refused' })
    })

    it('refuses restore while volume is running or mounted, and when state port is absent', async () => {
        const running = harness({
            rows: [backupRow()],
            state: {
                running: true,
                mounted: true,
                deploymentStatus: 'success',
            },
        })
        const inUse = await failure(running, (svc) =>
            svc.restore(claims, backupRow().id, { confirm: true })
        )
        expect(inUse).toMatchObject({
            code: 'CONFLICT',
            statusCode: 409,
            reason: 'volume_in_use',
            details: {
                volumeName: 'data',
                running: true,
                mounted: true,
            },
        })
        expect(running.store.restore).not.toHaveBeenCalled()
        expect(
            [...running.runs.values()].find((run) => run.kind === 'restore')
        ).toMatchObject({ status: 'refused' })

        const absentState = harness({
            rows: [backupRow()],
            state: null,
        })
        const unavailable = await failure(absentState, (svc) =>
            svc.restore(claims, backupRow().id, { confirm: true })
        )
        expect(unavailable).toMatchObject({
            code: 'FAILED_PRECONDITION',
            statusCode: 412,
            reason: 'volume_state_unavailable',
            details: {
                dependency: 'deployment-state',
            },
        })
        expect(typeof unavailable.details.manualPath === 'string').toBe(true)

        const stopped = harness({ rows: [backupRow()] })
        const ok = await run(stopped, (svc) =>
            svc.restore(claims, backupRow().id, { confirm: true })
        )
        expect(ok.run.status).toBe('succeeded')
    })

    it('never exposes cross-tenant/service/deployment artifacts and rejects scope mismatch', async () => {
        const foreign = backupRow({
            id: OTHER_ID,
            organizationId: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',
        })
        const h = harness({
            rows: [backupRow(), foreign],
            leakForeignRow: foreign,
        })
        const list = await run(h, (svc) => svc.list(claims, {}))
        expect(list.backups.map((b) => b.id)).toEqual([backupRow().id])
        const getError = await failure(h, (svc) => svc.get(claims, foreign.id))
        expect(getError).toMatchObject({
            statusCode: 404,
            reason: 'backup_not_found',
        })
        const deleteError = await failure(h, (svc) =>
            svc.delete(claims, foreign.id)
        )
        expect(deleteError).toMatchObject({
            statusCode: 404,
            reason: 'backup_not_found',
        })

        const mismatched = harness({
            source: storageSource({
                service: {
                    id: claims.serviceId,
                    organizationId: claims.organizationId,
                    projectId: 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb',
                    metadata: null,
                },
            }),
        })
        const scopeError = await failure(mismatched, (svc) =>
            svc.list(claims, {})
        )
        expect(scopeError).toMatchObject({
            code: 'PERMISSION_DENIED',
            statusCode: 403,
            reason: 'workload_scope_mismatch',
        })
    })

    it('refuses quota, capacity, store unavailable and native provider absence honestly', async () => {
        const rows = Array.from({ length: 10 }, (_, index) =>
            backupRow({
                id: `00000000-0000-4000-8000-000000000${String(index + 10).padStart(3, '0')}`,
            })
        )
        const quota = harness({ rows })
        const quotaError = await failure(quota, (svc) =>
            svc.create(claims, { volumeName: 'data' })
        )
        expect(quotaError).toMatchObject({
            code: 'RESOURCE_EXHAUSTED',
            statusCode: 429,
            reason: 'quota_exceeded',
            details: { limit: 10, volumeName: 'data' },
        })
        expect(quota.store.create).not.toHaveBeenCalled()
        expect(quota.backups.size).toBe(10)

        const capacity = harness({
            store: {
                createFails: backupPrecondition(
                    'insufficient_capacity',
                    'The backup destination does not have enough free space',
                    {
                        requiredBytes: 1000,
                        freeBytes: 10,
                        dependency: 'volume-backup-store',
                        manualPath: 'Free disk space',
                    }
                ),
            },
        })
        const capacityError = await failure(capacity, (svc) =>
            svc.create(claims, { volumeName: 'data' })
        )
        expect(capacityError).toMatchObject({
            code: 'FAILED_PRECONDITION',
            statusCode: 412,
            reason: 'insufficient_capacity',
            details: { requiredBytes: 1000, freeBytes: 10 },
        })
        expect(
            [...capacity.runs.values()].find((run) => run.kind === 'backup')
        ).toMatchObject({ status: 'refused' })
        expect([...capacity.backups.values()][0]).toMatchObject({
            status: 'failed',
        })

        const missingStore = harness({
            store: {
                createFails: backupPrecondition(
                    'volume_backup_store_unavailable',
                    'The volume backup store is not configured',
                    {
                        dependency: 'volume-backup-store',
                        manualPath:
                            'Set RUNTIME_APP_VOLUME_BACKUP_DIR to a writable backup directory',
                    }
                ),
            },
        })
        const storeError = await failure(missingStore, (svc) =>
            svc.create(claims, { volumeName: 'data' })
        )
        expect(storeError).toMatchObject({
            statusCode: 412,
            reason: 'volume_backup_store_unavailable',
            details: {
                dependency: 'volume-backup-store',
                manualPath:
                    'Set RUNTIME_APP_VOLUME_BACKUP_DIR to a writable backup directory',
            },
        })

        const nativeAbsent = harness({ state: undefined })
        const nativeError = await failure(nativeAbsent, (svc) =>
            svc.create(claims, { volumeName: 'data', provider: 'kubernetes' })
        )
        expect(nativeError).toMatchObject({
            code: 'FAILED_PRECONDITION',
            statusCode: 412,
            reason: 'volume_backup_store_unavailable',
            details: { dependency: 'node-admin-transport' },
        })
        expect(typeof nativeError.details.manualPath === 'string').toBe(true)
        expect([...nativeAbsent.backups.values()][0]).toMatchObject({
            status: 'failed',
            error: expect.any(String),
        })
        expect(
            [...nativeAbsent.runs.values()].find((run) => run.kind === 'backup')
        ).toMatchObject({ status: 'refused' })

        const refused = harness({
            native: {
                backup: () =>
                    Effect.succeed({
                        status: 'refused',
                        refusal: {
                            code: 'volume_backup_store_unavailable',
                            dependency: 'node-admin-transport',
                            manualPath: 'Configure node admin transport',
                            message: 'Native snapshots are not configured',
                        },
                    }),
            },
        })
        const refusedError = await failure(refused, (svc) =>
            svc.create(claims, { volumeName: 'data', provider: 'nomad' })
        )
        expect(refusedError).toMatchObject({
            statusCode: 412,
            reason: 'volume_backup_store_unavailable',
            details: { dependency: 'node-admin-transport' },
        })
    })

    it('replays same idempotency key+hash and rejects a conflicting request hash', async () => {
        const h = harness()
        const first = await run(h, (svc) =>
            svc.create(
                claims,
                { volumeName: 'data' },
                { idempotencyKey: 'idem-create-1' }
            )
        )
        const replay = await run(h, (svc) =>
            svc.create(
                claims,
                { volumeName: 'data' },
                { idempotencyKey: 'idem-create-1' }
            )
        )
        expect(replay).toEqual(first)
        expect(h.store.create).toHaveBeenCalledTimes(1)

        const conflict = await failure(h, (svc) =>
            svc.create(
                claims,
                { volumeName: 'other' },
                { idempotencyKey: 'idem-create-1' }
            )
        )
        expect(conflict).toMatchObject({
            code: 'CONFLICT',
            statusCode: 409,
            reason: 'idempotency_conflict',
        })

        const restoreFirst = await run(h, (svc) =>
            svc.restore(
                claims,
                first.backup.id,
                { confirm: true },
                { idempotencyKey: 'idem-restore-1' }
            )
        )
        const restoreReplay = await run(h, (svc) =>
            svc.restore(
                claims,
                first.backup.id,
                { confirm: true },
                { idempotencyKey: 'idem-restore-1' }
            )
        )
        expect(restoreReplay).toEqual(restoreFirst)
        expect(h.store.restore).toHaveBeenCalledTimes(1)
        const restoreConflict = await failure(h, (svc) =>
            svc.restore(
                claims,
                first.backup.id,
                { confirm: true, targetVolumeName: 'other' },
                { idempotencyKey: 'idem-restore-1' }
            )
        )
        expect(restoreConflict).toMatchObject({
            code: 'CONFLICT',
            reason: 'idempotency_conflict',
        })
    })

    it('restores and deletes native backups by operationId, then externalName', async () => {
        const operationId = '77777777-7777-4777-8777-777777777777'
        const restoreInputs: unknown[] = []
        const deleteInputs: unknown[] = []
        const h = harness({
            native: {
                backup: () =>
                    Effect.succeed({
                        status: 'ready',
                        operationId,
                        externalName: 'snap-k8s-1',
                        externalNamespace: 'deployer',
                        artifactRef: 'k8s://deployer/snap-k8s-1',
                        sizeBytes: 2048,
                        checksum: 'c'.repeat(64),
                    }),
                restore: (input) => {
                    restoreInputs.push(input)
                    return Effect.succeed({
                        status: 'ready',
                        operationId,
                        message: 'native restore done',
                    })
                },
                delete: (input) => {
                    deleteInputs.push(input)
                    return Effect.succeed({ status: 'ready', operationId })
                },
            },
        })
        const created = await run(h, (svc) =>
            svc.create(claims, { volumeName: 'data', provider: 'kubernetes' })
        )
        expect(created.backup).toMatchObject({
            provider: 'kubernetes',
            status: 'ready',
            manifest: {
                operationId,
                externalName: 'snap-k8s-1',
                artifactRef: 'k8s://deployer/snap-k8s-1',
            },
        })
        const restored = await run(h, (svc) =>
            svc.restore(claims, created.backup.id, { confirm: true })
        )
        expect(restored).toMatchObject({
            backupId: created.backup.id,
            volumeName: 'data',
            source: 'native:kubernetes',
            run: { kind: 'restore', status: 'succeeded' },
        })
        expect(restoreInputs).toEqual([
            expect.objectContaining({
                claims,
                volumeName: 'data',
                provider: 'kubernetes',
                snapshotRef: operationId,
                targetVolumeName: 'data',
                confirm: true,
            }),
        ])
        const deleted = await run(h, (svc) =>
            svc.delete(claims, created.backup.id)
        )
        expect(deleted).toEqual({
            deleted: true,
            backupId: created.backup.id,
        })
        expect(deleteInputs).toEqual([
            expect.objectContaining({
                claims,
                volumeName: 'data',
                provider: 'kubernetes',
                snapshotRef: operationId,
            }),
        ])

        const nomadRestoreInputs: unknown[] = []
        const nomadDeleteInputs: unknown[] = []
        const nomadRow = backupRow({
            id: '00000000-0000-4000-8000-000000000101',
            provider: 'nomad',
            destination: 's3',
            storageLocation: 'nomad://deployer/nomad-snap-1',
            manifest: {
                volumeName: 'data',
                externalName: 'nomad-snap-1',
                artifactRef: 'nomad://deployer/nomad-snap-1',
            },
        })
        const nomad = harness({
            rows: [nomadRow],
            native: {
                restore: (input) => {
                    nomadRestoreInputs.push(input)
                    return Effect.succeed({
                        status: 'ready',
                        message: 'nomad restore done',
                    })
                },
                delete: (input) => {
                    nomadDeleteInputs.push(input)
                    return Effect.succeed({ status: 'ready' })
                },
            },
        })
        const nomadRestored = await run(nomad, (svc) =>
            svc.restore(claims, nomadRow.id, { confirm: true })
        )
        expect(nomadRestored).toMatchObject({
            source: 'native:nomad',
            run: { status: 'succeeded' },
        })
        expect(nomadRestoreInputs).toEqual([
            expect.objectContaining({
                provider: 'nomad',
                snapshotRef: 'nomad-snap-1',
            }),
        ])
        await run(nomad, (svc) => svc.delete(claims, nomadRow.id))
        expect(nomadDeleteInputs).toEqual([
            expect.objectContaining({
                provider: 'nomad',
                snapshotRef: 'nomad-snap-1',
            }),
        ])
    })
})

describe('RuntimeVolumeBackupStoreLive', () => {
    it('requires RUNTIME_APP_VOLUME_BACKUP_DIR and refuses S3 without a configured destination', async () => {
        const store = new RuntimeVolumeBackupStoreLive({ env: {} })
        const missing = await Effect.runPromise(
            store
                .create({
                    backupId: '00000000-0000-4000-8000-000000000123',
                    volumeName: 'data',
                    sourcePath: '/data',
                    compression: 'gzip',
                    destination: 'local',
                    provider: 'local',
                })
                .pipe(Effect.catch((error) => Effect.succeed(error)))
        )
        expect(missing).toMatchObject({
            code: 'FAILED_PRECONDITION',
            statusCode: 412,
            reason: 'volume_backup_store_unavailable',
            details: {
                dependency: 'volume-backup-store',
                manualPath:
                    'Set RUNTIME_APP_VOLUME_BACKUP_DIR to a writable backup directory',
            },
        })

        const s3 = await Effect.runPromise(
            store
                .create({
                    backupId: '00000000-0000-4000-8000-000000000124',
                    volumeName: 'data',
                    sourcePath: '/data',
                    compression: 'gzip',
                    destination: 's3',
                    provider: 'local',
                })
                .pipe(Effect.catch((error) => Effect.succeed(error)))
        )
        expect(s3).toMatchObject({
            statusCode: 412,
            reason: 'volume_backup_store_unavailable',
            details: {
                dependency: 'volume-backup-store',
                manualPath: 'Configure S3-compatible backup destination',
            },
        })
    })

    it('packages real files, validates checksum, drills isolated and restores safely', async () => {
        const root = mkdtempSync(join(tmpdir(), 'runtime-volume-backups-'))
        tempDirs.push(root)
        const sourceDir = join(root, 'source')
        const backupDir = join(root, 'backups')
        const targetDir = join(root, 'target')
        mkdirSync(join(sourceDir, 'nested'), { recursive: true })
        mkdirSync(targetDir, { recursive: true })
        writeFileSync(join(sourceDir, 'a.txt'), 'alpha')
        writeFileSync(join(sourceDir, 'nested', 'b.txt'), 'beta')
        writeFileSync(join(targetDir, 'old.txt'), 'remove-me')
        const store = new RuntimeVolumeBackupStoreLive({ baseDir: backupDir })
        const backupId = '00000000-0000-4000-8000-000000000321'

        const created = await Effect.runPromise(
            store.create({
                backupId,
                volumeName: 'data',
                sourcePath: sourceDir,
                compression: 'gzip',
                destination: 'local',
                provider: 'local',
            })
        )
        expect(created.sizeBytes).toBeGreaterThan(0)
        expect(created.storageLocation).toBe(
            `local:volume-backups/${backupId}.tar.gz`
        )
        expect(created.manifest).toMatchObject({
            fileCount: 2,
            compression: 'gzip',
        })
        const artifactPath = join(backupDir, `${backupId}.tar.gz`)
        expect(
            createHash('sha256')
                .update(readFileSync(artifactPath))
                .digest('hex')
        ).toBe(created.checksum)
        expect(statSync(artifactPath).mode & 0o777).toBe(0o600)
        expect(statSync(backupDir).mode & 0o777).toBe(0o700)

        const artifact = {
            backupId,
            volumeName: 'data',
            provider: 'local' as const,
            destination: 'local' as const,
            compression: 'gzip' as const,
            storageLocation: created.storageLocation,
            credentialRef: null,
            checksum: created.checksum,
            manifest: created.manifest,
        }
        const drilled = await Effect.runPromise(store.drill(artifact))
        expect(drilled).toMatchObject({
            checksumVerified: true,
            manifestValid: true,
            restoredFileCount: 2,
        })
        const restored = await Effect.runPromise(
            store.restore({ ...artifact, targetPath: targetDir })
        )
        expect(restored.restoredFileCount).toBe(2)
        expect(readFileSync(join(targetDir, 'a.txt'), 'utf8')).toBe('alpha')
        expect(readFileSync(join(targetDir, 'nested', 'b.txt'), 'utf8')).toBe(
            'beta'
        )
        expect(() => readFileSync(join(targetDir, 'old.txt'))).toThrow()

        writeFileSync(artifactPath, Buffer.from('tampered-bytes'))
        const drillError = await Effect.runPromise(
            store
                .drill(artifact)
                .pipe(Effect.catch((error) => Effect.succeed(error)))
        )
        expect(drillError).toMatchObject({
            code: 'CONFLICT',
            reason: 'checksum_mismatch',
        })
        writeFileSync(join(targetDir, 'keep.txt'), 'keep')
        const restoreError = await Effect.runPromise(
            store
                .restore({ ...artifact, targetPath: targetDir })
                .pipe(Effect.catch((error) => Effect.succeed(error)))
        )
        expect(restoreError).toMatchObject({
            code: 'CONFLICT',
            reason: 'checksum_mismatch',
        })
        expect(readFileSync(join(targetDir, 'keep.txt'), 'utf8')).toBe('keep')
    })
})
