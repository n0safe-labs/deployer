import { generateKeyPairSync } from 'node:crypto'

import { describe, expect, it } from 'vitest'

import {
    buildSignedDrManifest,
    buildSignedDrRestoreAttestation,
    checksumHex,
    combineShares,
    drAttestationHash,
    drManifestHash,
    parseDrManifestBody,
    parseSignedDrManifest,
    planFreshNodeRestore,
    planShardPlacement,
    publicKeyKeyId,
    shareChecksum,
    splitSecret,
    verifyBytesChecksum,
    verifyShareChecksum,
    verifySignedDrManifest,
    verifySignedDrRestoreAttestation,
    type DrManifestBody,
    type DrRestoreAttestationStatement,
    type ShamirShare,
} from './dr-replication.rules'

function keyPair() {
    const pair = generateKeyPairSync('ed25519')
    return {
        privateKey: pair.privateKey.export({
            type: 'pkcs8',
            format: 'pem',
        }),
        publicKey: pair.publicKey.export({
            type: 'spki',
            format: 'pem',
        }),
    }
}

const keys = keyPair()
const otherKeys = keyPair()
const NOW = new Date('2026-12-22T12:00:00.000Z')

const shard0 = new Uint8Array([1, 2, 3, 4])
const shard1 = new Uint8Array([5, 6, 7, 8, 9])

function manifestBody(over: Partial<DrManifestBody> = {}): DrManifestBody {
    return {
        snapshotId: 'snap-1',
        sourceNodeId: 'node-a',
        createdAt: NOW.toISOString(),
        encryption: {
            algorithm: 'aes-256-gcm',
            keyId: 'kms-key-1',
            metadata: { mode: 'envelope' },
        },
        shards: [
            {
                shardIndex: 0,
                totalShards: 2,
                checksum: checksumHex(shard0),
                sizeBytes: shard0.byteLength,
                path: 'shards/0.bin',
            },
            {
                shardIndex: 1,
                totalShards: 2,
                checksum: checksumHex(shard1),
                sizeBytes: shard1.byteLength,
            },
        ],
        ...over,
    }
}

