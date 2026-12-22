import { describe, expect, it } from 'vitest'

import type {
    DatabasePitrBaseBackup,
    DatabasePitrWalSegment,
} from '@deployer/runtime-contracts'

import {
    buildManagedDatabaseSpec,
    DATABASE_DATA_PATHS,
} from '../managed-database/managed-database.rules'

import {
    PITR_ARCHIVE_COMMAND,
    PITR_EXTRACT_SCRIPT,
    PITR_RESTORE_COMMAND,
    PITR_WAL_ARCHIVE_PATH,
    assertPitrArchiveDestination,
    assertPitrArchiveVolume,
    assertPitrEngine,
    assertPitrServiceLayout,
    buildPitrStatus,
    formatLsn,
    nextWalSegment,
    parseLsn,
    parsePitrArchiveListing,
    parsePitrArchiverState,
    parsePitrBaseBackupManifest,
    parsePitrSha256,
    parseWalSegmentName,
    pitrArchiveCommand,
    pitrArchiveVolumeName,
    pitrBaseBackupStorageKey,
    pitrPostgresArgs,
    pitrScratchVolumeName,
    planBaseBackupRetention,
    planPitrRetention,
    planPitrRestore,
    readServiceMounts,
    recoverableWindow,
    safePitrError,
    safePitrFailureSentence,
    walSegmentName,
    walSegmentRange,
    walSummary,
} from './pitr.rules'

const HOUR = 60 * 60 * 1000
const NOW = new Date('2026-12-07T12:00:00.000Z')

function base(
    overrides: Partial<DatabasePitrBaseBackup> = {}
): DatabasePitrBaseBackup {
    return {
        id: '11111111-1111-4111-8111-111111111111',
        databaseId: '99999999-9999-4999-8999-999999999999',
        status: 'completed',
        timeline: 1,
        systemIdentifier: '7000000000000000001',
        postgresVersion: '16.4',
        startLsn: '0/1000000',
        stopLsn: '0/2000000',
        startedAt: new Date('2026-12-07T08:00:00.000Z'),
        stoppedAt: new Date('2026-12-07T09:00:00.000Z'),
        storageKey: 'base/11111111-1111-4111-8111-111111111111',
        archiveVolume: 'deployer-pitr-wal-test',
        checksum:
            'aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa',
        sizeBytes: 2048,
        firstWalSegment: '000000010000000000000001',
        lastWalSegment: '000000010000000000000002',
        error: null,
        prunedAt: null,
        ...overrides,
    }
}

function segment(
    overrides: Partial<DatabasePitrWalSegment> = {}
): DatabasePitrWalSegment {
    return {
        databaseId: '99999999-9999-4999-8999-999999999999',
        timeline: 1,
        segment: '000000010000000000000001',
        startLsn: '0/1000000',
        endLsn: '0/2000000',
        status: 'archived',
        sizeBytes: 16 * 1024 * 1024,
        archivedAt: new Date('2026-12-07T09:05:00.000Z'),
        prunedAt: null,
        ...overrides,
    }
}

