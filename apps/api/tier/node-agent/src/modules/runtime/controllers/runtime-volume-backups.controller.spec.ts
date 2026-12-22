import '@orpc/effect/extensions/effect'

import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import { Context, Effect } from 'effect'
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'

import type { WorkloadPrincipal } from '@deployer/effect-unix'
import { callProcedure } from '@deployer/orpc-utils/testing'
import { runtimeProcedureRegistry } from '@deployer/runtime-app-contracts'
import {
    VOLUME_BACKUP_PROCEDURE_REGISTRY_ADDITIONS,
    type RuntimeVolumeBackup,
    type RuntimeVolumeBackupCreate,
    type RuntimeVolumeBackupDelete,
    type RuntimeVolumeBackupDrill,
    type RuntimeVolumeBackupList,
    type RuntimeVolumeBackupRestore,
    type RuntimeVolumeBackupRun,
} from '@deployer/runtime-app-contracts/modules/volume-backups/index'

import {
    openRuntimeGovernanceStore,
    type RuntimeGovernanceStoreShape,
} from '../../../local/runtime-audit-store/runtime-audit-store'
import { NodeState } from '../../node/services/node-state/node-state.service'
import {
    RuntimeDomainConflictError,
    RuntimeDomainGateway,
    RuntimeDomainNotFoundError,
    RuntimeDomainPreconditionError,
    RuntimeDomainResourceExhaustedError,
    RuntimeDomainUnavailableError,
    type RuntimeDomainGatewayShape,
} from '../services/runtime-domain-gateway.service'
import { RuntimeIdempotencyService } from '../services/runtime-idempotency.service'
import { RuntimeVolumeBackupsService } from '../services/runtime-volume-backups.service'
import {
    RuntimeService,
    type RuntimeServiceShape,
} from '../services/runtime.service'

import { RuntimeVolumeBackupsController } from './runtime-volume-backups.controller'

const BACKUP_ID = '00000000-0000-4000-8000-000000000100'
const RUN_ID = '00000000-0000-4000-8000-000000000200'
const NOW = '2026-01-01T00:00:00.000Z'

const ALL_SCOPES = ['storage.read', 'storage.write'] as const

const PRINCIPAL: WorkloadPrincipal = {
    workloadId: 'api:production',
    serviceId: 'api',
    deploymentId: 'dep-1',
    projectId: 'proj-1',
    environment: 'production',
    organizationId: '00000000-0000-4000-8000-000000000001',
    environmentId: '00000000-0000-4000-8000-000000000002',
    node: 'node-a',
    scopes: [...ALL_SCOPES],
    expiresAt: 4_102_444_800_000,
}

const RUN: RuntimeVolumeBackupRun = {
    id: RUN_ID,
    backupId: BACKUP_ID,
    kind: 'backup',
    status: 'succeeded',
    error: null,
    startedAt: NOW,
    finishedAt: NOW,
}

const BACKUP: RuntimeVolumeBackup = {
    id: BACKUP_ID,
    volumeName: 'data',
    provider: 'local',
    destination: 'local',
    status: 'ready',
    sizeBytes: 321,
    checksum: 'b'.repeat(64),
    compression: 'gzip',
    storageLocation: 'local:volume-backups/x.tar.gz',
    credentialRef: null,
    manifest: { volumeName: 'data' },
    error: null,
    createdBy: null,
    createdAt: NOW,
    updatedAt: NOW,
    deletedAt: null,
}

const LIST: RuntimeVolumeBackupList = {
    backups: [BACKUP],
    nextCursor: null,
    generatedAt: NOW,
}

const CREATE: RuntimeVolumeBackupCreate = {
    backup: BACKUP,
    run: RUN,
}

const RESTORE: RuntimeVolumeBackupRestore = {
    backupId: BACKUP_ID,
    volumeName: 'data',
    restoredAt: NOW,
    source: 'local',
    run: { ...RUN, kind: 'restore' },
    message: 'restored',
}

const DRILL: RuntimeVolumeBackupDrill = {
    backupId: BACKUP_ID,
    status: 'succeeded',
    checksumVerified: true,
    manifestValid: true,
    restoredFileCount: 2,
    message: 'drilled isolated',
    run: { ...RUN, kind: 'drill' },
}

const DELETE: RuntimeVolumeBackupDelete = {
    deleted: true,
    backupId: BACKUP_ID,
}

let dir: string
let store: RuntimeGovernanceStoreShape

