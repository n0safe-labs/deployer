import { describe, expect, it } from 'vitest'

import type { PlatformAuditMetadata } from '@deployer/nest-schema/global/platform/platform-audit'

import {
    hashPlatformAuditCheckpoint,
    hashPlatformAuditEvent,
} from './platform-audit.hash'
import {
    verifyPlatformAuditChain,
    type PlatformAuditChainRow,
} from './platform-audit.verify'

const OCCURRED_AT = new Date('2026-12-01T10:00:00.000Z')

function row(
    id: number,
    prevHash: string | null,
    summary = `event ${String(id)}`,
    metadata: PlatformAuditMetadata = {}
): PlatformAuditChainRow {
    const fields = {
        occurredAt: OCCURRED_AT,
        actorUserId: 'user-1',
        actorLabel: 'Ada Lovelace',
        action: 'service.update',
        resourceType: 'service',
        resourceId: 'svc-1',
        projectId: 'project-1',
        serviceId: 'svc-1',
        summary,
        metadata,
        ip: null,
        userAgent: null,
        prevHash,
    }
    return { id, ...fields, hash: hashPlatformAuditEvent(fields) }
}

describe('platform audit verification at the retention edge', () => {
    it('accepts a retained first row that is held when the checkpoint ends exactly before it', () => {
        // This is the shape a hold-blocked prune leaves: the prefix 1..9 was
        // deleted, the row at id 10 (and everything after it) is retained, and
        // the newest checkpoint commits to id 9. The verifier does not (and must
        // not) know that id 10 is held; contiguous ids are the evidence.
        const pruned = row(9, null)
        const held = row(10, pruned.hash, 'held event')
        const later = row(11, held.hash, 'later event')

        const checkpoint = {
            id: 1,
            createdAt: new Date('2026-12-02T10:00:00.000Z'),
            cutoff: new Date('2026-11-01T00:00:00.000Z'),
            lastPrunedId: 9,
            lastPrunedHash: pruned.hash,
            prunedCount: 9,
            previousCheckpointHash: null,
            checkpointHash: hashPlatformAuditCheckpoint({
                cutoff: new Date('2026-11-01T00:00:00.000Z'),
                lastPrunedId: 9,
                lastPrunedHash: pruned.hash,
                prunedCount: 9,
                previousCheckpointHash: null,
            }),
        }

        const verification = verifyPlatformAuditChain(
            [held, later],
            null,
            [checkpoint]
        )

        expect(verification).toEqual({
            checked: 2,
            ok: true,
            broken: null,
        })
    })

    it('still reports a real gap when the checkpoint is not contiguous', () => {
        const pruned = row(9, null)
        const firstRetained = row(12, pruned.hash)

        const checkpoint = {
            id: 1,
            createdAt: new Date('2026-12-02T10:00:00.000Z'),
            cutoff: new Date('2026-11-01T00:00:00.000Z'),
            lastPrunedId: 9,
            lastPrunedHash: pruned.hash,
            prunedCount: 9,
            previousCheckpointHash: null,
            checkpointHash: hashPlatformAuditCheckpoint({
                cutoff: new Date('2026-11-01T00:00:00.000Z'),
                lastPrunedId: 9,
                lastPrunedHash: pruned.hash,
                prunedCount: 9,
                previousCheckpointHash: null,
            }),
        }

        const verification = verifyPlatformAuditChain(
            [firstRetained],
            null,
            [checkpoint]
        )

        expect(verification.ok).toBe(false)
        expect(verification.broken?.reason).toBe('checkpoint-gap')
    })
})
