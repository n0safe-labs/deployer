import '@orpc/effect/extensions/effect'

import { Context, Effect } from 'effect'
import { describe, expect, it } from 'vitest'

import { effectContext } from '@deployer/nest-effect/testing'
import { callProcedure } from '@deployer/orpc-utils/testing'
import {
    WORKLOAD_ASSERTION_HEADER,
    signWorkloadAssertion,
    type WorkloadAssertionInput,
} from '@deployer/runtime-app-contracts'
import { PlatformSecret } from '@deployer/shared/core/modules/auth/orpc/secrets'

import { RuntimeAppG03Repository } from './runtime-app.g03.repository'
import { RuntimeAppVolumeBackupsController } from './runtime-app.volume-backups.controller'
import {
    RuntimeVolumeBackupStorePort,
    type RuntimeVolumeBackupStoreShape,
} from './runtime-app.volume-backups.ports'
import {
    RuntimeAppVolumeBackupsRepository,
    type RuntimeAppVolumeBackupsRepositoryShape,
} from './runtime-app.volume-backups.repository'
import { RuntimeAppVolumeBackupsService } from './runtime-app.volume-backups.service'

const SECRET = 'test-platform-secret'
const NOW_SECONDS = Math.floor(Date.now() / 1000)
const BACKUP_ID = '00000000-0000-4000-8000-000000000100'
const TRACEPARENT = '00-4bf92f3577b34da6a3ce929d0e0e4736-00f067aa0ba902b7-01'

const baseInput: WorkloadAssertionInput = {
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
    jti: 'jti_1',
    requestId: 'req_1',
    traceparent: TRACEPARENT,
}

function token(overrides: Partial<WorkloadAssertionInput> = {}): string {
    return signWorkloadAssertion(
        SECRET,
        { ...baseInput, ...overrides },
        NOW_SECONDS
    )
}

function contextWith(options: {
    readonly token?: string
    readonly quotaFull?: boolean
}) {
    const audits: unknown[] = []
    const repository: Partial<RuntimeAppVolumeBackupsRepositoryShape> = {
        countActiveBackups: async () => {
            await Promise.resolve()
            return options.quotaFull === true ? 10 : 0
        },
        listBackups: async () => {
            await Promise.resolve()
            return []
        },
        findBackup: async () => {
            await Promise.resolve()
            return null
        },
        recordAudit: async (event) => {
            await Promise.resolve()
            audits.push(event)
        },
    }
    const store: Partial<RuntimeVolumeBackupStoreShape> = {}
    const headers = new Headers()
    if (options.token !== undefined) {
        headers.set(WORKLOAD_ASSERTION_HEADER, options.token)
    }
    return {
        audits,
        context: {
            request: new Request(
                'http://runtime.test/app/v1/runtime/storage/volume-backups',
                { headers }
            ),
            ...effectContext(
                Context.empty().pipe(
                    Context.add(PlatformSecret, {
                        get: () => Effect.succeed(SECRET),
                        accepted: () => Effect.succeed([SECRET]),
                    }),
                    Context.add(RuntimeAppG03Repository, {
                        workloadStorageSource: async () => {
                            await Promise.resolve()
                            return {
                                deployment: {
                                    id: baseInput.deploymentId,
                                    organizationId: baseInput.organizationId,
                                    serviceId: baseInput.serviceId,
                                    environment: baseInput.environment,
                                    environmentId: baseInput.environmentId,
                                    releaseManifest: null,
                                    metadata: {
                                        storageBinding: {
                                            storageType: 'volume',
                                            mountPath: '/data',
                                        },
                                    },
                                    sourceConfig: null,
                                },
                                service: {
                                    id: baseInput.serviceId,
                                    organizationId: baseInput.organizationId,
                                    projectId: baseInput.projectId,
                                    metadata: null,
                                },
                            }
                        },
                    } as never),
                    Context.add(
                        RuntimeAppVolumeBackupsRepository,
                        repository as never
                    ),
                    Context.add(RuntimeVolumeBackupStorePort, store as never),
                    Context.add(
                        RuntimeAppVolumeBackupsService,
                        new RuntimeAppVolumeBackupsService.live()
                    )
                )
            ),
        },
    }
}

const controller = new RuntimeAppVolumeBackupsController()

describe('RuntimeAppVolumeBackupsController domain routes', () => {
    it('enforces auth and storage.read/write scopes and lists own backups', async () => {
        await expect(
            callProcedure(
                controller.list(),
                { query: {} },
                contextWith({}).context
            )
        ).rejects.toMatchObject({
            code: 'UNAUTHENTICATED',
            data: { statusCode: 401 },
        })

        const list = await callProcedure(
            controller.list(),
            { query: {} },
            contextWith({ token: token() }).context
        )
        expect(list).toMatchObject({ backups: [], nextCursor: null })

        const readOnly = contextWith({
            token: token({ scopes: ['storage.read'] }),
        })
        await expect(
            callProcedure(
                controller.create(),
                { volumeName: 'data' },
                readOnly.context
            )
        ).rejects.toMatchObject({
            code: 'PERMISSION_DENIED',
            data: { statusCode: 403, details: { reason: 'scope_missing' } },
        })
    })

    it('maps typed backup errors to canonical payloads with reason/details', async () => {
        const quota = contextWith({ token: token(), quotaFull: true })
        const error = await callProcedure(
            controller.create(),
            { volumeName: 'data' },
            quota.context
        ).catch((failure: unknown) => failure)
        expect(error).toMatchObject({
            code: 'RESOURCE_EXHAUSTED',
            data: {
                statusCode: 429,
                reason: 'quota_exceeded',
                requestId: 'req_1',
                details: {
                    reason: 'quota_exceeded',
                    limit: 10,
                    volumeName: 'data',
                    traceparent: TRACEPARENT,
                },
            },
        })
        expect(quota.audits.length).toBeGreaterThan(0)

        const missing = contextWith({ token: token() })
        const notFound = await callProcedure(
            controller.restore(),
            { params: { backupId: BACKUP_ID }, body: { confirm: true } },
            missing.context
        ).catch((failure: unknown) => failure)
        expect(notFound).toMatchObject({
            code: 'NOT_FOUND',
            data: {
                statusCode: 404,
                reason: 'backup_not_found',
                requestId: 'req_1',
            },
        })
    })
})
