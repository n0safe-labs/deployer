import { Effect } from 'effect'
import { describe, expect, it, vi } from 'vitest'

import { RuntimeConflict } from '../../../../core/runtime.errors'
import { provideTo } from '../../../runners/testing'
import { HaStore } from '../../repositories/ha.repository'
import { HaService } from '../ha/ha.service'

import { HaReconciler } from './ha-reconciler.service'

import type { HaReplicaSetRecord } from '../../repositories/ha.repository'

function set(databaseId: string): HaReplicaSetRecord {
    return {
        id: `set-${databaseId}`,
        databaseId,
        status: 'active',
        topology: 'replica-set',
        endpoint: `db-${databaseId}`,
        standbyCount: 1,
        autoFailover: false,
        leaseOwnerMemberId: null,
        leaseEpoch: 0,
        leaseExpiresAt: null,
        primaryMemberId: null,
        lastFailoverAt: null,
        lastError: null,
        createdAt: new Date('2026-12-07T00:00:00.000Z'),
        updatedAt: new Date('2026-12-07T00:00:00.000Z'),
    }
}

describe('HA reconciler sweep', () => {
    it('reconciles every enabled set and continues after one fails', async () => {
        const due = [set('database-a'), set('database-b')]
        const store = {
            listReconcilable: vi.fn(() => Effect.succeed(due)),
        }
        const ha = {
            reconcile: vi.fn((databaseId: string) =>
                databaseId === 'database-b'
                    ? Effect.fail(
                          new RuntimeConflict({ reason: 'docker is down' })
                      )
                    : Effect.succeed({ databaseId })
            ),
        }
        const reconciler = provideTo(new HaReconciler.live(), (effect) =>
            effect.pipe(
                Effect.provideService(HaStore, store as never),
                Effect.provideService(HaService, ha as never)
            )
        )

        const reconciled = await Effect.runPromise(reconciler.runOnce())

        expect(reconciled).toBe(1)
        expect(ha.reconcile).toHaveBeenCalledTimes(2)
        expect(ha.reconcile).toHaveBeenNthCalledWith(1, 'database-a')
        expect(ha.reconcile).toHaveBeenNthCalledWith(2, 'database-b')
    })
})
