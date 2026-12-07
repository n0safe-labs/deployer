import { generateKeyPairSync, sign } from 'node:crypto'

import { describe, expect, it } from 'vitest'

import {
    buildCheckpointBody,
    canonicalJson,
    checkpointContentRoot,
    checkpointContradictions,
    checkpointFence,
    checkpointRoot,
    isNewerCheckpoint,
    sealCheckpoint,
    verifyCheckpoint,
} from './roster-checkpoint'

/**
 * NET-076: a signed checkpoint any node can verify — the one that joins later included — and the fence it is against a
 * replayed or backdated setting.
 */

const keys = () => {
    const pair = generateKeyPairSync('ed25519')
    return {
        privateKey: pair.privateKey,
        publicKey: pair.publicKey.export({ type: 'spki', format: 'pem' }),
    }
}

const signer = keys()
const stranger = keys()

const body = () =>
    buildCheckpointBody({
        signer: 'A',
        issuedAt: { wall: 50, counter: 0, nodeId: 'A' },
        settings: [
            {
                key: 'node.doors',
                value: '{"v":2}',
                updatedAt: 40,
                counter: 1,
                writer: 'A',
            },
        ],
        members: [
            { nodeId: 'A', signingKey: signer.publicKey },
            { nodeId: 'B', signingKey: '' },
        ],
    })

const seal = (key = signer.privateKey) => {
    const sealed = body()
    return sealCheckpoint(
        sealed,
        sign(null, Buffer.from(checkpointRoot(sealed), 'utf8'), key).toString(
            'base64url'
        )
    )
}

describe('signed roster checkpoints', () => {
    it('verifies a checkpoint signed by its signer', () => {
        const checkpoint = seal()
        expect(checkpoint.members).toEqual([
            { nodeId: 'A', signingKey: signer.publicKey },
        ])
        expect(verifyCheckpoint(checkpoint, signer.publicKey)).toEqual({
            ok: true,
        })
    })

    it('canonicalises the body, so property order cannot change the root', () => {
        expect(canonicalJson({ b: 1, a: [{ d: 2, c: 3 }] })).toBe(
            '{"a":[{"c":3,"d":2}],"b":1}'
        )
        expect(checkpointRoot(body())).toBe(checkpointRoot(body()))
    })

    it('rejects a body edited after it was signed (tamper)', () => {
        const checkpoint = seal()
        const tampered = {
            ...checkpoint,
            settings: checkpoint.settings.map((setting) => ({
                ...setting,
                valueHash: 'f'.repeat(64),
            })),
        }
        expect(verifyCheckpoint(tampered, signer.publicKey)).toEqual({
            ok: false,
            reason: 'root-mismatch',
        })
    })

    it('rejects a rewritten root', () => {
        const checkpoint = { ...seal(), root: 'e'.repeat(64) }
        expect(verifyCheckpoint(checkpoint, signer.publicKey)).toEqual({
            ok: false,
            reason: 'root-mismatch',
        })
    })

    it("rejects a signature that is not the signer's key", () => {
        const forged = seal(stranger.privateKey)
        expect(verifyCheckpoint(forged, signer.publicKey)).toEqual({
            ok: false,
            reason: 'bad-signature',
        })
    })

    it('rejects a mangled signature and a malformed body instead of throwing', () => {
        expect(
            verifyCheckpoint(
                { ...seal(), signature: 'not-a-signature' },
                signer.publicKey
            )
        ).toEqual({ ok: false, reason: 'bad-signature' })
        expect(verifyCheckpoint({ v: 1 }, signer.publicKey)).toEqual({
            ok: false,
            reason: 'malformed',
        })
    })

    it('adopts only a strictly newer checkpoint', () => {
        const older = seal()
        const newer = sealCheckpoint(
            buildCheckpointBody({
                signer: 'A',
                issuedAt: { wall: 60, counter: 0, nodeId: 'A' },
                settings: [],
                members: [],
            }),
            'sig'
        )
        expect(isNewerCheckpoint(newer, older)).toBe(true)
        expect(isNewerCheckpoint(older, older)).toBe(false)
        expect(isNewerCheckpoint(older, newer)).toBe(false)
        expect(isNewerCheckpoint(older, null)).toBe(true)
    })

    it('attests content, not issuance: the same state has the same content root', () => {
        const first = body()
        const second = {
            ...body(),
            issuedAt: { wall: 900, counter: 3, nodeId: 'A' },
        }
        expect(checkpointContentRoot(first)).toBe(checkpointContentRoot(second))
        expect(checkpointRoot(first)).not.toBe(checkpointRoot(second))
    })

    it('fences the attested stamp for a key', () => {
        expect(checkpointFence(seal(), 'node.doors')).toEqual({
            wall: 40,
            counter: 1,
            nodeId: 'A',
        })
        expect(checkpointFence(seal(), 'ingress.lanes')).toBeNull()
        expect(checkpointFence(null, 'node.doors')).toBeNull()
    })

    it('flags a record that contradicts the checkpoint it was signed against (backdating)', () => {
        // The checkpoint attests `node.doors` @ (40, counter 1) = `{"v":2}`. A signed but OLDER record carrying a
        // different value claims a past the signer already committed to differently.
        const contradictions = checkpointContradictions(seal(), [
            {
                key: 'node.doors',
                value: '{"v":1}',
                updatedAt: 30,
                counter: 0,
                writer: 'A',
            },
        ])
        expect(contradictions).toEqual([
            {
                key: 'node.doors',
                attested: { wall: 40, counter: 1, nodeId: 'A' },
                found: { wall: 30, counter: 0, nodeId: 'A' },
            },
        ])
    })

    it('does not flag a lagging copy with the attested value, nor a newer record', () => {
        expect(
            checkpointContradictions(seal(), [
                {
                    key: 'node.doors',
                    value: '{"v":2}',
                    updatedAt: 10,
                    counter: 0,
                    writer: 'A',
                },
            ])
        ).toEqual([])
        expect(
            checkpointContradictions(seal(), [
                {
                    key: 'node.doors',
                    value: '{"v":3}',
                    updatedAt: 90,
                    counter: 0,
                    writer: 'A',
                },
            ])
        ).toEqual([])
    })
})