describe('Shamir secret sharing over GF(256)', () => {
    it('matches a known vector: secret 0x42, coefficient 0x01, threshold 2', () => {
        const shares = splitSecret(new Uint8Array([0x42]), 2, 2, {
            random: (length) => new Uint8Array(length).fill(0x01),
        })
        expect(shares).toEqual([
            { index: 0, value: new Uint8Array([0x43]) },
            { index: 1, value: new Uint8Array([0x40]) },
        ])
        expect(combineShares(shares, 2)).toEqual(new Uint8Array([0x42]))
        expect(combineShares([shares[1]!, shares[0]!], 2)).toEqual(
            new Uint8Array([0x42])
        )
    })

    it('round-trips any threshold subset and rejects insufficient shares', () => {
        const secret = new Uint8Array([0, 1, 42, 127, 128, 255])
        const shares = splitSecret(secret, 3, 5)
        expect(shares).toHaveLength(5)
        expect(new Set(shares.map((share) => share.index)).size).toBe(5)
        expect(
            shares.every((share) => share.value.length === secret.length)
        ).toBe(true)
        expect(
            combineShares([shares[0], shares[2], shares[4]] as ShamirShare[], 3)
        ).toEqual(secret)
        expect(
            combineShares([shares[4], shares[1], shares[0]] as ShamirShare[], 3)
        ).toEqual(secret)
        expect(() =>
            combineShares([shares[0], shares[1]] as ShamirShare[], 3)
        ).toThrow(/at least 3 shares/)
    })

    it('rejects tampered shares, duplicate indexes and invalid parameters', () => {
        const secret = new Uint8Array([9, 8, 7, 6])
        const shares = splitSecret(secret, 2, 3)
        expect(verifyShareChecksum(shares[0]!, shareChecksum(shares[0]!))).toBe(
            true
        )
        const tampered: ShamirShare = {
            index: ((shares[0]?.index ?? 0) + 1) % 256,
            value: new Uint8Array([
                ...(shares[0]?.value ?? new Uint8Array([0])).slice(1),
                0,
            ]),
        }
        expect(verifyShareChecksum(tampered, shareChecksum(shares[0]!))).toBe(
            false
        )
        expect(
            combineShares([shares[0], tampered] as ShamirShare[], 2)
        ).not.toEqual(secret)
        expect(() =>
            combineShares([shares[0], shares[0]] as ShamirShare[], 2)
        ).toThrow(/unique/)
        expect(() => splitSecret(secret, 1, 3)).toThrow(/threshold/)
        expect(() => splitSecret(secret, 4, 3)).toThrow(/totalShares/)
        expect(() => splitSecret(secret, 2, 256)).toThrow(/totalShares/)
        expect(() =>
            splitSecret(secret, 2, 3, { shareIndexes: [0, 0, 1] })
        ).toThrow(/unique/)
        expect(() => splitSecret(new Uint8Array([]), 2, 3)).toThrow(/non-empty/)
        expect(() =>
            splitSecret(secret, 2, 3, { shareIndexes: [0, 1, 255] })
        ).toThrow(/0\.\.254/)
    })

    it('supports deterministic share indexes and checks byte checksums', () => {
        const secret = new Uint8Array([11, 22, 33])
        const shares = splitSecret(secret, 2, 3, {
            shareIndexes: [2, 5, 9],
            random: () => new Uint8Array([7, 6, 5]),
        })
        expect(shares.map((share) => share.index)).toEqual([2, 5, 9])
        expect(combineShares(shares.slice(0, 2), 2)).toEqual(secret)
        expect(verifyBytesChecksum(shard0, checksumHex(shard0))).toBe(true)
        expect(verifyBytesChecksum(shard0, checksumHex(shard1))).toBe(false)
        expect(verifyBytesChecksum(shard0, 'bad')).toBe(false)
    })
})

describe('signed snapshot manifest', () => {
    it('signs and verifies canonical manifest body with derived key id', () => {
        const body = parseDrManifestBody(manifestBody())
        const signed = buildSignedDrManifest(
            body,
            keys.privateKey,
            keys.publicKey
        )
        expect(signed.manifestHash).toBe(drManifestHash(body))
        expect(signed.signerKeyId).toBe(publicKeyKeyId(keys.publicKey))
        const verdict = verifySignedDrManifest(signed, {
            now: NOW,
            expectedKeyId: signed.signerKeyId,
            expectedManifestHash: signed.manifestHash,
            maxAgeMs: 60_000,
        })
        expect(verdict).toEqual({
            ok: true,
            manifestHash: signed.manifestHash,
            signerKeyId: signed.signerKeyId,
        })
    })

    it('rejects tampered bodies, wrong signer and expired manifests', () => {
        const signed = buildSignedDrManifest(
            manifestBody(),
            keys.privateKey,
            keys.publicKey
        )
        const tamperedBody = {
            ...signed.body,
            snapshotId: 'snap-2',
        }
        expect(
            verifySignedDrManifest(
                { ...signed, body: tamperedBody },
                { now: NOW }
            )
        ).toMatchObject({ ok: false, reason: 'hash_mismatch' })
        expect(
            verifySignedDrManifest(
                { ...signed, signature: 'not-a-valid-signature' },
                { now: NOW }
            )
        ).toMatchObject({ ok: false, reason: 'bad_signature' })
        const otherSigned = buildSignedDrManifest(
            manifestBody(),
            otherKeys.privateKey,
            otherKeys.publicKey
        )
        expect(
            verifySignedDrManifest(
                { ...signed, signerPublicKey: otherKeys.publicKey },
                { now: NOW }
            )
        ).toMatchObject({ ok: false, reason: 'wrong_signer' })
        expect(
            verifySignedDrManifest(signed, {
                now: NOW,
                expectedKeyId: otherSigned.signerKeyId,
            })
        ).toMatchObject({ ok: false, reason: 'wrong_signer' })
        expect(
            verifySignedDrManifest(signed, {
                now: new Date('2026-12-22T13:00:00.000Z'),
                maxAgeMs: 60_000,
            })
        ).toMatchObject({ ok: false, reason: 'expired' })
        const expiring = buildSignedDrManifest(
            manifestBody({
                expiresAt: '2026-12-22T12:30:00.000Z',
            }),
            keys.privateKey,
            keys.publicKey
        )
        expect(
            verifySignedDrManifest(expiring, {
                now: new Date('2026-12-22T12:31:00.000Z'),
            })
        ).toMatchObject({ ok: false, reason: 'expired' })
    })

    it('validates manifest structure and rejects malformed payloads', () => {
        expect(() =>
            parseDrManifestBody(
                manifestBody({
                    shards: [
                        {
                            shardIndex: 0,
                            totalShards: 2,
                            checksum: 'not-hex',
                            sizeBytes: 1,
                        },
                    ],
                })
            )
        ).toThrow(/checksum/)
        expect(() =>
            parseSignedDrManifest({ body: manifestBody(), manifestHash: 'x' })
        ).toThrow(/manifestHash/)
        expect(
            verifySignedDrManifest({ nonsense: true }, { now: NOW })
        ).toMatchObject({ ok: false, reason: 'malformed' })
    })
})

