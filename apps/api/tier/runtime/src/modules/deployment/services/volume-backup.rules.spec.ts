import { describe, expect, it } from 'vitest'

import { RuntimeInvalid } from '../../../core/runtime.errors'

import {
    BACKUP_VOLUME_NAME,
    backupArchivePath,
    backupMetadataPath,
    buildBackupContainer,
    buildDeleteContainer,
    buildDownloadContainer,
    buildListMetadataContainer,
    buildRestoreContainer,
    buildStatContainer,
    buildWriteMetadataContainer,
    containersMountingVolume,
    isSafeBackupId,
    isSafeVolumeName,
    parseBackupMetadataLines,
    parseSizeBytes,
    planVolumeBackupRetention,
    runningVolumeMountNames,
    serviceVolumeIdentity,
    toServiceVolume,
    type VolumeBackupMetadata,
} from './volume-backup.rules'

const SERVICE_ID = '11111111-1111-4111-8111-111111111111'
const OTHER_SERVICE_ID = '22222222-2222-4222-8222-222222222222'
const BACKUP_ID = '33333333-3333-4333-8333-333333333333'
const VOLUME = `deployer-storage-${SERVICE_ID.slice(0, 12)}-production`

describe('volume name validation', () => {
    it('accepts the names the platform produces', () => {
        expect(
            isSafeVolumeName('deployer-storage-11111111-1111-production')
        ).toBe(true)
        expect(isSafeVolumeName('deployer-storage-abc_1.data')).toBe(true)
    })

    it('refuses paths, flags and empty names', () => {
        for (const name of [
            '../etc/passwd',
            'volumes/../x',
            '',
            '-rm',
            'a b',
            'a:b',
            'a\\b',
        ]) {
            expect(isSafeVolumeName(name), name).toBe(false)
        }
    })
})

describe('backup id validation', () => {
    it('accepts only generated UUID shape', () => {
        expect(isSafeBackupId(BACKUP_ID)).toBe(true)
        expect(isSafeBackupId('../../etc/passwd')).toBe(false)
        expect(isSafeBackupId('/tmp/x')).toBe(false)
        expect(isSafeBackupId('not-a-uuid')).toBe(false)
    })

    it('refuses a path before it reaches a container', () => {
        expect(() => backupArchivePath('../escape')).toThrow(RuntimeInvalid)
        expect(() => backupMetadataPath('../escape')).toThrow(RuntimeInvalid)
    })
})