describe('PITR service spec', () => {
    const database = {
        serviceName: 'db-1234-postgres',
        image: 'postgres:16-alpine',
        port: 5432,
        volumeName: 'deployer-db-abc',
        databaseName: 'app',
        username: 'app',
        password: 'p@ss word',
        engine: 'postgres' as const,
    }

    it('mounts a separate archive volume and adds the archiving args', () => {
        const spec = buildManagedDatabaseSpec({
            ...database,
            pitr: { archiveVolume: 'deployer-pitr-wal-abc' },
        })
        expect(spec.mounts).toEqual([
            {
                type: 'volume',
                source: 'deployer-db-abc',
                target: DATABASE_DATA_PATHS.postgres,
                readOnly: false,
            },
            {
                type: 'volume',
                source: 'deployer-pitr-wal-abc',
                target: PITR_WAL_ARCHIVE_PATH,
                readOnly: false,
            },
        ])
        expect(spec.args).toEqual(pitrPostgresArgs())
        expect(spec.args).toContain('wal_level=replica')
        expect(spec.args).toContain('archive_mode=on')
        expect(spec.args).toContain('archive_timeout=60')
        expect(spec.args).toContain(`archive_command=${PITR_ARCHIVE_COMMAND}`)
        expect(spec.labels['deployer.pitr_enabled']).toBe('true')
        expect(spec.labels['deployer.pitr_archive_volume']).toBe(
            'deployer-pitr-wal-abc'
        )
    })

    it('refuses a non-Postgres engine and the data volume as the archive', () => {
        expect(() =>
            buildManagedDatabaseSpec({
                ...database,
                engine: 'mysql',
                pitr: { archiveVolume: 'deployer-pitr-wal-abc' },
            })
        ).toThrow(/only available for Postgres/i)
        expect(() =>
            buildManagedDatabaseSpec({
                ...database,
                pitr: { archiveVolume: database.volumeName },
            })
        ).toThrow(/separate volume/i)
        expect(() => {
            assertPitrArchiveVolume('not a volume', 'deployer-pitr-wal-abc')
        }).toThrow(/valid Docker volume/i)
        expect(() => {
            assertPitrEngine('redis')
        }).toThrow(/only available/i)
        expect(() => {
            assertPitrArchiveDestination('s3://access:secret@bucket/prefix')
        }).toThrow(/must not contain credentials/i)
        expect(() => {
            assertPitrArchiveDestination('')
        }).toThrow(/non-empty label/i)
        expect(() =>
            buildManagedDatabaseSpec({ ...database, engine: 'postgres' })
        ).not.toThrow()
    })

    it('pins the archive command: no silent success, no caller interpolation', () => {
        expect(pitrArchiveCommand()).toBe(
            'umask 077; test ! -f /wal-archive/%f && cp %p /wal-archive/%f'
        )
        expect(pitrArchiveCommand()).not.toContain('|| true')
        expect(pitrPostgresArgs()).toEqual([
            '-c',
            'wal_level=replica',
            '-c',
            'archive_mode=on',
            '-c',
            'archive_timeout=60',
            '-c',
            `archive_command=${PITR_ARCHIVE_COMMAND}`,
        ])
    })

    it('names volumes from the database id and never reuses the data volume', () => {
        const archive = pitrArchiveVolumeName(
            '12345678-1234-4234-8234-123456789012'
        )
        expect(archive).toBe('deployer-pitr-wal-1234567812344234')
        expect(archive).not.toBe('deployer-db-1234567812344234')
        expect(pitrScratchVolumeName('abcdef0123456789')).toBe(
            'deployer-pitr-restore-abcdef0123456789'
        )
        expect(
            pitrBaseBackupStorageKey('11111111-1111-4111-8111-111111111111')
        ).toBe('base/11111111-1111-4111-8111-111111111111')
        expect(() => pitrScratchVolumeName('../etc')).toThrow(
            /scratch-volume token/
        )
    })

    it('reads the service mounts and refuses a layout PITR cannot use', () => {
        const inspected = {
            Spec: {
                TaskTemplate: {
                    ContainerSpec: {
                        Mounts: [
                            {
                                Type: 'volume',
                                Source: 'deployer-db-abc',
                                Target: DATABASE_DATA_PATHS.postgres,
                            },
                        ],
                    },
                },
            },
        }
        expect(readServiceMounts(inspected)).toEqual([
            {
                type: 'volume',
                source: 'deployer-db-abc',
                target: DATABASE_DATA_PATHS.postgres,
            },
        ])
        expect(() => {
            assertPitrServiceLayout({
                mounts: readServiceMounts(inspected),
                dataVolume: 'deployer-db-abc',
                archiveVolume: 'deployer-pitr-wal-abc',
                dataPath: DATABASE_DATA_PATHS.postgres,
            })
        }).not.toThrow()

        expect(() => {
            assertPitrServiceLayout({
                mounts: [
                    {
                        type: 'bind',
                        source: '/srv/data',
                        target: DATABASE_DATA_PATHS.postgres,
                    },
                ],
                dataVolume: 'deployer-db-abc',
                archiveVolume: 'deployer-pitr-wal-abc',
                dataPath: DATABASE_DATA_PATHS.postgres,
            })
        }).toThrow(/not the named volume/i)

        expect(() => {
            assertPitrServiceLayout({
                mounts: [
                    {
                        type: 'volume',
                        source: 'deployer-db-abc',
                        target: DATABASE_DATA_PATHS.postgres,
                    },
                    {
                        type: 'volume',
                        source: 'deployer-pitr-wal-abc',
                        target: '/somewhere-else',
                    },
                ],
                dataVolume: 'deployer-db-abc',
                archiveVolume: 'deployer-pitr-wal-abc',
                dataPath: DATABASE_DATA_PATHS.postgres,
            })
        }).toThrow(/already mounted for another purpose/i)
    })
})

