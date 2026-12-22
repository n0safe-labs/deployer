import { oc } from '@orpc/contract'
import { OpenAPIGenerator } from '@orpc/openapi'
import { ZodToJsonSchemaConverter } from '@orpc/zod'
import { describe, expect, it } from 'vitest'

import {
    VOLUME_BACKUP_PROCEDURE_REGISTRY_ADDITIONS,
    domainAppVolumeBackupCreateContract,
    domainAppVolumeBackupDeleteContract,
    domainAppVolumeBackupDrillContract,
    domainAppVolumeBackupGetContract,
    domainAppVolumeBackupRestoreContract,
    domainAppVolumeBackupsListContract,
    runtimeVolumeBackupCreateInputSchema,
    runtimeVolumeBackupDeleteSchema,
    runtimeVolumeBackupDrillSchema,
    runtimeVolumeBackupListQuerySchema,
    runtimeVolumeBackupRestoreInputSchema,
    runtimeVolumeBackupRestoreSchema,
    runtimeVolumeBackupRunSchema,
    runtimeVolumeBackupSchema,
    runtimeVolumeBackupsContract,
} from './index'

const UUID = '00000000-0000-4000-8000-000000000123'
const NOW = '2026-01-01T00:00:00.000Z'

const backup = {
    id: UUID,
    volumeName: 'data',
    provider: 'local' as const,
    destination: 'local' as const,
    status: 'ready' as const,
    sizeBytes: 42,
    checksum: 'a'.repeat(64),
    compression: 'gzip' as const,
    storageLocation: `local:volume-backups/${UUID}.tar.gz`,
    credentialRef: null,
    manifest: { volumeName: 'data' },
    error: null,
    createdBy: null,
    createdAt: NOW,
    updatedAt: NOW,
    deletedAt: null,
}

const run = {
    id: UUID,
    backupId: UUID,
    kind: 'backup' as const,
    status: 'succeeded' as const,
    error: null,
    startedAt: NOW,
    finishedAt: NOW,
}

function routeOf(contract: unknown) {
    return (
        contract as {
            readonly '~orpc': {
                readonly meta: {
                    readonly '~openapi'?: {
                        readonly path?: string
                        readonly method?: string
                    }
                }
            }
        }
    )['~orpc'].meta['~openapi']
}

