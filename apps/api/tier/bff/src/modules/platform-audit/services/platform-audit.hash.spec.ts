import { describe, expect, it } from 'vitest'

import {
    canonicalPlatformAuditCheckpoint,
    hashPlatformAuditCheckpoint,
} from './platform-audit.hash'

const facts = {
    cutoff: new Date('2026-11-07T12:00:00.000Z'),
    lastPrunedId: 42,
    lastPrunedHash: 'a'.repeat(64),
    prunedCount: 3,
    previousCheckpointHash: null,
} as const

describe('the platform audit checkpoint hash', () => {
    it('covers the documented fields in a fixed, versioned order', () => {
        expect(canonicalPlatformAuditCheckpoint(facts)).toBe(
            JSON.stringify([
                'platform-audit-checkpoint/v1',
                '2026-11-07T12:00:00.000Z',
                42,
                'a'.repeat(64),
                3,
                null,
            ])
        )
    })

    it('is deterministic and SHA-256 hex', () => {
        const first = hashPlatformAuditCheckpoint(facts)
        expect(first).toBe(hashPlatformAuditCheckpoint({ ...facts }))
        expect(first).toMatch(/^[0-9a-f]{64}$/)
    })

    it('changes when any committed field changes', () => {
        const baseline = hashPlatformAuditCheckpoint(facts)
        const variants = [
            { ...facts, cutoff: new Date('2026-11-08T12:00:00.000Z') },
            { ...facts, lastPrunedId: 43 },
            { ...facts, lastPrunedHash: 'b'.repeat(64) },
            { ...facts, prunedCount: 4 },
            { ...facts, previousCheckpointHash: 'c'.repeat(64) },
        ]
        for (const variant of variants) {
            expect(hashPlatformAuditCheckpoint(variant)).not.toBe(baseline)
        }
    })

    it('chains each checkpoint to the previous one', () => {
        const second = {
            ...facts,
            lastPrunedId: 84,
            lastPrunedHash: 'd'.repeat(64),
            previousCheckpointHash: hashPlatformAuditCheckpoint(facts),
        }
        expect(second.previousCheckpointHash).toHaveLength(64)
        expect(hashPlatformAuditCheckpoint(second)).not.toBe(
            hashPlatformAuditCheckpoint(facts)
        )
    })
})
