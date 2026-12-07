import { describe, expect, it } from 'vitest'

import {
    AUDIT_GENESIS_HASH,
    type MeshRosterEvent,
} from '@deployer/node-agent-contracts'

import {
    auditCheckpointOf,
    auditEventsToJsonl,
    auditEventHash,
    auditPayloadHash,
    checkpointDigest,
    generateAuditKeyPair,
    signAuditEntry,
    verifyAuditTrail,
    type AuditEntryBody,
} from './audit-event'

const keys = generateAuditKeyPair()

/** A signed chain of `count` entries for one actor, each linked to the one before it. */
const chainOf = (
    actor: string,
    count: number,
    privateKey = keys.privateKey,
    publicKey = keys.publicKey,
    startAt = 0
): MeshRosterEvent[] => {
    const entries: MeshRosterEvent[] = []
    for (let index = 1; index <= count; index += 1) {
        const previous = entries[entries.length - 1]
        const body: AuditEntryBody = {
            actor,
            seq: startAt + index,
            prev: previous?.hash ?? AUDIT_GENESIS_HASH,
            kind: 'setting.write',
            subject: 'node.doors',
            payloadHash: auditPayloadHash(`{"v":${String(index)}}`),
            issuedAt: 1_000 + index,
            publicKey,
        }
        entries.push(signAuditEntry(privateKey, body))
    }
    return entries
}

describe('audit chain verification', () => {
    it('accepts a signed chain and reports each actor head', () => {
        const actorB = generateAuditKeyPair()
        const events = [
            ...chainOf('A', 3),
            ...chainOf('B', 2, actorB.privateKey, actorB.publicKey),
        ]

        const report = verifyAuditTrail(events)

        expect(report.ok).toBe(true)
        expect(report.entries).toBe(5)
        expect(report.actors).toEqual([
            { actor: 'A', length: 3, head: events[2]?.hash },
            { actor: 'B', length: 2, head: events[4]?.hash },
        ])
        expect(report.violations).toEqual([])
    })

    it('reports a tampered entry: editing a field breaks that entry and every link after it', () => {
        const events = chainOf('A', 3)
        const second = events[1]
        if (second === undefined) throw new Error('chain is short')
        // The attacker changes what the entry says but cannot re-sign it as A.
        const tampered: MeshRosterEvent = { ...second, subject: 'edge.tunnel' }

        const report = verifyAuditTrail([events[0]!, tampered, events[2]!])

        expect(report.ok).toBe(false)
        expect(report.violations).toContainEqual(
            expect.objectContaining({
                actor: 'A',
                seq: 2,
                code: 'hash-mismatch',
            })
        )
        expect(report.violations).toContainEqual(
            expect.objectContaining({
                actor: 'A',
                seq: 3,
                code: 'broken-link',
            })
        )
    })

    it('accepts a re-hashed entry only when its signature holds', () => {
        const events = chainOf('A', 2)
        const stranger = generateAuditKeyPair()
        const forged = signAuditEntry(stranger.privateKey, {
            ...events[1]!,
            subject: 'edge.tunnel',
            // The stranger's own key, so the signature holds and the change of key is what the verifier reports.
            publicKey: stranger.publicKey,
        })

        const report = verifyAuditTrail([
            events[0]!,
            { ...forged, prev: events[0]?.hash ?? AUDIT_GENESIS_HASH },
        ])

        expect(report.ok).toBe(false)
        expect(report.violations).toContainEqual(
            expect.objectContaining({ seq: 2, code: 'key-changed' })
        )
    })

    it('reports a missing entry as a gap', () => {
        const events = chainOf('A', 3)

        const report = verifyAuditTrail([events[0]!, events[2]!])

        expect(report.ok).toBe(false)
        expect(report.violations).toContainEqual(
            expect.objectContaining({ seq: 3, code: 'gap' })
        )
        expect(report.violations).toContainEqual(
            expect.objectContaining({ seq: 3, code: 'broken-link' })
        )
    })

    it('reports a chain that starts past the genesis without a checkpoint as a gap', () => {
        const events = chainOf(
            'A',
            3,
            keys.privateKey,
            keys.publicKey,
            0
        ).slice(1)

        const report = verifyAuditTrail(events)

        expect(report.ok).toBe(false)
        expect(report.violations).toContainEqual(
            expect.objectContaining({ seq: 2, code: 'gap' })
        )
    })

    it('verifies a pruned tail against the checkpoint that covers the dropped prefix', () => {
        const events = chainOf('A', 4)
        const checkpoint = auditCheckpointOf(events.slice(0, 2), 2_000)

        const report = verifyAuditTrail(events.slice(2), checkpoint)

        expect(report.ok).toBe(true)
        expect(report.checkpoint?.digest).toBe(checkpoint.digest)
    })

    it('exports one JSON entry per line, ordered by actor and sequence', () => {
        const events = [...chainOf('B', 1), ...chainOf('A', 2)]
        const lines = auditEventsToJsonl(events).split('\n')

        expect(lines).toHaveLength(3)
        expect(
            lines.map((line) => (JSON.parse(line) as MeshRosterEvent).actor)
        ).toEqual(['A', 'A', 'B'])
        expect(
            auditEventHash(JSON.parse(lines[0] ?? '{}') as MeshRosterEvent)
        ).toBe((JSON.parse(lines[0] ?? '{}') as MeshRosterEvent).hash)
    })
})