describe('backup/restore argv', () => {
    it('backs up the source read-only and writes only to the platform backup volume', () => {
        const options = buildBackupContainer({
            volumeName: 'deployer-storage-11111111-1111-production',
            backupId: BACKUP_ID,
        })

        expect(options.Cmd).toEqual([
            'tar',
            'czf',
            `/backups/${BACKUP_ID}.tar.gz`,
            '-C',
            '/source',
            '.',
        ])
        expect(options.HostConfig?.Mounts).toEqual([
            {
                Type: 'volume',
                Source: 'deployer-storage-11111111-1111-production',
                Target: '/source',
                ReadOnly: true,
            },
            {
                Type: 'volume',
                Source: BACKUP_VOLUME_NAME,
                Target: '/backups',
                ReadOnly: false,
            },
        ])
        expect(options.HostConfig?.NetworkMode).toBe('none')
        expect(options.Labels?.['deployer.managed']).toBeUndefined()
    })

    it('restores from the backup volume into the target volume', () => {
        const options = buildRestoreContainer({
            volumeName: 'deployer-storage-11111111-1111-production',
            backupId: BACKUP_ID,
        })

        expect(options.Cmd).toEqual([
            'tar',
            'xzf',
            `/backups/${BACKUP_ID}.tar.gz`,
            '-C',
            '/target',
        ])
        expect(options.HostConfig?.Mounts).toEqual([
            {
                Type: 'volume',
                Source: BACKUP_VOLUME_NAME,
                Target: '/backups',
                ReadOnly: true,
            },
            {
                Type: 'volume',
                Source: 'deployer-storage-11111111-1111-production',
                Target: '/target',
                ReadOnly: false,
            },
        ])
    })

    it('composes the remaining one-shot commands without a user-supplied path', () => {
        expect(buildDownloadContainer(BACKUP_ID).Cmd).toEqual([
            'base64',
            `/backups/${BACKUP_ID}.tar.gz`,
        ])
        expect(buildDeleteContainer(BACKUP_ID).Cmd).toEqual([
            'rm',
            '-f',
            `/backups/${BACKUP_ID}.tar.gz`,
            `/backups/${BACKUP_ID}.json`,
        ])
        expect(buildStatContainer({ backupId: BACKUP_ID }).Cmd).toEqual([
            'stat',
            '-c',
            '%s',
            `/backups/${BACKUP_ID}.tar.gz`,
        ])
        expect(buildListMetadataContainer().Cmd).toContain('find')
        expect(
            buildListMetadataContainer().HostConfig?.Mounts?.[0]
        ).toMatchObject({
            Source: BACKUP_VOLUME_NAME,
            Target: '/backups',
            ReadOnly: true,
        })
    })

    it('writes the sidecar through a constant script with generated argv and env', () => {
        const metadata: VolumeBackupMetadata = {
            id: BACKUP_ID,
            volumeName: 'deployer-storage-11111111-1111-production',
            serviceId: SERVICE_ID,
            environment: 'production',
            sizeBytes: 2048,
            createdAt: '2026-01-01T00:00:00.000Z',
            status: 'completed',
            encryption: {
                status: 'unencrypted',
                algorithm: null,
                version: null,
                keyVersion: null,
                kdfVersion: null,
                nonceBase64: null,
                tagBase64: null,
                plaintextSizeBytes: null,
                plaintextSha256: null,
            },
            lastDrill: null,
            drills: [],
            source: 'local',
            sourceDestination: null,
            remote: {
                status: 'not-configured',
                destination: null,
                objectKey: null,
                uploadedAt: null,
                sizeBytes: null,
                etag: null,
                error: null,
            },
            secondary: {
                status: 'not-configured',
                destination: null,
                objectKey: null,
                uploadedAt: null,
                sizeBytes: null,
                etag: null,
                error: null,
            },
        }
        const options = buildWriteMetadataContainer({
            backupId: BACKUP_ID,
            metadata,
        })

        expect(options.Cmd).toEqual([
            'sh',
            '-c',
            'printf "%s" "$METADATA_JSON" > "/backups/$1.json"',
            'write-metadata',
            BACKUP_ID,
        ])
        expect(options.Env).toEqual([
            `METADATA_JSON=${JSON.stringify(metadata)}`,
        ])
    })
})

describe('service volume attribution', () => {
    it('matches the local-provider name and derives the environment', () => {
        expect(serviceVolumeIdentity({ Name: VOLUME }, SERVICE_ID)).toEqual({
            ownership: 'name',
            environment: 'production',
        })
    })

    it('matches the swarm stable volume and the full-id environment form', () => {
        expect(
            serviceVolumeIdentity(
                { Name: `deployer-storage-${SERVICE_ID}` },
                SERVICE_ID
            )
        ).toEqual({ ownership: 'name', environment: null })
        expect(
            serviceVolumeIdentity(
                { Name: `deployer-storage-${SERVICE_ID}-staging` },
                SERVICE_ID
            )
        ).toEqual({ ownership: 'name', environment: 'staging' })
    })

    it('lets an explicit label win, including a label for another service', () => {
        expect(
            serviceVolumeIdentity(
                {
                    Name: 'custom-data',
                    Labels: {
                        'deployer.service_id': SERVICE_ID,
                        'deployer.environment': 'qa',
                    },
                },
                SERVICE_ID
            )
        ).toEqual({ ownership: 'label', environment: 'qa' })

        expect(
            serviceVolumeIdentity(
                {
                    Name: VOLUME,
                    Labels: { 'deployer.service_id': OTHER_SERVICE_ID },
                },
                SERVICE_ID
            )
        ).toBeNull()
    })

    it('ignores unrelated volumes', () => {
        expect(
            serviceVolumeIdentity(
                { Name: 'deployer-storage-222222222222-production' },
                SERVICE_ID
            )
        ).toBeNull()
        expect(
            serviceVolumeIdentity({ Name: 'unrelated' }, SERVICE_ID)
        ).toBeNull()
    })

    it('maps usage and running mounts into the list row', () => {
        const row = toServiceVolume(
            {
                Name: VOLUME,
                Driver: 'local',
                CreatedAt: '2026-01-01T00:00:00.000Z',
                UsageData: { Size: 4096 },
            },
            SERVICE_ID,
            new Set([VOLUME])
        )

        expect(row).toEqual({
            name: VOLUME,
            driver: 'local',
            createdAt: '2026-01-01T00:00:00.000Z',
            sizeBytes: 4096,
            environment: 'production',
            ownership: 'name',
            inUse: true,
        })
    })
})