beforeAll(async () => {
    dir = mkdtempSync(join(tmpdir(), 'runtime-volume-backups-controller-'))
    store = await openRuntimeGovernanceStore(dir)
    const registry = runtimeProcedureRegistry as unknown as unknown[]
    for (const addition of VOLUME_BACKUP_PROCEDURE_REGISTRY_ADDITIONS) {
        const exists = registry.some(
            (entry) =>
                typeof entry === 'object' &&
                entry !== null &&
                'id' in entry &&
                (entry as { id?: unknown }).id === addition.id
        )
        if (!exists) registry.push({ ...addition })
    }
})

afterAll(async () => {
    await Effect.runPromise(store.close())
    rmSync(dir, { recursive: true, force: true })
})

function fakeRuntime(features: readonly string[]): RuntimeServiceShape {
    return {
        info: () =>
            Effect.succeed({
                protocolVersion: 1,
                minProtocolVersion: 1,
                maxProtocolVersion: 1,
                features: features as never,
            }),
    } as unknown as RuntimeServiceShape
}

type RequestOptions = {
    readonly path: string
    readonly method?: string
    readonly scopes: readonly string[]
    readonly body?: unknown
    readonly query?: Record<string, unknown>
}

function gatewaySuccess<T>(
    value: T,
    captured?: RequestOptions[]
): RuntimeDomainGatewayShape {
    return {
        requestDomainJson: vi.fn(
            (_call: unknown, _target: unknown, options: RequestOptions) => {
                captured?.push(options)
                return Effect.succeed(value)
            }
        ),
    } as unknown as RuntimeDomainGatewayShape
}

function gatewayFailure(error: unknown): RuntimeDomainGatewayShape {
    return {
        requestDomainJson: vi.fn(() => Effect.fail(error as never)),
    } as unknown as RuntimeDomainGatewayShape
}

function contextFor(options: {
    readonly gateway: RuntimeDomainGatewayShape
    readonly features?: readonly string[]
    readonly scopes?: readonly string[]
    readonly headers?: Record<string, string | string[]>
}) {
    const idempotency = new RuntimeIdempotencyService.live(store)
    const context = Context.make(
        RuntimeService,
        fakeRuntime(options.features ?? ['storage'])
    )
        .pipe(Context.add(RuntimeIdempotencyService, idempotency as never))
        .pipe(
            Context.add(
                RuntimeVolumeBackupsService,
                new RuntimeVolumeBackupsService.live() as never
            )
        )
        .pipe(Context.add(RuntimeDomainGateway, options.gateway as never))
        .pipe(Context.add(NodeState, {} as never))
    return {
        'effect/context': context,
        workload: {
            ...PRINCIPAL,
            scopes: options.scopes ?? [...ALL_SCOPES],
        },
        request: { headers: options.headers ?? {} },
        requestId: 'req-1',
    }
}

const controller = new RuntimeVolumeBackupsController()