describe('LSN and WAL segment arithmetic', () => {
    it('round-trips an LSN and derives the segment name and range', () => {
        expect(parseLsn('0/1000000')).toBe(16_777_216n)
        expect(formatLsn(16_777_216n)).toBe('0/1000000')
        expect(walSegmentName(1, '0/1000000')).toBe('000000010000000000000001')
        expect(walSegmentName(1, '0/0')).toBe('000000010000000000000000')
        expect(walSegmentRange('000000010000000000000001')).toEqual({
            timeline: 1,
            startLsn: '0/1000000',
            endLsn: '0/2000000',
        })
        expect(parseWalSegmentName('000000010000000000000001')).toEqual({
            timeline: 1,
            log: 0n,
            segment: 1n,
        })
        expect(nextWalSegment('000000010000000000000001')).toBe(
            '000000010000000000000002'
        )
        expect(nextWalSegment('0000000100000000000000FF')).toBe(
            '000000010000000100000000'
        )
        expect(nextWalSegment('00000001FFFFFFFF000000FF')).toBeNull()
        expect(parseLsn('not-an-lsn')).toBeNull()
        expect(walSegmentRange('not-a-segment')).toBeNull()
    })
})

describe('PITR metadata parsing', () => {
    it('reads the base manifest WAL range and start time', () => {
        const manifest = parsePitrBaseBackupManifest(
            JSON.stringify({
                'PostgreSQL-Backup-Manifest-Version': 2,
                'WAL-Ranges': [
                    {
                        Timeline: 1,
                        'Start-LSN': '0/1000000',
                        'End-LSN': '0/2000000',
                    },
                ],
                'Start-Time': '2026-12-07T08:00:00.000Z',
            })
        )
        expect(manifest).toEqual({
            timeline: 1,
            startLsn: '0/1000000',
            stopLsn: '0/2000000',
            startTime: new Date('2026-12-07T08:00:00.000Z'),
        })
        expect(parsePitrBaseBackupManifest('{"WAL-Ranges":[]}')).toBeNull()
        expect(parsePitrBaseBackupManifest('not json')).toBeNull()
        expect(
            parsePitrBaseBackupManifest(
                JSON.stringify({
                    'WAL-Ranges': [
                        {
                            Timeline: 1,
                            'Start-LSN': '0/1000000',
                            'End-LSN': '0/2000000',
                        },
                        {
                            Timeline: 2,
                            'Start-LSN': '0/3000000',
                            'End-LSN': '0/4000000',
                        },
                    ],
                })
            )
        ).toBeNull()
    })

    it('unpacks only a checksum-matched base and arms a promoted recovery', () => {
        expect(PITR_EXTRACT_SCRIPT).toContain('sha256sum -c -')
        expect(PITR_EXTRACT_SCRIPT).toContain('recovery.signal')
        expect(PITR_EXTRACT_SCRIPT).toContain(
            "restore_command = 'cp /wal-archive/%f %p'"
        )
        expect(PITR_EXTRACT_SCRIPT).toContain(
            "recovery_target_action = 'promote'"
        )
        expect(PITR_EXTRACT_SCRIPT).toContain('"recovery_target_time = \'$2\'"')
    })

    it('parses the archive listing and ignores non-segment files', () => {
        const listed = parsePitrArchiveListing(
            [
                '/wal-archive/000000010000000000000001|16777216|1700000000',
                '/wal-archive/000000010000000000000002|1024|1700000100',
                '/wal-archive/00000002.history|64|1700000200',
                '/wal-archive/base/11111111-1111-4111-8111-111111111111/base.tar.gz|2048|1700000300',
                '/wal-archive/000000010000000000000003.partial|10|1700000400',
            ].join('\n')
        )
        expect(listed.map((row) => row.segment)).toEqual([
            '000000010000000000000001',
            '000000010000000000000002',
        ])
        expect(listed[0]).toMatchObject({
            timeline: 1,
            startLsn: '0/1000000',
            endLsn: '0/2000000',
            sizeBytes: 16_777_216,
        })
    })

    it('parses pg_stat_archiver and words the failure safely', () => {
        const state = parsePitrArchiverState(
            '000000010000000000000003|2026-12-07T10:00:00.000Z|2|000000010000000000000004|2026-12-07T10:01:00.000Z'
        )
        expect(state).toEqual({
            lastArchivedWal: '000000010000000000000003',
            lastArchivedAt: new Date('2026-12-07T10:00:00.000Z'),
            failedCount: 2,
            lastFailedWal: '000000010000000000000004',
            lastFailedAt: new Date('2026-12-07T10:01:00.000Z'),
        })
        expect(state).not.toBeNull()
        if (state !== null) {
            expect(safePitrFailureSentence(state)).toBe(
                'archiving 000000010000000000000004 failed at 2026-12-07T10:01:00.000Z (2 failures)'
            )
        }
        expect(parsePitrArchiverState('')).toBeNull()
        expect(parsePitrArchiverState('||0||')).toEqual({
            lastArchivedWal: null,
            lastArchivedAt: null,
            failedCount: 0,
            lastFailedWal: null,
            lastFailedAt: null,
        })
    })

    it('redacts the password, URL credentials and PGPASSWORD before storage', () => {
        const sentence = safePitrError(
            'pg_basebackup failed for postgresql://app:s3cr3t@db/app PGPASSWORD=s3cr3t s3cr3t',
            's3cr3t'
        )
        expect(sentence).not.toContain('s3cr3t')
        expect(sentence).toContain('[redacted]')
        expect(safePitrError('', '')).toBe('the command exited without output')
        expect(parsePitrSha256('abc  /tmp/x')).toBeNull()
        expect(
            parsePitrSha256(
                'aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa  /tmp/x'
            )
        ).toBe(
            'aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa'
        )
    })
})