describe('deterministic shard placement', () => {
    it('places each shard across distinct peers deterministically', () => {
        const first = planShardPlacement({
            shardIndexes: [0, 1, 2],
            peers: ['node-c', 'node-a', 'node-b', 'node-a'],
            replicationFactor: 2,
        })
        const second = planShardPlacement({
            shardIndexes: [2, 1, 0],
            peers: ['node-b', 'node-c', 'node-a'],
            replicationFactor: 2,
        })
        expect(first).toEqual(second)
        expect(first.ok).toBe(true)
        if (!first.ok) return
        expect(
            first.placements.map((placement) => placement.shardIndex)
        ).toEqual([0, 1, 2])
        for (const placement of first.placements) {
            expect(placement.peers).toHaveLength(2)
            expect(new Set(placement.peers).size).toBe(2)
            expect(placement.peers).toEqual(
                expect.arrayContaining([expect.any(String)])
            )
        }
        expect(first.placements[0]?.peers).toEqual(['node-a', 'node-b'])
        expect(first.placements[1]?.peers).toEqual(['node-b', 'node-c'])
        expect(first.placements[2]?.peers).toEqual(['node-c', 'node-a'])
    })

    it('refuses replication above available peers and no peers', () => {
        expect(
            planShardPlacement({
                shardIndexes: [0],
                peers: ['node-a'],
                replicationFactor: 3,
            })
        ).toMatchObject({ ok: false, reason: 'insufficient_peers' })
        expect(
            planShardPlacement({
                shardIndexes: [0],
                peers: ['node-a', 'node-a'],
                replicationFactor: 2,
            })
        ).toMatchObject({ ok: false, reason: 'insufficient_peers' })
        expect(
            planShardPlacement({
                shardIndexes: [0],
                peers: [],
                replicationFactor: 2,
            })
        ).toMatchObject({ ok: false, reason: 'no_peers' })
        expect(
            planShardPlacement({
                shardIndexes: [0],
                peers: ['node-a'],
                replicationFactor: 0,
            })
        ).toMatchObject({
            ok: false,
            reason: 'invalid_replication_factor',
        })
        expect(
            planShardPlacement({
                shardIndexes: [0, 0],
                peers: ['node-a'],
                replicationFactor: 1,
            })
        ).toMatchObject({ ok: false, reason: 'invalid_shards' })
    })

    it('rejects invalid replication factors outside 1..255', () => {
        for (const replicationFactor of [-1, 0, 1.5, 256]) {
            expect(
                planShardPlacement({
                    shardIndexes: [0],
                    peers: ['node-a', 'node-b'],
                    replicationFactor,
                })
            ).toMatchObject({
                ok: false,
                reason: 'invalid_replication_factor',
            })
        }
        const manyPeers = Array.from(
            { length: 255 },
            (_, index) => `node-${String(index)}`
        )
        const edge = planShardPlacement({
            shardIndexes: [0],
            peers: manyPeers,
            replicationFactor: 255,
        })
        expect(edge.ok).toBe(true)
        if (!edge.ok) return
        expect(edge.placements[0]?.peers).toHaveLength(255)
    })

    it('rejects blank, oversized, non-string or too many peers', () => {
        const badPeerLists: readonly (readonly unknown[])[] = [
            [''],
            ['   '],
            [' node-a'],
            ['node-a '],
            ['node-a', ''],
            ['node-a', 42],
            ['x'.repeat(201)],
            Array.from({ length: 256 }, (_, index) => `node-${String(index)}`),
        ]
        for (const peers of badPeerLists) {
            expect(
                planShardPlacement({
                    shardIndexes: [0],
                    peers: peers as readonly string[],
                    replicationFactor: 1,
                })
            ).toMatchObject({ ok: false, reason: 'invalid_peers' })
        }
        const maxPeer = planShardPlacement({
            shardIndexes: [0],
            peers: ['p'.repeat(200), 'node-b'],
            replicationFactor: 1,
        })
        expect(maxPeer.ok).toBe(true)
        if (!maxPeer.ok) return
        expect(maxPeer.placements[0]?.peers).toEqual(['node-b'])
    })
})