describe('RuntimeVolumeBackupsController node-agent procedures', () => {
    it('forwards list/get/create/restore/drill/delete to runtime domain routes with schemas and scopes', async () => {
        const captured: RequestOptions[] = []
        const listGateway = gatewaySuccess(LIST, captured)
        const list = await callProcedure<RuntimeVolumeBackupList>(
            controller.list(),
            { query: { limit: 5, volumeName: 'data' } },
            contextFor({ gateway: listGateway })
        )
        expect(list).toEqual(LIST)
        expect(captured[0]).toMatchObject({
            path: '/app/v1/runtime/storage/volume-backups',
            method: 'GET',
            scopes: ['storage.read'],
            query: { limit: 5, volumeName: 'data' },
        })

        const getCaptured: RequestOptions[] = []
        const get = await callProcedure<RuntimeVolumeBackup>(
            controller.get(),
            { params: { backupId: BACKUP_ID } },
            contextFor({ gateway: gatewaySuccess(BACKUP, getCaptured) })
        )
        expect(get).toEqual(BACKUP)
        expect(getCaptured[0]).toMatchObject({
            path: `/app/v1/runtime/storage/volume-backups/${BACKUP_ID}`,
            method: 'GET',
            scopes: ['storage.read'],
        })

        const createCaptured: RequestOptions[] = []
        const created = await callProcedure<RuntimeVolumeBackupCreate>(
            controller.create(),
            { volumeName: 'data' },
            contextFor({ gateway: gatewaySuccess(CREATE, createCaptured) })
        )
        expect(created).toEqual(CREATE)
        expect(createCaptured[0]).toMatchObject({
            path: '/app/v1/runtime/storage/volume-backups',
            method: 'POST',
            scopes: ['storage.write'],
            body: {
                volumeName: 'data',
                destination: 'local',
                compression: 'gzip',
                provider: 'local',
            },
        })

        const restoreCaptured: RequestOptions[] = []
        const restored = await callProcedure<RuntimeVolumeBackupRestore>(
            controller.restore(),
            { params: { backupId: BACKUP_ID }, body: { confirm: true } },
            contextFor({
                gateway: gatewaySuccess(RESTORE, restoreCaptured),
            })
        )
        expect(restored).toEqual(RESTORE)
        expect(restoreCaptured[0]).toMatchObject({
            path: `/app/v1/runtime/storage/volume-backups/${BACKUP_ID}/restore`,
            method: 'POST',
            scopes: ['storage.write'],
            body: { confirm: true },
        })

        const drillCaptured: RequestOptions[] = []
        const drilled = await callProcedure<RuntimeVolumeBackupDrill>(
            controller.drill(),
            { params: { backupId: BACKUP_ID } },
            contextFor({ gateway: gatewaySuccess(DRILL, drillCaptured) })
        )
        expect(drilled).toEqual(DRILL)
        expect(drillCaptured[0]).toMatchObject({
            path: `/app/v1/runtime/storage/volume-backups/${BACKUP_ID}/drill`,
            method: 'POST',
            scopes: ['storage.write'],
        })

        const deleteCaptured: RequestOptions[] = []
        const deleted = await callProcedure<RuntimeVolumeBackupDelete>(
            controller.delete(),
            { params: { backupId: BACKUP_ID } },
            contextFor({ gateway: gatewaySuccess(DELETE, deleteCaptured) })
        )
        expect(deleted).toEqual(DELETE)
        expect(deleteCaptured[0]).toMatchObject({
            path: `/app/v1/runtime/storage/volume-backups/${BACKUP_ID}`,
            method: 'DELETE',
            scopes: ['storage.write'],
        })
    })

    it('rejects caller-supplied ids and malformed backup ids with canonical 400 errors', async () => {
        const gateway = gatewaySuccess(CREATE)
        const injected = await callProcedure(
            controller.create(),
            { volumeName: 'data', id: BACKUP_ID },
            contextFor({ gateway })
        ).catch((error: unknown) => error)
        expect(injected).toMatchObject({
            code: 'BAD_REQUEST',
            data: {
                issues: expect.arrayContaining([
                    expect.objectContaining({ keys: ['id'] }),
                ]),
            },
        })
        expect(gateway.requestDomainJson).not.toHaveBeenCalled()

        const invalidId = await callProcedure(
            controller.get(),
            { params: { backupId: '00000000-0000-4000-8000-000000000999' } },
            contextFor({
                gateway: {
                    requestDomainJson: vi.fn(() =>
                        Effect.fail(
                            new RuntimeDomainNotFoundError(
                                'runtime',
                                'backup_not_found'
                            ) as never
                        )
                    ),
                } as unknown as RuntimeDomainGatewayShape,
            })
        ).catch((error: unknown) => error)
        expect(invalidId).toMatchObject({
            code: 'NOT_FOUND',
            data: {
                statusCode: 404,
                reason: 'backup_not_found',
            },
        })
    })

    it('validates malformed service inputs and backup ids before calling the gateway', async () => {
        const gateway = gatewaySuccess(CREATE)
        const service = new RuntimeVolumeBackupsService.live()
        const call = {
            workload: PRINCIPAL,
            requestId: 'req-1',
            traceparent: null,
        }
        const directContext = Context.empty().pipe(
            Context.add(RuntimeDomainGateway, gateway as never),
            Context.add(NodeState, {} as never)
        )
        const invalidId = await Effect.runPromise(
            service.get(call, 'not-a-uuid').pipe(
                Effect.catch((error) => Effect.succeed(error)),
                Effect.provide(directContext)
            )
        )
        expect(invalidId).toMatchObject({ reason: 'invalid_backup_id' })
        const injected = await Effect.runPromise(
            service.create(call, { volumeName: 'data', id: BACKUP_ID }).pipe(
                Effect.catch((error) => Effect.succeed(error)),
                Effect.provide(directContext)
            )
        )
        expect(injected).toMatchObject({ reason: 'invalid_backup_input' })
        expect(gateway.requestDomainJson).not.toHaveBeenCalled()
    })

    it('gates storage scopes and the storage feature before calling the gateway', async () => {
        const gateway = gatewaySuccess(CREATE)
        const noWrite = await callProcedure(
            controller.create(),
            { volumeName: 'data' },
            contextFor({
                gateway,
                scopes: ['storage.read'],
            })
        ).catch((error: unknown) => error)
        expect(noWrite).toMatchObject({
            code: 'PERMISSION_DENIED',
            data: { statusCode: 403 },
        })
        expect(gateway.requestDomainJson).not.toHaveBeenCalled()

        const noFeature = await callProcedure(
            controller.list(),
            { query: {} },
            contextFor({
                gateway,
                features: ['identity'],
            })
        ).catch((error: unknown) => error)
        expect(noFeature).toMatchObject({
            code: 'FAILED_PRECONDITION',
            data: { statusCode: 412, details: { feature: 'storage' } },
        })
        expect(gateway.requestDomainJson).not.toHaveBeenCalled()
    })

    it('replays idempotent mutations and rejects conflicting bodies', async () => {
        const gateway = gatewaySuccess(CREATE)
        const headers = { 'idempotency-key': 'idem-node-1' }
        const first = await callProcedure<RuntimeVolumeBackupCreate>(
            controller.create(),
            { volumeName: 'data' },
            contextFor({ gateway, headers })
        )
        const replay = await callProcedure<RuntimeVolumeBackupCreate>(
            controller.create(),
            { volumeName: 'data' },
            contextFor({ gateway, headers })
        )
        expect(replay).toEqual(first)
        expect(gateway.requestDomainJson).toHaveBeenCalledTimes(1)

        const conflict = await callProcedure(
            controller.create(),
            { volumeName: 'other' },
            contextFor({ gateway, headers })
        ).catch((error: unknown) => error)
        expect(conflict).toMatchObject({
            code: 'CONFLICT',
            data: { statusCode: 409, reason: 'idempotency_conflict' },
        })
        expect(gateway.requestDomainJson).toHaveBeenCalledTimes(1)
    })

    it('maps runtime domain failures to canonical contract errors', async () => {
        const inUse = await callProcedure(
            controller.restore(),
            { params: { backupId: BACKUP_ID }, body: { confirm: true } },
            contextFor({
                gateway: gatewayFailure(
                    new RuntimeDomainConflictError('runtime', 'volume_in_use', {
                        volumeName: 'data',
                    })
                ),
            })
        ).catch((error: unknown) => error)
        expect(inUse).toMatchObject({
            code: 'CONFLICT',
            data: {
                statusCode: 409,
                reason: 'volume_in_use',
                details: { volumeName: 'data' },
            },
        })

        const precondition = await callProcedure(
            controller.create(),
            { volumeName: 'data' },
            contextFor({
                gateway: gatewayFailure(
                    new RuntimeDomainPreconditionError(
                        'runtime',
                        'volume_backup_store_unavailable',
                        {
                            dependency: 'volume-backup-store',
                            manualPath: 'Set RUNTIME_APP_VOLUME_BACKUP_DIR',
                        }
                    )
                ),
            })
        ).catch((error: unknown) => error)
        expect(precondition).toMatchObject({
            code: 'FAILED_PRECONDITION',
            data: {
                statusCode: 412,
                reason: 'volume_backup_store_unavailable',
                details: {
                    dependency: 'volume-backup-store',
                    manualPath: 'Set RUNTIME_APP_VOLUME_BACKUP_DIR',
                },
            },
        })

        const notFound = await callProcedure(
            controller.get(),
            { params: { backupId: BACKUP_ID } },
            contextFor({
                gateway: gatewayFailure(
                    new RuntimeDomainNotFoundError(
                        'runtime',
                        'backup_not_found'
                    )
                ),
            })
        ).catch((error: unknown) => error)
        expect(notFound).toMatchObject({
            code: 'NOT_FOUND',
            data: { statusCode: 404, reason: 'backup_not_found' },
        })

        const quota = await callProcedure(
            controller.create(),
            { volumeName: 'data' },
            contextFor({
                gateway: gatewayFailure(
                    new RuntimeDomainResourceExhaustedError(
                        'runtime',
                        'quota_exceeded'
                    )
                ),
            })
        ).catch((error: unknown) => error)
        expect(quota).toMatchObject({
            code: 'RESOURCE_EXHAUSTED',
            data: { statusCode: 429, reason: 'quota_exceeded' },
        })

        const unavailable = await callProcedure(
            controller.list(),
            { query: {} },
            contextFor({
                gateway: gatewayFailure(
                    new RuntimeDomainUnavailableError(
                        'runtime',
                        'domain_unavailable',
                        503
                    )
                ),
            })
        ).catch((error: unknown) => error)
        expect(unavailable).toMatchObject({
            code: 'UNAVAILABLE',
            data: { statusCode: 503 },
        })
    })
})
