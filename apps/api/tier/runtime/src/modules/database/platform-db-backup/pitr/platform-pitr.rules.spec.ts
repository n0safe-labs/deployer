import { describe, expect, it } from 'vitest'

import type {
    PlatformPitrBaseBackup,
    PlatformPitrWalSegment,
} from '@deployer/runtime-contracts/modules/platform-db-pitr'

import {
    PLATFORM_PITR_ARCHIVE_MANUAL_PATH,
    PLATFORM_PITR_DEFAULT_ARCHIVE_VOLUME,
    assertPlatformPitrArchiveDestination,
    assertPlatformPitrArchiveVolume,
    assertPlatformPitrBaseBackupStorageKey,
    buildPlatformPitrStatus,
    parsePlatformPitrArchiveFileListing,
    planPlatformPitrRestore,
    planPlatformPitrRetention,
    platformPitrArchiveBaseCandidates,
    platformPitrArchiveWalSegments,
    platformPitrBaseBackupStorageKey,
    platformPitrPlanAsRecord,
    platformPitrPlanFromRecord,
    platformPitrScratchVolumeName,
    platformPitrVerificationAsRecord,
    platformPitrVerificationFromRecord,
} from './platform-pitr.rules'

const NOW = new Date('2026-12-07T12:00:00.000Z')
const BASE_ID = '11111111-1111-4111-8111-111111111111'
const OLDER_BASE_ID = '22222222-2222-4222-8222-222222222222'
const ARCHIVE_VOLUME = PLATFORM_PITR_DEFAULT_ARCHIVE_VOLUME

function base(
    overrides: Partial<PlatformPitrBaseBackup> = {}
): PlatformPitrBaseBackup {
    return {
        id: BASE_ID,
        status: 'completed',
        timeline: 1,
        systemIdentifier: '7000000000000000001',
        postgresVersion: '16.4',
        startLsn: '0/1000000',
        stopLsn: '0/2000000',
        startedAt: new Date('2026-12-07T08:00:00.000Z'),
        stoppedAt: new Date('2026-12-07T09:00:00.000Z'),
        storageKey: `base/${BASE_ID}`,
        archiveVolume: ARCHIVE_VOLUME,
        checksum:
            'aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa',
        sizeBytes: 2048,
        firstWalSegment: '000000010000000000000001',
        lastWalSegment: '000000010000000000000002',
        error: null,
        prunedAt: null,
        createdAt: new Date('2026-12-07T08:00:00.000Z'),
        ...overrides,
    }
}

function wal(
    overrides: Partial<PlatformPitrWalSegment> = {}
): PlatformPitrWalSegment {
    return {
        id: '33333333-3333-4333-8333-333333333333',
        timeline: 1,
        segment: '000000010000000000000002',
        startLsn: '0/2000000',
        endLsn: '0/3000000',
        status: 'archived',
        sizeBytes: 16 * 1024 * 1024,
        archivedAt: new Date('2026-12-07T10:00:00.000Z'),
        prunedAt: null,
        createdAt: new Date('2026-12-07T10:00:00.000Z'),
        ...overrides,
    }
}