describe('PITR retention planner', () => {
    const old = base({
        id: '22222222-2222-4222-8222-222222222222',
        startedAt: new Date(NOW.getTime() - 10 * 24 * HOUR),
        stoppedAt: new Date(NOW.getTime() - 10 * 24 * HOUR + HOUR),
    })
    const recent = base({
        id: '33333333-3333-4333-8333-333333333333',
        startedAt: new Date(NOW.getTime() - 24 * HOUR),
        stoppedAt: new Date(NOW.getTime() - 23 * HOUR),
    })
    const newest = base({
        id: '44444444-4444-4444-8444-444444444444',
        startedAt: new Date(NOW.getTime() - HOUR),
        stoppedAt: new Date(NOW.getTime() - 30 * 60 * 1000),
    })

    it('never plans the newest base for deletion', () => {
        expect(planBaseBackupRetention([newest], 7, NOW)).toEqual([])
        expect(planBaseBackupRetention([old, recent, newest], 7, NOW)).toEqual([
            old.id,
        ])
    })

    it('returns a plan that refuses the only anchor', () => {
        const plan = planBaseBackupRetention([old], 7, NOW)
        expect(plan).toEqual([])
    })

    it('keeps WAL required by the oldest retained base and honours the WAL window', () => {
        const ancient = segment({
            segment: '000000010000000000000000',
            startLsn: '0/0',
            endLsn: '0/1000000',
            archivedAt: new Date(NOW.getTime() - 11 * 24 * HOUR),
        })
        const middle = segment({
            segment: '000000010000000000000001',
            archivedAt: new Date(NOW.getTime() - 5 * 24 * HOUR),
        })
        const young = segment({
            segment: '000000010000000000000002',
            startLsn: '0/2000000',
            endLsn: '0/3000000',
            archivedAt: new Date(NOW.getTime() - 2 * HOUR),
        })
        const plan = planPitrRetention({
            bases: [old, recent, newest],
            segments: [ancient, middle, young],
            baseRetentionDays: 7,
            walRetentionDays: 7,
            now: NOW,
        })
        expect(plan.deleteBaseBackupIds).toEqual([old.id])
        // `middle` is older than the oldest retained base but inside the WAL
        // window (5 days < 7), so it stays. `ancient` predates both.
        expect(plan.deleteWalSegments).toEqual([
            {
                timeline: 1,
                segment: '000000010000000000000000',
            },
        ])
        expect(plan.oldestRecoverableAt).toEqual(recent.startedAt)
    })

    it('never prunes WAL when no completed base remains', () => {
        const plan = planPitrRetention({
            bases: [],
            segments: [segment()],
            baseRetentionDays: 7,
            walRetentionDays: 7,
            now: NOW,
        })
        expect(plan.deleteWalSegments).toEqual([])
        expect(plan.oldestRecoverableAt).toBeNull()
    })
})