describe('signed restore attestation', () => {
    const statement: DrRestoreAttestationStatement = {
        manifestHash: 'a'.repeat(64),
        restoreNodeId: 'node-new',
        drillId: 'drill-1',
        shardChecksums: [
            { shardIndex: 0, checksum: checksumHex(shard0) },
            { shardIndex: 1, checksum: checksumHex(shard1) },
        ],
        startedAt: '2026-12-22T12:00:00.000Z',
        finishedAt: '2026-12-22T12:05:00.000Z',
        outcome: 'passed',
    }

    it('signs and verifies the canonical statement', () => {
        const signed = buildSignedDrRestoreAttestation(
            statement,
            keys.privateKey,
            keys.publicKey
        )
        expect(signed.attestationHash).toBe(drAttestationHash(statement))
        expect(signed.signerKeyId).toBe(publicKeyKeyId(keys.publicKey))
        expect(
            verifySignedDrRestoreAttestation(signed, {
                expectedManifestHash: statement.manifestHash,
                expectedRestoreNodeId: statement.restoreNodeId,
                expectedKeyId: signed.signerKeyId,
            })
        ).toEqual({
            ok: true,
            attestationHash: signed.attestationHash,
            signerKeyId: signed.signerKeyId,
        })
    })

    it('rejects tampered statements, wrong nodes and bad signatures', () => {
        const signed = buildSignedDrRestoreAttestation(
            statement,
            keys.privateKey,
            keys.publicKey
        )
        expect(
            verifySignedDrRestoreAttestation({
                ...signed,
                statement: {
                    ...statement,
                    shardChecksums: [
                        { shardIndex: 0, checksum: 'b'.repeat(64) },
                        { shardIndex: 1, checksum: checksumHex(shard1) },
                    ],
                },
            })
        ).toMatchObject({ ok: false, reason: 'hash_mismatch' })
        expect(
            verifySignedDrRestoreAttestation(signed, {
                expectedManifestHash: 'b'.repeat(64),
            })
        ).toMatchObject({ ok: false, reason: 'manifest_mismatch' })
        expect(
            verifySignedDrRestoreAttestation(signed, {
                expectedRestoreNodeId: 'node-other',
            })
        ).toMatchObject({ ok: false, reason: 'restore_node_mismatch' })
        expect(
            verifySignedDrRestoreAttestation({
                ...signed,
                signature: 'tampered',
            })
        ).toMatchObject({ ok: false, reason: 'bad_signature' })
        expect(() =>
            buildSignedDrRestoreAttestation(
                { ...statement, finishedAt: statement.startedAt },
                keys.privateKey,
                keys.publicKey
            )
        ).not.toThrow()
        expect(() =>
            buildSignedDrRestoreAttestation(
                {
                    ...statement,
                    startedAt: '2026-12-22T12:10:00.000Z',
                    finishedAt: '2026-12-22T12:05:00.000Z',
                },
                keys.privateKey,
                keys.publicKey
            )
        ).toThrow(/finishedAt/)
    })
})