describe('platform PITR rules', () => {
    it('validates archive volume, destination labels and storage keys', () => {
        expect(() => {
            assertPlatformPitrArchiveVolume(ARCHIVE_VOLUME)
        }).not.toThrow()
        expect(() => {
            assertPlatformPitrArchiveVolume('../wal')
        }).toThrow(/valid Docker volume/)
        expect(() => {
            assertPlatformPitrArchiveDestination('local-volume')
        }).not.toThrow()
        expect(() => {
            assertPlatformPitrArchiveDestination('s3://key:secret@bucket/wal')
        }).toThrow(/must not contain credentials/)
        expect(platformPitrBaseBackupStorageKey(BASE_ID)).toBe(
            `base/${BASE_ID}`
        )
        expect(() => {
            assertPlatformPitrBaseBackupStorageKey(`base/${BASE_ID}`)
        }).not.toThrow()
        expect(() => {
            assertPlatformPitrBaseBackupStorageKey('base/../../etc')
        }).toThrow(/valid platform PITR base-backup storage key/)
        expect(platformPitrScratchVolumeName('abcdef0123456789')).toBe(
            'deployer-platform-pitr-restore-abcdef0123456789'
        )
    })

    it('parses archive files, WAL segments and base backup candidates', () => {
        const files = parsePlatformPitrArchiveFileListing(
            [
                './base/11111111-1111-4111-8111-111111111111/base.tar.gz|2048|1765100000',
                './base/11111111-1111-4111-8111-111111111111/backup_manifest|512|1765100001',
                './000000010000000000000002|16777216|1765101000',
                './000000010000000000000003|16777216|1765101600',
                'garbage line',
                './../../etc/passwd|10|1',
            ].join('\n')
        )
        expect(files).toHaveLength(4)
        const segments = platformPitrArchiveWalSegments(files)
        expect(segments.map((segment) => segment.segment)).toEqual([
            '000000010000000000000002',
            '000000010000000000000003',
        ])
        expect(segments[0]?.startLsn).toBe('0/2000000')
        const candidates = platformPitrArchiveBaseCandidates(files)
        expect(candidates).toEqual([
            {
                storageKey: `base/${BASE_ID}`,
                id: BASE_ID,
                hasManifest: true,
                hasArchive: true,
                stoppedAt: new Date(1765100001 * 1000),
            },
        ])
    })

    it('plans retention: newest base and required WAL are always kept', () => {
        const older = base({
            id: OLDER_BASE_ID,
            storageKey: `base/${OLDER_BASE_ID}`,
            startedAt: new Date('2026-11-01T08:00:00.000Z'),
            stoppedAt: new Date('2026-11-01T09:00:00.000Z'),
        })
        const current = base({
            startedAt: new Date('2026-12-06T08:00:00.000Z'),
            stoppedAt: new Date('2026-12-06T09:00:00.000Z'),
        })
        const oldWal = wal({
            segment: '000000010000000000000001',
            archivedAt: new Date('2026-11-20T00:00:00.000Z'),
        })
        const requiredWal = wal({
            segment: '000000010000000000000002',
            archivedAt: new Date('2026-12-06T09:05:00.000Z'),
        })
        const recentWal = wal({
            segment: '000000010000000000000003',
            archivedAt: new Date('2026-12-07T11:00:00.000Z'),
        })
        const plan = planPlatformPitrRetention({
            bases: [older, current],
            segments: [oldWal, requiredWal, recentWal],
            baseRetentionDays: 7,
            walRetentionDays: 7,
            now: NOW,
        })
        expect(plan.pruneBaseBackupIds).toEqual([OLDER_BASE_ID])
        expect(plan.keepBaseBackupIds).toEqual([BASE_ID])
        expect(plan.pruneWalSegments).toEqual([
            { timeline: 1, segment: '000000010000000000000001' },
        ])
        expect(plan.keepWalSegments).toEqual([
            { timeline: 1, segment: '000000010000000000000002' },
            { timeline: 1, segment: '000000010000000000000003' },
        ])
        expect(plan.oldestRecoverableAt).toEqual(current.startedAt)

        const single = planPlatformPitrRetention({
            bases: [older],
            segments: [oldWal],
            baseRetentionDays: 1,
            walRetentionDays: 1,
            now: NOW,
        })
        expect(single.pruneBaseBackupIds).toEqual([])
        expect(single.keepBaseBackupIds).toEqual([OLDER_BASE_ID])
        expect(single.pruneWalSegments).toEqual([])
    })

    it('builds the persisted status projection without inventing a window', () => {
        const empty = buildPlatformPitrStatus({
            config: null,
            bases: [],
            segments: [],
        })
        expect(empty.configured).toBe(false)
        expect(empty.recoverableFrom).toBeNull()
        expect(empty.recoverableTo).toBeNull()
        expect(empty.wal.archived).toBe(0)

        const status = buildPlatformPitrStatus({
            config: null,
            bases: [base()],
            segments: [wal()],
        })
        expect(status.recoverableFrom).toEqual(base().startedAt)
        expect(status.recoverableTo).toEqual(wal().archivedAt)
    })

    it('plans a dry-run restore from a base backup plus contiguous WAL', () => {
        const planned = planPlatformPitrRestore({
            targetTime: new Date('2026-12-07T10:15:00.000Z'),
            bases: [base()],
            segments: [
                wal(),
                wal({
                    id: '44444444-4444-4444-8444-444444444444',
                    segment: '000000010000000000000003',
                    startLsn: '0/3000000',
                    endLsn: '0/4000000',
                    archivedAt: new Date('2026-12-07T10:20:00.000Z'),
                }),
            ],
        })
        expect(planned.ok).toBe(true)
        if (!planned.ok) return
        expect(planned.plan).toMatchObject({
            baseBackupId: BASE_ID,
            baseTimeline: 1,
            firstWalSegment: '000000010000000000000002',
            lastWalSegment: '000000010000000000000003',
            walSegments: [
                '000000010000000000000002',
                '000000010000000000000003',
            ],
            walSegmentCount: 2,
            newTimeline: 2,
            recoveryTargetTime: '2026-12-07T10:15:00.000Z',
            archiveLagSeconds: 300,
        })
        expect(planned.plan.walBytes).toBe(32 * 1024 * 1024)
    })

    it('refuses missing base, out-of-window targets, missing WAL and WAL gaps', () => {
        const noBase = planPlatformPitrRestore({
            targetTime: new Date('2026-12-07T10:15:00.000Z'),
            bases: [],
            segments: [wal()],
        })
        expect(noBase).toMatchObject({
            ok: false,
            code: 'base_backup_unavailable',
            dependency: 'platform_base_backup',
        })

        const before = planPlatformPitrRestore({
            targetTime: new Date('2026-12-07T07:00:00.000Z'),
            bases: [base()],
            segments: [wal()],
        })
        expect(before).toMatchObject({
            ok: false,
            code: 'target_out_of_window',
        })

        const after = planPlatformPitrRestore({
            targetTime: new Date('2026-12-07T11:00:00.000Z'),
            bases: [base()],
            segments: [wal()],
        })
        expect(after).toMatchObject({
            ok: false,
            code: 'target_out_of_window',
        })

        const noWal = planPlatformPitrRestore({
            targetTime: new Date('2026-12-07T10:15:00.000Z'),
            bases: [base()],
            segments: [],
        })
        expect(noWal).toMatchObject({
            ok: false,
            code: 'wal_archive_unavailable',
            dependency: 'wal_archive',
        })

        const gap = planPlatformPitrRestore({
            targetTime: new Date('2026-12-07T10:30:00.000Z'),
            bases: [base()],
            segments: [
                wal(),
                wal({
                    id: '44444444-4444-4444-8444-444444444444',
                    segment: '000000010000000000000004',
                    startLsn: '0/4000000',
                    endLsn: '0/5000000',
                    archivedAt: new Date('2026-12-07T10:30:00.000Z'),
                }),
            ],
        })
        expect(gap).toMatchObject({
            ok: false,
            code: 'wal_archive_unavailable',
            dependency: 'wal_archive',
        })
        if (!gap.ok) {
            expect(gap.reason).toContain('000000010000000000000003')
        }

        const invalid = planPlatformPitrRestore({
            targetTime: new Date('not-a-date'),
            bases: [base()],
            segments: [wal()],
        })
        expect(invalid).toMatchObject({ ok: false, code: 'target_invalid' })

        expect(PLATFORM_PITR_ARCHIVE_MANUAL_PATH).toContain('/wal-archive')
    })

    it('round-trips persisted plan and verification records', () => {
        const planned = planPlatformPitrRestore({
            targetTime: new Date('2026-12-07T09:30:00.000Z'),
            bases: [base()],
            segments: [wal()],
        })
        expect(planned.ok).toBe(true)
        if (!planned.ok) return
        const record = platformPitrPlanAsRecord(planned.plan)
        expect(record.targetTime).toBe('2026-12-07T09:30:00.000Z')
        const restored = platformPitrPlanFromRecord(
            record,
            new Date('2026-12-07T00:00:00.000Z')
        )
        expect(restored).toEqual(planned.plan)
        expect(platformPitrPlanFromRecord({}, NOW)).toBeNull()

        const verification = {
            systemIdentifier: '7000000000000000001',
            timeline: 2,
            inRecovery: false,
            canary: true,
            scratchVolume: 'deployer-platform-pitr-restore-abcdef0123456789',
            verifiedAt: NOW,
        }
        expect(
            platformPitrVerificationFromRecord(
                platformPitrVerificationAsRecord(verification)
            )
        ).toEqual(verification)
        expect(platformPitrVerificationFromRecord(null)).toBeNull()
    })
})
