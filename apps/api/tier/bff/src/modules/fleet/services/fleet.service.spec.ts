import { Effect } from 'effect'
import { describe, expect, it, vi } from 'vitest'

import { provideTo } from '@n0safe-labs/effect-core'

import { FleetClientsPort, ScanClientsPort } from '../fleet.ports'

import { FleetService } from './fleet.service'

function makeService(cluster: Record<string, unknown>) {
    const effectFor = vi.fn(() => cluster)
    const service = provideTo(new FleetService.live(), (effect) =>
        effect.pipe(
            Effect.provideService(FleetClientsPort, {
                effectFor,
            } as never),
            Effect.provideService(ScanClientsPort, {
                effectFor,
            } as never)
        )
    )
    return { service, effectFor, cluster }
}

describe('the fleet node-evacuation surface', () => {
    it('forwards the reconciler status from the fleet cluster contract', async () => {
        const status = {
            config: {
                enabled: true,
                dryRun: false,
                gracePeriodMs: 300_000,
                cooldownMs: 900_000,
                maxServicesPerSweep: 10,
                verificationTimeoutMs: 120_000,
                sweepIntervalMs: 300_000,
            },
            lastSweep: null,
        }
        const cluster = {
            getNodeEvacuationStatus: vi.fn(() => Effect.succeed(status)),
        }
        const { service, effectFor } = makeService(cluster)

        const result = await Effect.runPromise(service.nodeEvacuation())

        expect(effectFor).toHaveBeenCalledWith('fleet', expect.anything())
        expect(cluster.getNodeEvacuationStatus).toHaveBeenCalledWith({})
        expect(result).toBe(status)
    })

    it('forwards the manual sweep input and returns the fleet sweep unchanged', async () => {
        const sweep = {
            sweepId: 'sweep-1',
            trigger: 'manual',
            dryRun: true,
            startedAt: '2026-12-07T10:00:00.000Z',
            finishedAt: '2026-12-07T10:00:01.000Z',
            skippedReason: null,
            nodes: [],
            actions: [],
            summary: {
                evacuated: 0,
                planned: 0,
                pending: 0,
                failed: 0,
                notEvacuated: 0,
            },
        }
        const cluster = {
            triggerNodeEvacuation: vi.fn(() => Effect.succeed(sweep)),
        }
        const { service } = makeService(cluster)

        const input = {
            nodeId: 'node-1',
            dryRun: true,
            gracePeriodMs: 0,
            maxServicesPerSweep: 5,
        }
        const result = await Effect.runPromise(
            service.triggerNodeEvacuation(input)
        )

        expect(cluster.triggerNodeEvacuation).toHaveBeenCalledWith(input)
        expect(result).toBe(sweep)
    })
})