describe('fresh-node restore plan', () => {
    const signed = buildSignedDrManifest(
        manifestBody(),
        keys.privateKey,
        keys.publicKey
    )
    const fetched = [
        {
            shardIndex: 1,
            checksum: checksumHex(shard1),
            sizeBytes: shard1.byteLength,
            sourcePeerId: 'node-b',
        },
        {
            shardIndex: 0,
            checksum: checksumHex(shard0),
            sizeBytes: shard0.byteLength,
            sourcePeerId: 'node-a',
        },
    ]

    it('produces ordered steps and checks including attestation', () => {
        const result = planFreshNodeRestore({
            manifest: signed,
            shards: fetched,
            restoreNodeId: 'node-new',
            requireAttestation: true,
        })
        expect(result.ok).toBe(true)
        if (!result.ok) return
        expect(result.steps.map((step) => step.sequence)).toEqual([
            10, 20, 30, 40, 50, 60,
        ])
        expect(result.steps.map((step) => step.key)).toEqual([
            'verify-manifest',
            'validate-shard-coverage',
            'assemble-shards',
            'decrypt-snapshot',
            'verify-restored-data',
            'sign-restore-attestation',
        ])
        expect(result.checks.map((check) => check.key)).toEqual(
            expect.arrayContaining([
                'manifest-signature',
                'shard-coverage',
                'shard-checksums',
                'shard-sizes',
                'restored-data-hash',
                'restore-attestation',
            ])
        )
        const withoutAttestation = planFreshNodeRestore({
            manifest: signed,
            shards: fetched,
            restoreNodeId: 'node-new',
            requireAttestation: false,
        })
        expect(withoutAttestation.ok).toBe(true)
        if (!withoutAttestation.ok) return
        expect(withoutAttestation.steps).toHaveLength(5)
        expect(
            withoutAttestation.checks.some(
                (check) => check.key === 'restore-attestation'
            )
        ).toBe(false)
    })

    it('refuses missing shards, checksum mismatch and size mismatch', () => {
        expect(
            planFreshNodeRestore({
                manifest: signed,
                shards: fetched.slice(0, 1),
                restoreNodeId: 'node-new',
                requireAttestation: true,
            })
        ).toMatchObject({
            ok: false,
            reason: 'missing_shards',
            missingShardIndexes: [0],
        })
        expect(
            planFreshNodeRestore({
                manifest: signed,
                shards: [
                    fetched[0]!,
                    {
                        ...fetched[1]!,
                        checksum: 'c'.repeat(64),
                    },
                ],
                restoreNodeId: 'node-new',
                requireAttestation: true,
            })
        ).toMatchObject({ ok: false, reason: 'shard_checksum_mismatch' })
        expect(
            planFreshNodeRestore({
                manifest: signed,
                shards: [
                    fetched[0]!,
                    {
                        ...fetched[1]!,
                        sizeBytes: 99,
                    },
                ],
                restoreNodeId: 'node-new',
                requireAttestation: true,
            })
        ).toMatchObject({ ok: false, reason: 'shard_size_mismatch' })
    })
})