describe('running containers', () => {
    it('collects the volume names a running set mounts', () => {
        expect(
            runningVolumeMountNames([
                {
                    Mounts: [
                        { Type: 'volume', Name: 'a' },
                        { Type: 'bind', Name: 'b' },
                    ],
                },
            ])
        ).toEqual(new Set(['a']))
    })

    it('names the containers that mount the target volume', () => {
        expect(
            containersMountingVolume(
                [
                    {
                        Names: ['/api'],
                        Mounts: [{ Type: 'volume', Name: 'data' }],
                    },
                    {
                        Id: 'other',
                        Mounts: [{ Type: 'volume', Name: 'other' }],
                    },
                ],
                'data'
            )
        ).toEqual(['api'])
    })
})

describe('metadata listing', () => {
    it('parses one JSON sidecar per line and skips corrupt lines', () => {
        const metadata: VolumeBackupMetadata = {
            id: BACKUP_ID,
            volumeName: VOLUME,
            serviceId: SERVICE_ID,
            environment: 'production',
            sizeBytes: 2048,
            createdAt: '2026-01-01T00:00:00.000Z',
            status: 'completed',
            encryption: {
                status: 'unencrypted',
                algorithm: null,
                version: null,
                keyVersion: null,
                kdfVersion: null,
                nonceBase64: null,
                tagBase64: null,
                plaintextSizeBytes: null,
                plaintextSha256: null,
            },
            lastDrill: null,
            drills: [],
            source: 'local',
            sourceDestination: null,
            remote: {
                status: 'not-configured',
                destination: null,
                objectKey: null,
                uploadedAt: null,
                sizeBytes: null,
                etag: null,
                error: null,
            },
            secondary: {
                status: 'not-configured',
                destination: null,
                objectKey: null,
                uploadedAt: null,
                sizeBytes: null,
                etag: null,
                error: null,
            },
        }
        const output = `${JSON.stringify(metadata)}\nnot-json\n{"id":"missing"}\n`

        expect(parseBackupMetadataLines(output)).toEqual([metadata])
    })

    it('reads a byte count only when the stat output is a number', () => {
        expect(parseSizeBytes('4096\n')).toBe(4096)
        expect(parseSizeBytes('oops')).toBeNull()
        expect(parseSizeBytes('')).toBeNull()
    })
})

