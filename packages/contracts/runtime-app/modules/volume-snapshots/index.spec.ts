import { oc } from '@orpc/contract'
import { OpenAPIGenerator } from '@orpc/openapi'
import { ZodToJsonSchemaConverter } from '@orpc/zod'
import { describe, expect, it } from 'vitest'

import {
    STORAGE_H03_PROCEDURE_REGISTRY_ADDITIONS,
    domainAppStorageFreeSpaceContract,
    runtimeStorageContract,
    runtimeStorageFreeSpaceContract,
    runtimeStorageFreeSpaceQuerySchema,
    runtimeStorageVolumeStatSchema,
    runtimeStorageVolumeStatsSchema,
} from '../storage'
import {
    VOLUME_SNAPSHOT_PROCEDURE_REGISTRY_ADDITIONS,
    domainAppVolumeSnapshotBackupContract,
    domainAppVolumeSnapshotsListContract,
    domainAppVolumeSnapshotDeleteContract,
    domainAppVolumeSnapshotRestoreContract,
    runtimeVolumeSnapshotBackupInputSchema,
    runtimeVolumeSnapshotOperationIdParamsSchema,
    runtimeVolumeSnapshotOperationSchema,
    runtimeVolumeSnapshotsContract,
    runtimeVolumeSnapshotsListQuerySchema,
} from './index'

const NOW = '2026-01-01T00:00:00.000Z'
const UUID = '00000000-0000-4000-8000-000000000001'

function operation(overrides: Record<string, unknown> = {}) {
    return {
        id: UUID,
        serviceId: '11111111-1111-4111-8111-111111111111',
        deploymentId: '22222222-2222-4222-8222-222222222222',
        environment: 'production',
        provider: 'kubernetes',
        volumeName: 'data',
        kind: 'backup',
        status: 'pending',
        externalNamespace: 'deployer',
        externalName: 'snap-data',
        externalUid: null,
        snapshotClass: null,
        artifactRef: null,
        restoreTargetVolume: null,
        sizeBytes: 0,
        checksum: null,
        refusal: null,
        error: null,
        createdAt: NOW,
        startedAt: NOW,
        finishedAt: null,
        updatedAt: NOW,
        ...overrides,
    }
}

