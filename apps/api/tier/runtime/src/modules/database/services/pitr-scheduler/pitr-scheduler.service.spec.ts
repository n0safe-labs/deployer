import { Effect } from 'effect'
import { describe, expect, it, vi } from 'vitest'

import { RuntimeConflict } from '../../../../core/runtime.errors'
import { provideTo } from '../../../runners/testing'
import { PitrStore } from '../../repositories/pitr.repository'

import { PitrScheduler } from './pitr-scheduler.service'
import { PitrService } from '../pitr/pitr.service'

import type { PitrConfigRecord } from '../../pitr/pitr.rules'

const NOW = new Date('2026-12-07T12:00:00.000Z')

function config(databaseId: string): PitrConfigRecord {
    return {
        databaseId,
        enabled: true,
        status: 'active',
        archiveVolume: `deployer-pitr-wal-${databaseId.slice(0, 8)}`,
        archiveDestination: 'local-volume',
        baseIntervalSeconds: 3600,
        baseRetentionDays: 7,
        walRetentionDays: 7,
        lastArchiveAt: null,
        lastArchiveFailure: null,
        lastBaseBackupAt: null,
        lastRestoreAt: null,
        oldestRecoverableAt: null,
        createdAt: new Date(NOW.getTime() - 2 * 60 * 60 * 1000),
        updatedAt: NOW,
    }
}

describe('PITR scheduler', () => {
    it('runs every due policy and keeps going when one fails', async () => {
        const due = [
            config('11111111-1111-4111-8111-111111111111'),
            config('22222222-2222-4222-8222-222222222222'),
        ]
        const store = {
            dueConfigs: vi.fn(() => Effect.succeed(due)),
        }
        const pitr = {
            startBaseBackup: vi.fn((databaseId: string) =>
                databaseId === due[1]?.databaseId
                    ? Effect.fail(
                          new RuntimeConflict({ reason: 'archive is full' })
                      )
                    : Effect.succeed({ id: databaseId })
            ),
        }
        const scheduler = provideTo(new PitrScheduler.live(), (effect) =>
            effect.pipe(
                Effect.provideService(PitrStore, store as never),
                Effect.provideService(PitrService, pitr as never)
            )
        )

        const started = await Effect.runPromise(scheduler.runOnce())

        expect(started).toBe(1)
        expect(pitr.startBaseBackup).toHaveBeenCalledTimes(2)
        expect(pitr.startBaseBackup).toHaveBeenNthCalledWith(
            1,
            due[0]?.databaseId
        )
        expect(pitr.startBaseBackup).toHaveBeenNthCalledWith(
            2,
            due[1]?.databaseId
        )
    })
})
