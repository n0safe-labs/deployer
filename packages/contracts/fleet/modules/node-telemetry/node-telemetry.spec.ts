import { describe, expect, it } from 'vitest'

import {
    NODE_TELEMETRY_MAX_PAYLOAD_BYTES,
    nodeTelemetryContract,
    nodeTelemetryIdempotencyKeyFor,
    nodeTelemetryIdempotencyKeyMatches,
    nodeTelemetryIngestInputSchema,
    nodeTelemetryPayloadSchema,
} from './index'

const payload = {
    schemaVersion: 1,
    source: 'node-agent',
    nodeId: 'node-1',
    agentVersion: 'agent:v1',
    collectedAt: '2026-12-16T12:00:00.000Z',
    cpu: {
        model: 'Example CPU',
        logicalCount: 8,
        physicalCount: 4,
        unavailableReason: null,
    },
    memory: {
        totalBytes: 16_000_000_000,
        availableBytes: 8_000_000_000,
        unavailableReason: null,
    },
    disks: {
        devices: [
            {
                device: '/dev/sda1',
                mountPoint: '/',
                filesystem: 'ext4',
                totalBytes: 100_000_000_000,
                availableBytes: 40_000_000_000,
                usedBytes: 60_000_000_000,
            },
        ],
        totalBytes: 100_000_000_000,
        availableBytes: 40_000_000_000,
        unavailableReason: null,
    },
    os: {
        name: 'linux',
        version: '6.8.0',
        kernel: '6.8.0',
        arch: 'x64',
        unavailableReason: null,
    },
    gpus: {
        available: false,
        reason: 'No GPU probe source exists on this host',
        devices: [],
    },
    network: {
        interfaces: [
            {
                name: 'eth0',
                addresses: ['10.0.0.2'],
                mac: '00:11:22:33:44:55',
                internal: false,
                up: true,
            },
        ],
        unavailableReason: null,
    },
    redactedFields: [],
}

describe('fleet node telemetry contract', () => {
    it('mounts ingest, inventory and snapshots under /node-telemetry', () => {
        expect(Object.keys(nodeTelemetryContract).sort()).toEqual([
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
        expect(meta(nodeTelemetryContract.ingest)).toMatchObject({
            method: 'POST',
            path: '/ingest',
        })
        expect(meta(nodeTelemetryContract.inventory)).toMatchObject({
            method: 'GET',
            path: '/{nodeId}',
        })
        expect(meta(nodeTelemetryContract.snapshots)).toMatchObject({
            method: 'GET',
            path: '/{nodeId}/snapshots',
        })
        expect(meta(nodeTelemetryContract.ingest)).toMatchObject({
            tags: ['Node telemetry'],
        })
    })

    it('accepts a bounded payload and refuses unknown fields, oversized arrays and mismatched keys', () => {
        expect(nodeTelemetryPayloadSchema.safeParse(payload).success).toBe(true)
        expect(
            nodeTelemetryPayloadSchema.safeParse({ ...payload, apiKey: 'x' })
                .success
        ).toBe(false)
        const { cpu: _cpu, ...withoutCpu } = payload
        expect(nodeTelemetryPayloadSchema.safeParse(withoutCpu).success).toBe(
            false
        )
        expect(
            nodeTelemetryPayloadSchema.safeParse({
                ...payload,
                network: {
                    ...payload.network,
                    interfaces: Array.from({ length: 33 }, (_, index) => ({
                        name: `eth${String(index)}`,
                        addresses: [],
                        mac: null,
                        internal: false,
                        up: null,
                    })),
                },
            }).success
        ).toBe(false)
        expect(
            nodeTelemetryPayloadSchema.safeParse({
                ...payload,
                agentVersion: 'x'.repeat(101),
            }).success
        ).toBe(false)
        expect(
            nodeTelemetryPayloadSchema.safeParse({
                ...payload,
                gpus: {
                    available: false,
                    reason: 'absent',
                    devices: [{ index: 0, name: 'fake', memoryTotalBytes: 1 }],
                },
            }).success
        ).toBe(false)
    })

    it('binds the idempotency key to the payload hash', () => {
        const hash = 'a'.repeat(64)
        const key = nodeTelemetryIdempotencyKeyFor(hash)
        expect(key).toBe(`node-telemetry:${hash}`)
        expect(nodeTelemetryIdempotencyKeyMatches(key, hash)).toBe(true)
        expect(nodeTelemetryIdempotencyKeyMatches(key, 'b'.repeat(64))).toBe(
            false
        )
        expect(
            nodeTelemetryIngestInputSchema.safeParse({
                idempotencyKey: key,
                payload,
            }).success
        ).toBe(true)
        expect(
            nodeTelemetryIngestInputSchema.safeParse({
                idempotencyKey: 'node-telemetry:short',
                payload,
            }).success
        ).toBe(false)
    })

    it('keeps the persisted payload bound at 256 KiB', () => {
        expect(NODE_TELEMETRY_MAX_PAYLOAD_BYTES).toBe(262_144)
    })
})