describe('audit trail edge rules (NET-076)', () => {
    /** The signed body of an entry, so a test can re-sign it with one field changed. */
    const bodyOf = (event: MeshRosterEvent): AuditEntryBody => ({
        actor: event.actor,
        seq: event.seq,
        prev: event.prev,
        kind: event.kind,
        subject: event.subject,
        payloadHash: event.payloadHash,
        issuedAt: event.issuedAt,
        publicKey: event.publicKey,
    })

    it('reports a sequence claimed twice as a duplicate', () => {
        const events = chainOf('A', 1)
        const first = events[0]
        if (first === undefined) throw new Error('chain is short')

        const duplicate = signAuditEntry(keys.privateKey, bodyOf(first))
        const report = verifyAuditTrail([first, duplicate])

        expect(report.ok).toBe(false)
        expect(report.violations).toContainEqual(
            expect.objectContaining({ seq: 1, code: 'duplicate' })
        )
    })

    it('reports an entry stamped before the one it follows', () => {
        const events = chainOf('A', 2)
        const first = events[0]
        const second = events[1]
        if (first === undefined || second === undefined)
            throw new Error('chain is short')

        const regressed = signAuditEntry(keys.privateKey, {
            ...bodyOf(second),
            issuedAt: first.issuedAt - 1,
        })
        const report = verifyAuditTrail([first, regressed])

        expect(report.violations).toContainEqual(
            expect.objectContaining({ seq: 2, code: 'time-regression' })
        )
    })

    it('digests the checkpointed heads by content, not by order', () => {
        const events = [...chainOf('A', 1), ...chainOf('B', 1)]
        const heads = auditCheckpointOf(events, 1).heads

        expect(checkpointDigest(heads)).toBe(
            checkpointDigest([...heads].reverse())
        )
        expect(checkpointDigest(heads)).toMatch(/^[0-9a-f]{64}$/)
    })

    it('refuses a pruned chain that resumes at the wrong sequence', () => {
        const events = chainOf('A', 3)
        const checkpoint = auditCheckpointOf(events.slice(0, 1), 1)

        expect(verifyAuditTrail(events.slice(2), checkpoint).ok).toBe(false)
        expect(
            verifyAuditTrail(events.slice(2), checkpoint).violations
        ).toContainEqual(expect.objectContaining({ seq: 3, code: 'gap' }))
    })

    it('refuses a continuation that does not link to the checkpointed head', () => {
        const events = chainOf('A', 3)
        const checkpoint = auditCheckpointOf(events.slice(0, 2), 1)
        const tail = events[2]
        if (tail === undefined) throw new Error('chain is short')

        const rewired = signAuditEntry(keys.privateKey, {
            ...bodyOf(tail),
            prev: 'e'.repeat(64),
        })

        expect(
            verifyAuditTrail([rewired], checkpoint).violations
        ).toContainEqual(
            expect.objectContaining({ seq: 3, code: 'broken-link' })
        )
    })

    it('hashes a payload without ever storing the value', () => {
        expect(auditPayloadHash('hunter2')).toMatch(/^[0-9a-f]{64}$/)
        expect(auditPayloadHash('hunter2')).toBe(auditPayloadHash('hunter2'))
        expect(auditPayloadHash('hunter2')).not.toBe(
            auditPayloadHash('hunter3')
        )
        expect(auditPayloadHash('')).not.toBe('')
    })
})
