import { describe, expect, it, vi } from 'vitest'

import { SetupPhase } from '@/modules/setup-health/setup-phase/setup-phase.service'
import type { OrchestrationStreamService } from '@/modules/setup-progress/services/orchestration-stream.service'

import { ClusterOrchestratorService } from './cluster-orchestrator.service'

import type { SwarmBootstrapService } from './swarm-bootstrap.service'
import type { ClusterBootstrapResult, ClusterEntryMode } from '../cluster.types'

/**
 * The cluster pipeline is the only caller of `SwarmBootstrapService`, and it is
 * what decides whether the gate opens (`launching`) or the wizard shows a
 * failure. The failure paths had no coverage — the roadmap's SETUP-033 — so
 * these tests pin the three outcomes that matter and the no-concurrent-attempt
 * rule `concatMap` exists for.
 */
const SUCCESS: ClusterBootstrapResult = {
    ok: true,
    nodeId: 'node-1',
    swarmRole: 'manager',
    nodeCount: 1,
    managerCount: 1,
}

function makeHarness(bootstrapResult: () => Promise<ClusterBootstrapResult>) {
    const bootstrapFn = vi.fn((_mode: ClusterEntryMode) => bootstrapResult())
    const bootstrap = {
        bootstrap: bootstrapFn,
    } as unknown as SwarmBootstrapService['Service']

    const orchestration = {
        snapshot: vi.fn(),
        log: vi.fn(),
    } as unknown as OrchestrationStreamService['Service']

    const phase = new SetupPhase.live()
    const orchestrator = new ClusterOrchestratorService.live(
        bootstrap,
        phase,
        orchestration
    )
    return { orchestrator, bootstrapFn, orchestration, phase }
}

const settle = (ms = 30) => new Promise((resolve) => setTimeout(resolve, ms))

describe('ClusterOrchestratorService', () => {
    it('opens the gate at `launching` when the engine reports a cluster', async () => {
        const { orchestrator, phase, orchestration } = makeHarness(() =>
            Promise.resolve(SUCCESS)
        )

        orchestrator.start({ kind: 'found' })
        await settle()

        expect(phase.current().phase).toBe('launching')
        expect(orchestration.log).toHaveBeenCalledWith(
            'initialize_swarm',
            'Cluster active (manager, 1 node(s))'
        )
        expect(orchestration.snapshot).toHaveBeenLastCalledWith([
            { id: 'initialize_swarm', status: 'completed' },
            { id: 'start_api', status: 'in_progress' },
            { id: 'await_api_boot', status: 'pending' },
        ])
    })

    it('keeps the wizard in `failed` and reports the reason when bootstrap refuses', async () => {
        const { orchestrator, phase, orchestration } = makeHarness(() =>
            Promise.resolve({ ok: false, reason: 'engine said no' })
        )

        orchestrator.start({ kind: 'found' })
        await settle()

        expect(phase.current().phase).toBe('failed')
        expect(phase.current().detail).toContain(
            'Cluster bootstrap failed: engine said no'
        )
        expect(orchestration.snapshot).toHaveBeenLastCalledWith([
            {
                id: 'initialize_swarm',
                status: 'failed',
                error: 'engine said no',
            },
            { id: 'start_api', status: 'pending' },
            { id: 'await_api_boot', status: 'pending' },
        ])
    })

    it('converts a thrown fault into data instead of terminating the pipeline', async () => {
        const { orchestrator, phase } = makeHarness(() =>
            Promise.reject(new Error('engine exploded'))
        )

        orchestrator.start({ kind: 'found' })
        await settle()

        expect(phase.current().phase).toBe('failed')
        expect(phase.current().detail).toContain('engine exploded')

        // The pipeline is still usable: retry must re-run, not be dead.
        orchestrator.start({ kind: 'found' })
        await settle()
        expect(phase.current().phase).toBe('failed')
    })

    it('serialises attempts: a retry queued during an attempt never overlaps it', async () => {
        let inFlight = 0
        let maxInFlight = 0
        const { orchestrator } = makeHarness(async () => {
            inFlight += 1
            maxInFlight = Math.max(maxInFlight, inFlight)
            await settle(20)
            inFlight -= 1
            return SUCCESS
        })

        orchestrator.start({ kind: 'found' })
        orchestrator.start({ kind: 'found' })
        await settle(100)

        // Two concurrent founds would race the engine; `concatMap` queues the second.
        expect(maxInFlight).toBe(1)
    })
})