describe('volume snapshot schemas', () => {
    it('validates operations and rejects extra restore/backup fields', () => {
        expect(
            runtimeVolumeSnapshotOperationSchema.parse(operation())
        ).toMatchObject({ provider: 'kubernetes', status: 'pending' })
        expect(
            runtimeVolumeSnapshotOperationSchema.safeParse(
                operation({
                    status: 'refused',
                    refusal: {
                        code: 'x',
                        dependency: 'd',
                        manualPath: 'm',
                        message: 'nope',
                    },
                })
            ).success
        ).toBe(true)
        expect(
            runtimeVolumeSnapshotOperationSchema.safeParse(
                operation({ sizeBytes: -1 })
            ).success
        ).toBe(false)
        expect(
            runtimeVolumeSnapshotBackupInputSchema.safeParse({
                volumeName: 'data',
                provider: 'nomad',
                extra: true,
            }).success
        ).toBe(false)
        expect(
            runtimeVolumeSnapshotBackupInputSchema.safeParse({
                volumeName: 'data',
                provider: 'nomad',
                snapshotClass: 'csi',
            }).success
        ).toBe(true)
        expect(runtimeVolumeSnapshotsListQuerySchema.parse({})).toEqual({
            limit: 20,
        })
        expect(
            runtimeVolumeSnapshotsListQuerySchema.parse({ limit: '5' })
        ).toEqual({ limit: 5 })
        expect(
            runtimeVolumeSnapshotsListQuerySchema.safeParse({ limit: 101 })
                .success
        ).toBe(false)
        expect(
            runtimeVolumeSnapshotOperationIdParamsSchema.safeParse({
                operationId: 'not-a-uuid',
            }).success
        ).toBe(false)
    })

    it('declares registry additions and route paths', () => {
        expect(VOLUME_SNAPSHOT_PROCEDURE_REGISTRY_ADDITIONS).toEqual([
            {
                id: 'volumeSnapshots.list',
                method: 'GET',
                path: '/v1/volume-snapshots',
                action: 'volumeSnapshots.list',
                feature: 'storage',
                scope: 'storage.read',
                servedBy: 'runtime',
            },
            {
                id: 'volumeSnapshots.backup',
                method: 'POST',
                path: '/v1/volume-snapshots',
                action: 'volumeSnapshots.backup',
                feature: 'storage',
                scope: 'storage.write',
                servedBy: 'runtime',
                mutation: true,
            },
            {
                id: 'volumeSnapshots.restore',
                method: 'POST',
                path: '/v1/volume-snapshots/{operationId}/restore',
                action: 'volumeSnapshots.restore',
                feature: 'storage',
                scope: 'storage.write',
                servedBy: 'runtime',
                mutation: true,
            },
            {
                id: 'volumeSnapshots.delete',
                method: 'DELETE',
                path: '/v1/volume-snapshots/{operationId}',
                action: 'volumeSnapshots.delete',
                feature: 'storage',
                scope: 'storage.write',
                servedBy: 'runtime',
                mutation: true,
            },
        ])
        expect(STORAGE_H03_PROCEDURE_REGISTRY_ADDITIONS).toEqual([
            {
                id: 'storage.freeSpace',
                method: 'GET',
                path: '/v1/storage/free-space',
                action: 'storage.freeSpace',
                feature: 'storage',
                scope: 'storage.read',
                servedBy: 'runtime',
            },
        ])
        expect(Object.keys(runtimeVolumeSnapshotsContract)).toEqual([
            'list',
            'backup',
            'restore',
            'delete',
        ])
        expect(domainAppVolumeSnapshotsListContract).toBeDefined()
        expect(domainAppVolumeSnapshotBackupContract).toBeDefined()
        expect(domainAppVolumeSnapshotRestoreContract).toBeDefined()
        expect(domainAppVolumeSnapshotDeleteContract).toBeDefined()
    })

    it('validates free-space query and stat schema', () => {
        expect(runtimeStorageFreeSpaceQuerySchema.parse({})).toEqual({
            staleAfterMs: 60000,
        })
        expect(
            runtimeStorageFreeSpaceQuerySchema.safeParse({
                staleAfterMs: 999,
            }).success
        ).toBe(false)
        expect(
            runtimeStorageFreeSpaceQuerySchema.safeParse({
                staleAfterMs: 3600001,
            }).success
        ).toBe(false)
        expect(
            runtimeStorageFreeSpaceQuerySchema.safeParse({
                warnFreePercent: 101,
            }).success
        ).toBe(false)
        expect(
            runtimeStorageVolumeStatSchema.safeParse({
                volumeName: 'data',
                mountPath: '/data',
                provider: 'volume',
                status: 'unknown',
                totalBytes: null,
                freeBytes: null,
                usedBytes: null,
                inodesTotal: null,
                inodesFree: null,
                collectedAt: null,
                staleAfterMs: 60000,
                reason: 'volume_stat_unavailable',
                dependency: 'volume-stat',
                manualPath:
                    'Run the runtime tier where the volume mount is accessible',
                warnings: [],
            }).success
        ).toBe(true)
    })

    it('generates OpenAPI runtime and domain paths', async () => {
        const generator = new OpenAPIGenerator({
            converters: [new ZodToJsonSchemaConverter()],
        })
        const base = {
            base: { info: { title: 'Deployer runtime', version: '1' } },
        }
        const runtimeOpenApi = (await generator.generate(
            oc.router({
                volumeSnapshots: runtimeVolumeSnapshotsContract,
                storage: runtimeStorageContract,
            }),
            base
        )) as unknown as Record<string, unknown>
        const paths = runtimeOpenApi.paths as Record<string, unknown>
        for (const path of [
            '/v1/volume-snapshots',
            '/v1/volume-snapshots/{operationId}/restore',
            '/v1/volume-snapshots/{operationId}',
            '/v1/storage/free-space',
        ]) {
            expect(paths[path], path).toBeDefined()
        }
        const domainOpenApi = (await generator.generate(
            oc.router({
                volumeSnapshotsList: domainAppVolumeSnapshotsListContract,
                volumeSnapshotBackup: domainAppVolumeSnapshotBackupContract,
                volumeSnapshotRestore: domainAppVolumeSnapshotRestoreContract,
                volumeSnapshotDelete: domainAppVolumeSnapshotDeleteContract,
                storageFreeSpace: domainAppStorageFreeSpaceContract,
            }),
            base
        )) as unknown as Record<string, unknown>
        const domainPaths = domainOpenApi.paths as Record<string, unknown>
        for (const path of [
            '/app/v1/runtime/volume-snapshots',
            '/app/v1/runtime/volume-snapshots/{operationId}/restore',
            '/app/v1/runtime/volume-snapshots/{operationId}',
            '/app/v1/runtime/storage/free-space',
        ]) {
            expect(domainPaths[path], path).toBeDefined()
        }
        expect(runtimeStorageFreeSpaceContract).toBeDefined()
        expect(runtimeStorageVolumeStatsSchema).toBeDefined()
    })
})
