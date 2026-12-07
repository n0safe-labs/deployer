import { describe, expect, it } from 'vitest'

import type { DockerCleanupRun } from '@deployer/runtime-contracts/modules/docker/cleanup'

import {
    DOCKER_CLEANUP_ACTION_MANUAL,
    DOCKER_CLEANUP_ACTION_SCHEDULED,
    fromCleanupActivityRow,
    toCleanupActivityFinish,
    toCleanupActivityRecord,
} from './docker-cleanup.history'

const run = (overrides: Partial<DockerCleanupRun> = {}): DockerCleanupRun => ({
    id: '11111111-1111-4111-8111-111111111111',
    trigger: 'scheduled',
    status: 'completed',
    dryRun: false,
    startedAt: '2026-12-07T10:00:00.000Z',
    finishedAt: '2026-12-07T10:00:10.000Z',
    diskBefore: {
        totalBytes: 1000,
        usedBytes: 900,
        freeBytes: 100,
        usedPercent: 90,
    },
    diskAfter: {
        totalBytes: 1000,
        usedBytes: 500,
        freeBytes: 500,
        usedPercent: 50,
    },
    reclaimedBytes: 400,
    counts: {
        images: { planned: 2, removed: 2 },
        containers: { planned: 1, removed: 1 },
        volumes: { planned: 0, removed: 0 },
        networks: { planned: 0, removed: 0 },
        builderCache: { planned: 1, removed: 1 },
    },
    error: null,
    reason: null,
    ...overrides,
})

describe('cleanup run history mapping', () => {
    it('stores the run as a daemon activity with a cleanup-specific action', () => {
        const record = toCleanupActivityRecord(run(), 'operator-1')
        expect(record).toMatchObject({
            id: '11111111-1111-4111-8111-111111111111',
            source: 'daemon',
            action: DOCKER_CLEANUP_ACTION_SCHEDULED,
            status: 'completed',
            severity: 'info',
            actorId: 'operator-1',
            category: 'runtime-event',
            eventFingerprint:
                'docker-cleanup:11111111-1111-4111-8111-111111111111',
        })
        expect(record.payload).toEqual(run())
    })

    it('uses the manual action and keeps dry-run visible without a secret', () => {
        const record = toCleanupActivityRecord(
            run({ trigger: 'manual', dryRun: true }),
            null
        )
        expect(record.action).toBe(DOCKER_CLEANUP_ACTION_MANUAL)
        expect(record.actorAttributes).toMatchObject({
            trigger: 'manual',
            dryRun: 'true',
        })
    })

    it('maps running, error and skipped statuses to the activity columns', () => {
        expect(
            toCleanupActivityFinish(
                run({ status: 'running', finishedAt: null })
            )
        ).toMatchObject({
            status: 'running',
            severity: 'info',
        })
        expect(
            toCleanupActivityFinish(
                run({ status: 'error', error: 'engine unavailable' })
            )
        ).toMatchObject({
            status: 'error',
            severity: 'error',
        })
        expect(
            toCleanupActivityFinish(
                run({ status: 'skipped', reason: 'below-threshold' })
            )
        ).toMatchObject({
            status: 'info',
            severity: 'warning',
        })
    })

    it('reads its own payload back and rejects a malformed row', () => {
        expect(fromCleanupActivityRow({ payload: run() })).toEqual(run())
        expect(
            fromCleanupActivityRow({ payload: { id: 'not-a-run' } })
        ).toBeNull()
    })
})
