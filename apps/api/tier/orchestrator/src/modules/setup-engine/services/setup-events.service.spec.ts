import { Effect } from 'effect'
import { firstValueFrom, skip, take } from 'rxjs'
import { describe, expect, it } from 'vitest'

import type { SetupSnapshot } from '@deployer/setup-contracts'

import { SetupPhase } from '@/modules/setup-health/setup-phase/setup-phase.service'
import { OrchestrationStreamService } from '@/modules/setup-progress/services/orchestration-stream.service'
import { testEnvService } from '@/test-support/env'

import { SetupEventsService } from './setup-events.service'

import type { SetupSnapshotService } from './setup-snapshot.service'
import type { SetupRunRepositoryShape } from '../repositories/setup-run.repository'

const snapshot = {
    runId: 'run-1',
    revision: 1,
    status: 'draft',
} as unknown as SetupSnapshot

function makeService() {
    const phases = new SetupPhase.live()
    const env = testEnvService({ SETUP_MODE: 'dev' })
    const orchestration = new OrchestrationStreamService.live(env)
    const runs = {
        latest: () => Effect.succeed(null),
        upsertStep: () => Effect.die(new Error('not used')),
    } as unknown as SetupRunRepositoryShape
    const snapshots = {
        build: () => snapshot,
    } as unknown as SetupSnapshotService['Service']
    const service = new SetupEventsService.live(
        orchestration,
        phases,
        snapshots,
        runs
    )
    return { service, phases }
}

describe('SetupEventsService', () => {
    it('emits a snapshot FIRST, then sequenced state deltas', async () => {
        const { service, phases } = makeService()
        try {
            const first = await firstValueFrom(service.events(0))
            expect(first.type).toBe('snapshot')
            if (first.type !== 'snapshot') throw new Error('not a snapshot')
            expect(first.snapshot).toBe(snapshot)

            const next = firstValueFrom(
                service.events(0).pipe(skip(1), take(1))
            )
            phases.record('provisioning', 'the install job is running')
            const state = await next

            expect(state).toMatchObject({
                type: 'state',
                status: 'applying',
                phase: 'installing',
            })
            expect(state.sequence).toBeGreaterThan(0)
        } finally {
            service.stop()
        }
    })
})
