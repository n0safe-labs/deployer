import { describe, expect, it } from 'vitest'

import {
    bffNodeTelemetryContract,
    nodeTelemetryReadSchema,
} from './node-telemetry'

describe('BFF node telemetry contract', () => {
    it('mounts ingest, inventory and snapshots with stable paths', () => {
        expect(Object.keys(bffNodeTelemetryContract).sort()).toEqual([
            'ingest',
            'inventory',
            'snapshots',
        ])
        const meta = (contract: unknown) =>
            (
                contract as {
                    '~orpc': {
                        meta: { '~openapi': { method: string; path: string } }
                    }
                }
            )['~orpc'].meta['~openapi']
        expect(meta(bffNodeTelemetryContract.ingest)).toMatchObject({
            method: 'POST',
            path: '/node-telemetry/ingest',
        })
        expect(meta(bffNodeTelemetryContract.inventory)).toMatchObject({
            method: 'GET',
            path: '/node-telemetry/{nodeId}',
        })
        expect(meta(bffNodeTelemetryContract.snapshots)).toMatchObject({
            method: 'GET',
            path: '/node-telemetry/{nodeId}/snapshots',
        })
    })

    it('accepts an explicit unknown read and rejects missing freshness', () => {
        expect(
            nodeTelemetryReadSchema.safeParse({
                nodeId: 'node-1',
                availability: 'unknown',
                freshness: 'unknown',
                staleReason: 'No snapshot yet.',
                observedAt: null,
                receivedAt: null,
                staleAfter: null,
                expiresAt: null,
                sourceAgent: null,
                snapshot: null,
                redactedFields: [],
            }).success
        ).toBe(true)
        expect(
            nodeTelemetryReadSchema.safeParse({
                nodeId: 'node-1',
                availability: 'unknown',
                staleReason: null,
                observedAt: null,
                receivedAt: null,
                staleAfter: null,
                expiresAt: null,
                sourceAgent: null,
                snapshot: null,
                redactedFields: [],
            }).success
        ).toBe(false)
    })
})