describe('restore planner', () => {
    const baseBackup = base()
    const segments = [
        segment({
            segment: '000000010000000000000001',
            startLsn: '0/1000000',
            endLsn: '0/2000000',
            archivedAt: new Date('2026-12-07T09:05:00.000Z'),
        }),
        segment({
            segment: '000000010000000000000002',
            startLsn: '0/2000000',
            endLsn: '0/3000000',
            archivedAt: new Date('2026-12-07T10:00:00.000Z'),
        }),
        segment({
            segment: '000000010000000000000003',
            startLsn: '0/3000000',
            endLsn: '0/4000000',
            archivedAt: new Date('2026-12-07T11:00:00.000Z'),
        }),
    ]

    it('resolves a timestamp to the newest finished base and a contiguous range', () => {
        const planned = planPitrRestore({
            databaseId: baseBackup.databaseId,
            targetTime: new Date('2026-12-07T10:30:00.000Z'),
            bases: [baseBackup],
            segments,
        })
        expect(planned.ok).toBe(true)
        if (!planned.ok) return
        expect(planned.plan).toMatchObject({
            baseBackupId: baseBackup.id,
            baseTimeline: 1,
            firstWalSegment: '000000010000000000000002',
            lastWalSegment: '000000010000000000000003',
            walSegmentCount: 2,
            newTimeline: 2,
            restoreCommand: PITR_RESTORE_COMMAND,
            recoveryTargetTime: '2026-12-07T10:30:00.000Z',
        })
        expect(planned.plan.walBytes).toBe(32 * 1024 * 1024)
        expect(planned.plan.archiveLagSeconds).toBe(1800)
    })

    it('refuses before the oldest base, after the newest WAL and without a base', () => {
        const before = planPitrRestore({
            databaseId: baseBackup.databaseId,
            targetTime: new Date('2026-12-07T07:00:00.000Z'),
            bases: [baseBackup],
            segments,
        })
        expect(before).toMatchObject({ ok: false, code: 'before_oldest' })

        const after = planPitrRestore({
            databaseId: baseBackup.databaseId,
            targetTime: new Date('2026-12-07T12:00:00.000Z'),
            bases: [baseBackup],
            segments,
        })
        expect(after).toMatchObject({ ok: false, code: 'after_last_wal' })

        const none = planPitrRestore({
            databaseId: baseBackup.databaseId,
            targetTime: new Date('2026-12-07T10:30:00.000Z'),
            bases: [],
            segments,
        })
        expect(none).toMatchObject({ ok: false, code: 'no_base' })

        const invalid = planPitrRestore({
            databaseId: baseBackup.databaseId,
            targetTime: new Date('not a date'),
            bases: [baseBackup],
            segments,
        })
        expect(invalid).toMatchObject({ ok: false, code: 'invalid_target' })
    })

    it('refuses a target after the base timeline when a newer timeline exists', () => {
        const planned = planPitrRestore({
            databaseId: baseBackup.databaseId,
            targetTime: new Date('2026-12-07T11:15:00.000Z'),
            bases: [baseBackup],
            segments: [
                ...segments,
                segment({
                    timeline: 2,
                    segment: '000000020000000000000003',
                    startLsn: '0/3000000',
                    endLsn: '0/4000000',
                    archivedAt: new Date('2026-12-07T11:30:00.000Z'),
                }),
            ],
        })
        expect(planned).toMatchObject({ ok: false, code: 'after_last_wal' })
        if (!planned.ok) {
            expect(planned.reason).toContain('timeline 1')
        }
    })

    it('refuses a target before the base finished and a WAL gap', () => {
        const during = planPitrRestore({
            databaseId: baseBackup.databaseId,
            targetTime: new Date('2026-12-07T08:30:00.000Z'),
            bases: [baseBackup],
            segments,
        })
        expect(during).toMatchObject({ ok: false, code: 'no_base' })

        const gap = planPitrRestore({
            databaseId: baseBackup.databaseId,
            targetTime: new Date('2026-12-07T10:30:00.000Z'),
            bases: [baseBackup],
            segments: [
                segments[0]!,
                segment({
                    segment: '000000010000000000000002',
                    status: 'missing',
                    archivedAt: null,
                }),
                segments[2]!,
            ],
        })
        expect(gap).toMatchObject({ ok: false, code: 'gap' })
        if (!gap.ok) expect(gap.reason).toContain('000000010000000000000002')
    })
})