describe('volume backup retention', () => {
    const backup = (
        id: string,
        minute: number,
        overrides: Partial<VolumeBackupMetadata> = {}
    ): VolumeBackupMetadata => ({
        id,
        volumeName: VOLUME,
        serviceId: SERVICE_ID,
        environment: 'production',
        sizeBytes: 2048,
        createdAt: `2026-01-01T00:${String(minute).padStart(2, '0')}:00.000Z`,
        status: 'completed',
        encryption: {
            status: 'unencrypted',
            algorithm: null,
            version: null,
            keyVersion: null,
            kdfVersion: null,
            nonceBase64: null,
            tagBase64: null,
            plaintextSizeBytes: null,
            plaintextSha256: null,
        },
        lastDrill: null,
        drills: [],
        source: 'local',
        sourceDestination: null,
        remote: {
            status: 'not-configured',
            destination: null,
            objectKey: null,
            uploadedAt: null,
            sizeBytes: null,
            etag: null,
            error: null,
        },
        secondary: {
            status: 'not-configured',
            destination: null,
            objectKey: null,
            uploadedAt: null,
            sizeBytes: null,
            etag: null,
            error: null,
        },
        ...overrides,
    })

    const ids = (...values: string[]) => values

    it('keeps the newest 3 completed backups and prunes the older ones', () => {
        const rows = [
            backup('00000001-0000-4000-8000-000000000000', 1),
            backup('00000002-0000-4000-8000-000000000000', 2),
            backup('00000003-0000-4000-8000-000000000000', 3),
            backup('00000004-0000-4000-8000-000000000000', 4),
            backup('00000005-0000-4000-8000-000000000000', 5),
        ]

        expect(planVolumeBackupRetention(rows, 3).prunedIds.sort()).toEqual(
            ids(
                '00000001-0000-4000-8000-000000000000',
                '00000002-0000-4000-8000-000000000000'
            ).sort()
        )
    })

    it('keeps only the newest completed backup when keep is 1', () => {
        const rows = [
            backup('00000001-0000-4000-8000-000000000000', 1),
            backup('00000002-0000-4000-8000-000000000000', 2),
        ]

        expect(planVolumeBackupRetention(rows, 1)).toMatchObject({
            completedCount: 2,
            prunedIds: ['00000001-0000-4000-8000-000000000000'],
        })
    })

    it('defaults to keeping 7 and deletes nothing when under the limit', () => {
        const rows = Array.from({ length: 7 }, (_, index) =>
            backup(
                `0000000${String(index)}-0000-4000-8000-000000000000`,
                index
            )
        )

        expect(planVolumeBackupRetention(rows, 7).prunedIds).toEqual([])
    })

    it('never prunes the newest completed row, even with keep 0', () => {
        const rows = [
            backup('00000001-0000-4000-8000-000000000000', 1),
            backup('00000002-0000-4000-8000-000000000000', 2),
        ]

        expect(planVolumeBackupRetention(rows, 0).prunedIds).toEqual([
            '00000001-0000-4000-8000-000000000000',
        ])
    })

    it('protects the just-created backup even when the listing has not seen it', () => {
        const rows = [
            backup('00000001-0000-4000-8000-000000000000', 1),
            backup('00000002-0000-4000-8000-000000000000', 2),
        ]

        expect(
            planVolumeBackupRetention(rows, 1, {
                localArchiveIds: new Set(rows.map((row) => row.id)),
                remoteCopyIds: new Set(),
                protectId: BACKUP_ID,
            })
        ).toEqual({
            completedCount: 3,
            prunedIds: [
                '00000002-0000-4000-8000-000000000000',
                '00000001-0000-4000-8000-000000000000',
            ],
            skippedRemoteOnlyIds: [],
        })
    })

    it('ignores failed and in-flight rows', () => {
        const rows = [
            backup('00000001-0000-4000-8000-000000000000', 1, {
                status: 'failed',
            }),
            backup('00000002-0000-4000-8000-000000000000', 2, {
                status: 'creating',
            }),
            backup('00000003-0000-4000-8000-000000000000', 3),
            backup('00000004-0000-4000-8000-000000000000', 4),
        ]

        expect(planVolumeBackupRetention(rows, 1)).toEqual({
            completedCount: 2,
            prunedIds: ['00000003-0000-4000-8000-000000000000'],
            skippedRemoteOnlyIds: [],
        })
    })

    it('keeps an older row whose only remaining copy is remote', () => {
        const rows = [
            backup('00000001-0000-4000-8000-000000000000', 1),
            backup('00000002-0000-4000-8000-000000000000', 2),
        ]

        expect(
            planVolumeBackupRetention(rows, 1, {
                localArchiveIds: new Set([
                    '00000001-0000-4000-8000-000000000000',
                ]),
                remoteCopyIds: new Set([
                    '00000002-0000-4000-8000-000000000000',
                ]),
                protectId: BACKUP_ID,
            })
        ).toMatchObject({
            prunedIds: ['00000001-0000-4000-8000-000000000000'],
            skippedRemoteOnlyIds: [
                '00000002-0000-4000-8000-000000000000',
            ],
        })
    })

    it('applies the limit per volume, not across the service', () => {
        const otherVolume = 'deployer-storage-111111111111-staging'
        const rows = [
            backup('00000001-0000-4000-8000-000000000000', 1),
            backup('00000002-0000-4000-8000-000000000000', 2),
            backup('00000003-0000-4000-8000-000000000000', 3, {
                volumeName: otherVolume,
            }),
            backup('00000004-0000-4000-8000-000000000000', 4, {
                volumeName: otherVolume,
            }),
        ]

        expect(planVolumeBackupRetention(rows, 1).prunedIds.sort()).toEqual(
            ids(
                '00000001-0000-4000-8000-000000000000',
                '00000003-0000-4000-8000-000000000000'
            ).sort()
        )
    })
})