describe('volume-backups contract', () => {
    it('validates backup and run views and bounds', () => {
        expect(runtimeVolumeBackupSchema.parse(backup)).toEqual(backup)
        expect(runtimeVolumeBackupRunSchema.parse(run)).toEqual(run)
        expect(
            runtimeVolumeBackupSchema.safeParse({
                ...backup,
                sizeBytes: -1,
            }).success
        ).toBe(false)
        expect(
            runtimeVolumeBackupSchema.safeParse({
                ...backup,
                provider: 'ftp',
            }).success
        ).toBe(false)
        expect(
            runtimeVolumeBackupSchema.safeParse({
                ...backup,
                compression: 'brotli',
            }).success
        ).toBe(false)
        expect(
            runtimeVolumeBackupRunSchema.safeParse({
                ...run,
                status: 'done',
            }).success
        ).toBe(false)
    })

    it('applies create defaults and refuses caller-supplied ids', () => {
        expect(
            runtimeVolumeBackupCreateInputSchema.parse({
                volumeName: ' data ',
            })
        ).toEqual({
            volumeName: 'data',
            destination: 'local',
            compression: 'gzip',
            provider: 'local',
        })
        for (const forbidden of [
            'id',
            'backupId',
            'organizationId',
            'serviceId',
            'deploymentId',
            'workloadId',
            'projectId',
        ]) {
            expect(
                runtimeVolumeBackupCreateInputSchema.safeParse({
                    volumeName: 'data',
                    [forbidden]: UUID,
                }).success
            ).toBe(false)
        }
        expect(
            runtimeVolumeBackupCreateInputSchema.safeParse({
                volumeName: '',
            }).success
        ).toBe(false)
        expect(
            runtimeVolumeBackupCreateInputSchema.safeParse({
                volumeName: 'x'.repeat(256),
            }).success
        ).toBe(false)
    })

    it('validates list query, restore confirmation and outputs', () => {
        expect(runtimeVolumeBackupListQuerySchema.parse({})).toEqual({
            limit: 20,
        })
        expect(
            runtimeVolumeBackupListQuerySchema.parse({
                limit: '100',
                cursor: 'abc',
                volumeName: 'data',
            })
        ).toEqual({ limit: 100, cursor: 'abc', volumeName: 'data' })
        expect(
            runtimeVolumeBackupListQuerySchema.safeParse({ limit: 0 }).success
        ).toBe(false)
        expect(
            runtimeVolumeBackupListQuerySchema.safeParse({ limit: 101 }).success
        ).toBe(false)

        expect(
            runtimeVolumeBackupRestoreInputSchema.safeParse({ confirm: false })
                .success
        ).toBe(false)
        expect(
            runtimeVolumeBackupRestoreInputSchema.parse({
                confirm: true,
                targetVolumeName: 'data',
            })
        ).toEqual({ confirm: true, targetVolumeName: 'data' })
        expect(
            runtimeVolumeBackupRestoreSchema.parse({
                backupId: UUID,
                volumeName: 'data',
                restoredAt: NOW,
                run,
                message: 'restored',
            }).backupId
        ).toBe(UUID)
        expect(
            runtimeVolumeBackupDrillSchema.parse({
                backupId: UUID,
                status: 'succeeded',
                checksumVerified: true,
                manifestValid: true,
                restoredFileCount: 2,
                message: 'drilled',
                run,
            }).status
        ).toBe('succeeded')
        expect(
            runtimeVolumeBackupDeleteSchema.parse({
                deleted: true,
                backupId: UUID,
            })
        ).toEqual({ deleted: true, backupId: UUID })
    })

    it('declares v1 and domain paths, methods and registry entries', () => {
        const contract = runtimeVolumeBackupsContract as unknown as {
            readonly list: unknown
            readonly get: unknown
            readonly create: unknown
            readonly restore: unknown
            readonly drill: unknown
            readonly delete: unknown
        }
        expect(routeOf(contract.list)).toMatchObject({
            method: 'GET',
            path: '/v1/storage/volume-backups',
        })
        expect(routeOf(contract.get)).toMatchObject({
            method: 'GET',
            path: '/v1/storage/volume-backups/{backupId}',
        })
        expect(routeOf(contract.create)).toMatchObject({
            method: 'POST',
            path: '/v1/storage/volume-backups',
        })
        expect(routeOf(contract.restore)).toMatchObject({
            method: 'POST',
            path: '/v1/storage/volume-backups/{backupId}/restore',
        })
        expect(routeOf(contract.drill)).toMatchObject({
            method: 'POST',
            path: '/v1/storage/volume-backups/{backupId}/drill',
        })
        expect(routeOf(contract.delete)).toMatchObject({
            method: 'DELETE',
            path: '/v1/storage/volume-backups/{backupId}',
        })

        expect(routeOf(domainAppVolumeBackupsListContract)).toMatchObject({
            method: 'GET',
            path: '/app/v1/runtime/storage/volume-backups',
        })
        expect(routeOf(domainAppVolumeBackupGetContract)).toMatchObject({
            method: 'GET',
            path: '/app/v1/runtime/storage/volume-backups/{backupId}',
        })
        expect(routeOf(domainAppVolumeBackupCreateContract)).toMatchObject({
            method: 'POST',
            path: '/app/v1/runtime/storage/volume-backups',
        })
        expect(routeOf(domainAppVolumeBackupRestoreContract)).toMatchObject({
            method: 'POST',
            path: '/app/v1/runtime/storage/volume-backups/{backupId}/restore',
        })
        expect(routeOf(domainAppVolumeBackupDrillContract)).toMatchObject({
            method: 'POST',
            path: '/app/v1/runtime/storage/volume-backups/{backupId}/drill',
        })
        expect(routeOf(domainAppVolumeBackupDeleteContract)).toMatchObject({
            method: 'DELETE',
            path: '/app/v1/runtime/storage/volume-backups/{backupId}',
        })

        expect(VOLUME_BACKUP_PROCEDURE_REGISTRY_ADDITIONS).toHaveLength(6)
        expect(VOLUME_BACKUP_PROCEDURE_REGISTRY_ADDITIONS).toEqual([
            {
                id: 'storage.volumeBackups.list',
                method: 'GET',
                path: '/v1/storage/volume-backups',
                action: 'storage.volumeBackups.list',
                feature: 'storage',
                scope: 'storage.read',
                servedBy: 'runtime',
            },
            {
                id: 'storage.volumeBackups.get',
                method: 'GET',
                path: '/v1/storage/volume-backups/{backupId}',
                action: 'storage.volumeBackups.get',
                feature: 'storage',
                scope: 'storage.read',
                servedBy: 'runtime',
            },
            {
                id: 'storage.volumeBackups.create',
                method: 'POST',
                path: '/v1/storage/volume-backups',
                action: 'storage.volumeBackups.create',
                feature: 'storage',
                scope: 'storage.write',
                servedBy: 'runtime',
                mutation: true,
            },
            {
                id: 'storage.volumeBackups.restore',
                method: 'POST',
                path: '/v1/storage/volume-backups/{backupId}/restore',
                action: 'storage.volumeBackups.restore',
                feature: 'storage',
                scope: 'storage.write',
                servedBy: 'runtime',
                mutation: true,
            },
            {
                id: 'storage.volumeBackups.drill',
                method: 'POST',
                path: '/v1/storage/volume-backups/{backupId}/drill',
                action: 'storage.volumeBackups.drill',
                feature: 'storage',
                scope: 'storage.write',
                servedBy: 'runtime',
                mutation: true,
            },
            {
                id: 'storage.volumeBackups.delete',
                method: 'DELETE',
                path: '/v1/storage/volume-backups/{backupId}',
                action: 'storage.volumeBackups.delete',
                feature: 'storage',
                scope: 'storage.write',
                servedBy: 'runtime',
                mutation: true,
            },
        ])
    })

    it('generates OpenAPI for the volume-backups routers', async () => {
        const generator = new OpenAPIGenerator({
            converters: [new ZodToJsonSchemaConverter()],
        })
        const document = (await generator.generate(
            oc.router({ volumeBackups: runtimeVolumeBackupsContract }),
            { base: { info: { title: 'volume backups', version: '1.0.0' } } }
        )) as unknown as { paths?: Record<string, unknown> }
        expect(document.paths?.['/v1/storage/volume-backups']).toBeDefined()
        expect(
            document.paths?.['/v1/storage/volume-backups/{backupId}/restore']
        ).toBeDefined()
    })
})
