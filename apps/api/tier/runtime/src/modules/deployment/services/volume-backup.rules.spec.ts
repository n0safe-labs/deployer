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
