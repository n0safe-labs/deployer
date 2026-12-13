import { generateKeyPairSync, sign } from 'node:crypto'

import { Effect } from 'effect'
import { describe, expect, it } from 'vitest'

import type { MeshRosterEvent } from '@deployer/node-agent-contracts'

import { auditEventHash } from '../../rules/audit-event/audit-event'
import { meshFixture } from '../../testing/mesh.fixtures'

import { AuditTrail, type AuditEntryInput } from './audit-trail.service'

const append = (
    mesh: ReturnType<typeof meshFixture>,
    entry: AuditEntryInput
): Promise<MeshRosterEvent> =>
    mesh.run(Effect.flatMap(AuditTrail, (trail) => trail.append(entry)))

const verify = (mesh: ReturnType<typeof meshFixture>) =>
    mesh.run(Effect.flatMap(AuditTrail, (trail) => trail.verify()))

describe('AuditTrail', () => {
    it('appends a hash-linked chain and verification walks it', async () => {
        const mesh = meshFixture({ nodeId: 'A' })

        const first = await append(mesh, {
            kind: 'setting.write',
            subject: 'node.doors',
            payload: '{"v":1}',
        })
        const second = await append(mesh, {
            kind: 'setting.write',
            subject: 'node.doors',
            payload: '{"v":2}',
        })

        expect(first).toMatchObject({ actor: 'A', seq: 1 })
        expect(second.prev).toBe(first.hash)
        expect(second.seq).toBe(2)
        // The value is committed to, never stored.
        expect(JSON.stringify(second)).not.toContain('{"v":2}')

        const report = await verify(mesh)
        expect(report.ok).toBe(true)
        expect(report.entries).toBe(2)
        expect(report.actors).toEqual([
            { actor: 'A', length: 2, head: second.hash },
        ])
    })

    it('reports a tampered chain entry instead of accepting it', async () => {
        const mesh = meshFixture({ nodeId: 'A' })
        await append(mesh, { kind: 'member.join', subject: 'A' })
        await append(mesh, { kind: 'member.leave', subject: 'B' })

        // Someone with store access inserts a correctly signed entry that does not link to the chain: the signature
        // holds, the commit to the history before it does not.
        const stranger = generateKeyPairSync('ed25519')
        const body = {
            actor: 'A',
            seq: 3,
            prev: '0'.repeat(64),
            kind: 'setting.write' as const,
            subject: 'edge.cloudflare-tunnel',
            payloadHash: '0'.repeat(64),
            issuedAt: 9_999,
            publicKey: stranger.publicKey.export({
                type: 'spki',
                format: 'pem',
            }),
        }
        const hash = auditEventHash(body)
        await mesh.run(
            mesh.store.appendEvent({
                ...body,
                hash,
                signature: sign(
                    null,
                    Buffer.from(hash, 'utf8'),
                    stranger.privateKey
                ).toString('base64url'),
            })
        )

        const report = await verify(mesh)
        expect(report.ok).toBe(false)
        expect(report.violations).toContainEqual(
            expect.objectContaining({ actor: 'A', seq: 3, code: 'broken-link' })
        )
    })

    it('absorbs a peer trail and verifies it locally', async () => {
        const a = meshFixture({ nodeId: 'A' })
        const b = meshFixture({ nodeId: 'B' })
        const event = await append(a, {
            kind: 'credential.rotate',
            subject: 'A',
            payload: '1700000000000',
        })

        const added = await b.run(
            Effect.flatMap(AuditTrail, (trail) => trail.absorb([event]))
        )

        expect(added).toBe(1)
        const report = await verify(b)
        expect(report.ok).toBe(true)
        expect(report.entries).toBe(1)
        // A second delivery is a no-op: the map is grow-only.
        expect(
            await b.run(
                Effect.flatMap(AuditTrail, (trail) => trail.absorb([event]))
            )
        ).toBe(0)
    })

    it('exports JSON Lines and checkpoints the heads it verifies against', async () => {
        const mesh = meshFixture({ nodeId: 'A' })
        await append(mesh, { kind: 'member.join', subject: 'A' })
        await append(mesh, { kind: 'setting.write', subject: 'node.doors' })

        const jsonl = await mesh.run(
            Effect.flatMap(AuditTrail, (trail) => trail.exportJsonl())
        )
        expect(jsonl.split('\n')).toHaveLength(2)

        const report = await mesh.run(
            Effect.flatMap(AuditTrail, (trail) =>
                trail.verify({ checkpoint: true })
            )
        )
        expect(report.ok).toBe(true)
        expect(report.checkpoint?.heads).toEqual([
            { actor: 'A', seq: 2, hash: report.actors[0]?.head },
        ])
    })
})
