import { Effect } from 'effect'
import { describe, expect, it, vi } from 'vitest'

import { nodeTelemetryContract as fleetNodeTelemetryContract } from '@deployer/fleet-contracts/modules/node-telemetry/contracts'

import { NodeTelemetryClientsPort } from './node-telemetry.port'
import { NodeTelemetryServiceImpl } from './node-telemetry.service'

const READ = {
    nodeId: 'node-1',
    availability: 'unknown' as const,
    freshness: 'unknown' as const,
    staleReason: 'No snapshot yet.',
    observedAt: null,
    receivedAt: null,
    staleAfter: null,
    expiresAt: null,
    sourceAgent: null,
    snapshot: null,
    redactedFields: [],
}

const RECENT = {
    nodeId: 'node-1',
    availability: 'unknown' as const,
    items: [],
    generatedAt: '2026-12-16T12:00:00.000Z',
}

describe('BFF node telemetry service', () => {
    it('forwards inventory and snapshots through ServiceClientRegistry.effectFor(fleet, contract)', async () => {
        const inventory = vi.fn(() => Effect.succeed(READ))
        const snapshots = vi.fn(() => Effect.succeed(RECENT))
        const effectFor = vi.fn(() => ({ inventory, snapshots }))
        const service = new NodeTelemetryServiceImpl()

        const read = await Effect.runPromise(
            service.inventory('node-1').pipe(
                Effect.provideService(NodeTelemetryClientsPort, {
                    effectFor,
                } as never)
            )
        )
        expect(read).toEqual(READ)
        expect(effectFor).toHaveBeenCalledWith(
            'fleet',
            fleetNodeTelemetryContract
        )
        expect(inventory).toHaveBeenCalledWith({
            params: { nodeId: 'node-1' },
        })

        const recent = await Effect.runPromise(
            service.snapshots('node-1', 10).pipe(
                Effect.provideService(NodeTelemetryClientsPort, {
                    effectFor,
                } as never)
            )
        )
        expect(recent).toEqual(RECENT)
        expect(snapshots).toHaveBeenCalledWith({
            params: { nodeId: 'node-1' },
            query: { limit: 10 },
        })
    })
})