describe('PITR status projection', () => {
    it('reports the window without any credential field', () => {
        const config = {
            databaseId: '99999999-9999-4999-8999-999999999999',
            enabled: true,
            status: 'active' as const,
            archiveVolume: 'deployer-pitr-wal-test',
            archiveDestination: 'local-volume',
            baseIntervalSeconds: 86_400,
            baseRetentionDays: 7,
            walRetentionDays: 7,
            lastArchiveAt: new Date('2026-12-07T10:00:00.000Z'),
            lastArchiveFailure: null,
            lastBaseBackupAt: new Date('2026-12-07T09:00:00.000Z'),
            lastRestoreAt: null,
            oldestRecoverableAt: null,
            createdAt: NOW,
            updatedAt: NOW,
        }
        const status = buildPitrStatus({
            databaseId: config.databaseId,
            engine: 'postgres',
            config,
            bases: [base()],
            segments: [segment()],
        })
        expect(status).toMatchObject({
            enabled: true,
            recoverableFrom: new Date('2026-12-07T08:00:00.000Z'),
            recoverableTo: new Date('2026-12-07T09:05:00.000Z'),
            archive: {
                volume: 'deployer-pitr-wal-test',
                path: '/wal-archive',
                command: PITR_ARCHIVE_COMMAND,
            },
        })
        expect(status.config?.nextBaseBackupAt).toEqual(
            new Date('2026-12-08T09:00:00.000Z')
        )
        const serialized = JSON.stringify(status)
        expect(serialized).not.toContain('password')
        expect(serialized).not.toContain('PGPASSWORD')
        expect(recoverableWindow([base()], [segment()])).toEqual({
            from: new Date('2026-12-07T08:00:00.000Z'),
            to: new Date('2026-12-07T09:05:00.000Z'),
        })
        expect(walSummary([segment()])).toMatchObject({
            archived: 1,
            missing: 0,
            pruned: 0,
            totalBytes: 16 * 1024 * 1024,
            lastSegment: '000000010000000000000001',
        })
    })
})
