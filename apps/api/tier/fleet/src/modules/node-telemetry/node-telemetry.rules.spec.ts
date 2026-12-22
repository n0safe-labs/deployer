import { describe, expect, it } from 'vitest'

import {
    freshnessForSnapshot,
    payloadHashOf,
    redactSensitiveKeys,
    resolveAgentActor,
} from './node-telemetry.rules'

describe('node telemetry redaction', () => {
    it('strips secret-bearing keys anywhere in the payload and records their paths', () => {
        const result = redactSensitiveKeys({
            nodeId: 'node-1',
            apiKey: 'secret',
            nested: {
                token: 'secret',
                safe: 'kept',
            },
            list: [{ password: 'secret', name: 'eth0' }],
        })
        expect(result.value).toEqual({
            nodeId: 'node-1',
            nested: { safe: 'kept' },
            list: [{ name: 'eth0' }],
        })
        expect(result.redactedFields).toEqual([
            'apiKey',
            'nested.token',
            'list[0].password',
        ])
        expect(JSON.stringify(result.value)).not.toContain('secret')
    })
})

describe('node telemetry actor binding', () => {
    it('accepts only node-agent system claims with a node subject and organization binding', () => {
        expect(
            resolveAgentActor({
                source: 'node-agent',
                subject: 'node-1',
                deliveryId: 'org-1',
                aud: 'fleet',
            })
        ).toEqual({
            ok: true,
            nodeId: 'node-1',
            organizationId: 'org-1',
            agentIdentity: 'system-actor:node-agent:node-1',
        })
        expect(
            resolveAgentActor({
                source: 'other',
                subject: 'node-1',
                deliveryId: 'org-1',
                aud: 'fleet',
            }).ok
        ).toBe(false)
        expect(
            resolveAgentActor({
                source: 'node-agent',
                subject: null,
                deliveryId: 'org-1',
                aud: 'fleet',
            }).ok
        ).toBe(false)
        expect(
            resolveAgentActor({
                source: 'node-agent',
                subject: 'node-1',
                deliveryId: 'bad org',
                aud: 'fleet',
            }).ok
        ).toBe(false)
        expect(
            resolveAgentActor({
                source: 'node-agent',
                subject: 'node-1',
                deliveryId: 'org-1',
                aud: 'runtime',
            }).ok
        ).toBe(false)
    })
})

describe('node telemetry freshness', () => {
    const receivedAt = new Date('2026-12-16T12:00:00.000Z')
    const snapshot = {
        collectedAt: new Date('2026-12-16T11:59:00.000Z'),
        receivedAt,
        staleAfter: new Date('2026-12-16T12:14:00.000Z'),
        expiresAt: new Date('2027-01-15T12:00:00.000Z'),
    }

    it('is fresh inside the ttl window', () => {
        expect(
            freshnessForSnapshot(
                snapshot,
                new Date('2026-12-16T12:05:00.000Z').getTime()
            )
        ).toEqual({
            availability: 'inventory',
            freshness: 'fresh',
            staleReason: null,
        })
    })

    it('is stale when receivedAt or collectedAt age past the ttl', () => {
        const stale = freshnessForSnapshot(
            snapshot,
            new Date('2026-12-16T12:20:00.000Z').getTime()
        )
        expect(stale.availability).toBe('inventory')
        expect(stale.freshness).toBe('stale')
        expect(stale.staleReason).toContain('freshness window')
    })

    it('is stale when collectedAt alone is old', () => {
        const stale = freshnessForSnapshot(
            {
                ...snapshot,
                collectedAt: new Date('2026-12-16T11:00:00.000Z'),
                staleAfter: new Date('2026-12-16T11:15:00.000Z'),
            },
            new Date('2026-12-16T12:02:00.000Z').getTime()
        )
        expect(stale.freshness).toBe('stale')
        expect(stale.staleReason).toContain('collected')
    })

    it('is unknown once the snapshot has expired', () => {
        const expired = freshnessForSnapshot(
            snapshot,
            new Date('2027-02-01T00:00:00.000Z').getTime()
        )
        expect(expired.availability).toBe('unknown')
        expect(expired.freshness).toBe('unknown')
        expect(expired.staleReason).toContain('expired')
    })
})

describe('node telemetry payload hash', () => {
    it('is stable across key order', () => {
        expect(payloadHashOf({ a: 1, b: { c: 2, d: 3 } })).toBe(
            payloadHashOf({ b: { d: 3, c: 2 }, a: 1 })
        )
        expect(payloadHashOf({ a: 1 })).toMatch(/^[0-9a-f]{64}$/)
    })
})
