import { describe, expect, it } from 'vitest'

import {
    DR_REPLICATION_ERROR_CODES,
    drFreshNodeRestoreInputSchema,
    drHex64Schema,
    drManifestBodySchema,
    drManifestPublishInputSchema,
    drManifestViewSchema,
    drRecoveryKitCreateInputSchema,
    drRecoveryKitRecoverInputSchema,
    drRecoveryKitRecoverResultSchema,
    drRecoveryKitSchema,
    drRecoveryShareSummarySchema,
    drReplicationContract,
    drReplicationErrorCodeSchema,
    drReplicationErrorPayloadSchema,
    drRestoreAttestationSchema,
} from './index'

const HEX = 'a'.repeat(64)
const NOW = '2026-12-22T00:00:00.000Z'

const manifestBody = {
    snapshotId: 'snap-1',
    sourceNodeId: 'node-a',
    createdAt: NOW,
    encryption: { algorithm: 'aes-256-gcm', keyId: 'key-1' },
    shards: [
        {
            shardIndex: 0,
            totalShards: 2,
            checksum: HEX,
            sizeBytes: 1024,
        },
        {
            shardIndex: 1,
            totalShards: 2,
            checksum: 'b'.repeat(64),
            sizeBytes: 2048,
        },
    ],
}

const manifestView = {
    id: 'manifest-1',
    snapshotId: 'snap-1',
    sourceNodeId: 'node-a',
    manifest: {
        body: manifestBody,
        manifestHash: HEX,
        signature: 'sig',
        signerKeyId: 'signer-1',
        signerPublicKey:
            '-----BEGIN PUBLIC KEY-----\\nkey\\n-----END PUBLIC KEY-----',
    },
    manifestHash: HEX,
    signature: 'sig',
    signerKeyId: 'signer-1',
    signerPublicKey:
        '-----BEGIN PUBLIC KEY-----\\nkey\\n-----END PUBLIC KEY-----',
    rosterSettingKey: 'dr.manifest.snap-1',
    status: 'active' as const,
    createdBy: 'actor-1',
    rowVersion: 1,
    createdAt: NOW,
    updatedAt: NOW,
}

const openapiMetaOf = (contract: unknown) =>
    (
        contract as {
            '~orpc': {
                meta: { '~openapi': { method: string; path: string } }
            }
        }
    )['~orpc'].meta['~openapi']

describe('fleet DR replication contracts', () => {
    it('exposes the manifest, repair, attestation, kit and restore routes', () => {
        expect(Object.keys(drReplicationContract).sort()).toEqual(
            [
                'publishManifest',
                'listManifests',
                'getManifest',
                'repairShards',
                'createAttestation',
                'listAttestations',
                'createRecoveryKit',
                'listRecoveryKits',
                'recoverFromKit',
                'freshNodeRestore',
            ].sort()
        )
        expect(
            openapiMetaOf(drReplicationContract.publishManifest)
        ).toMatchObject({
            method: 'POST',
            path: '/manifests/publish',
        })
        expect(
            openapiMetaOf(drReplicationContract.listManifests)
        ).toMatchObject({
            method: 'GET',
            path: '/manifests',
        })
        expect(openapiMetaOf(drReplicationContract.repairShards)).toMatchObject(
            {
                method: 'POST',
                path: '/manifests/repair',
            }
        )
        expect(
            openapiMetaOf(drReplicationContract.createRecoveryKit)
        ).toMatchObject({
            method: 'POST',
            path: '/recovery-kits',
        })
        expect(
            openapiMetaOf(drReplicationContract.recoverFromKit)
        ).toMatchObject({
            method: 'POST',
            path: '/recovery-kits/recover',
        })
        expect(
            openapiMetaOf(drReplicationContract.freshNodeRestore)
        ).toMatchObject({
            method: 'POST',
            path: '/restore',
        })
    })

    it('bounds manifest hashes, shards and publish inputs', () => {
        expect(drHex64Schema.safeParse(HEX).success).toBe(true)
        expect(drHex64Schema.safeParse(HEX.toUpperCase()).success).toBe(false)
        expect(drHex64Schema.safeParse('abc').success).toBe(false)
        expect(drManifestBodySchema.safeParse(manifestBody).success).toBe(true)
        expect(
            drManifestBodySchema.safeParse({
                ...manifestBody,
                shards: [
                    manifestBody.shards[0],
                    { ...manifestBody.shards[1], shardIndex: 0 },
                ],
            }).success
        ).toBe(false)
        expect(
            drManifestBodySchema.safeParse({
                ...manifestBody,
                shards: [{ ...manifestBody.shards[0], shardIndex: 2 }],
            }).success
        ).toBe(false)
        expect(
            drManifestBodySchema.safeParse({
                ...manifestBody,
                shards: [],
            }).success
        ).toBe(false)
        expect(
            drManifestPublishInputSchema.safeParse({
                snapshotId: 'snap-1',
                sourceNodeId: 'node-a',
                encryption: { algorithm: 'aes-256-gcm', keyId: 'key-1' },
                peerNodeIds: ['node-b'],
                shards: manifestBody.shards.map((shard) => ({
                    ...shard,
                    dataBase64: 'aGVsbG8=',
                })),
            }).success
        ).toBe(true)
        expect(
            drManifestPublishInputSchema.safeParse({
                snapshotId: 'snap-1',
                sourceNodeId: 'node-a',
                encryption: { algorithm: 'aes-256-gcm', keyId: 'key-1' },
                peerNodeIds: [],
                shards: [],
            }).success
        ).toBe(false)
        expect(drManifestViewSchema.safeParse(manifestView).success).toBe(true)
    })

    it('bounds recovery kit threshold, share counts and custodians', () => {
        const base = {
            kitId: 'kit-1',
            threshold: 2,
            totalShares: 3,
            secretBase64: 'c2VjcmV0',
            custodians: ['alice', 'bob', 'carol'],
        }
        expect(drRecoveryKitCreateInputSchema.safeParse(base).success).toBe(
            true
        )
        expect(
            drRecoveryKitCreateInputSchema.safeParse({
                ...base,
                threshold: 1,
            }).success
        ).toBe(false)
        expect(
            drRecoveryKitCreateInputSchema.safeParse({
                ...base,
                threshold: 4,
                totalShares: 3,
            }).success
        ).toBe(false)
        expect(
            drRecoveryKitCreateInputSchema.safeParse({
                ...base,
                totalShares: 256,
                custodians: Array.from({ length: 256 }, () => 'x'),
            }).success
        ).toBe(false)
        expect(
            drRecoveryKitCreateInputSchema.safeParse({
                ...base,
                custodians: ['alice', 'bob'],
            }).success
        ).toBe(false)
        expect(
            drRecoveryKitRecoverInputSchema.safeParse({
                kitId: 'kit-1',
                shareIndexes: [0, 1],
            }).success
        ).toBe(true)
        expect(
            drRecoveryKitRecoverInputSchema.safeParse({
                kitId: 'kit-1',
                shareIndexes: [1, 1],
            }).success
        ).toBe(false)
        expect(
            drFreshNodeRestoreInputSchema.safeParse({
                restoreNodeId: 'node-new',
            }).success
        ).toBe(false)
        const parsed = drFreshNodeRestoreInputSchema.parse({
            snapshotId: 'snap-1',
            restoreNodeId: 'node-new',
        })
        expect(parsed.requireAttestation).toBe(true)
    })

    it('keeps raw secret material out of every read schema', () => {
        const forbidden = [
            'shareSealed',
            'share',
            'secret',
            'secretBase64',
            'recoverySecret',
            'privateKey',
            'password',
            'token',
        ]
        const shareKeys = Object.keys(drRecoveryShareSummarySchema.shape)
        const kitKeys = Object.keys(drRecoveryKitSchema.shape)
        const recoverResultKeys = Object.keys(
            drRecoveryKitRecoverResultSchema.shape
        )
        for (const key of forbidden) {
            expect(shareKeys).not.toContain(key)
            expect(kitKeys).not.toContain(key)
            expect(recoverResultKeys).not.toContain(key)
        }
        expect(shareKeys).not.toContain('shareSealed')
        expect(kitKeys).toContain('secretFingerprint')
        expect(recoverResultKeys).toContain('secretFingerprint')
        const parsed = drRecoveryKitSchema.parse({
            id: 'kit-row-1',
            kitId: 'kit-1',
            threshold: 2,
            totalShares: 3,
            secretFingerprint: HEX,
            status: 'active',
            createdBy: null,
            rowVersion: 1,
            createdAt: NOW,
            updatedAt: NOW,
            shares: [
                {
                    shareIndex: 0,
                    custodian: 'alice',
                    shareChecksum: HEX,
                    status: 'active',
                    collectedAt: null,
                },
            ],
        })
        const serialized = JSON.stringify(parsed)
        expect(serialized).not.toContain('shareSealed')
        expect(serialized).not.toContain('secretBase64')
        const attestationKeys = Object.keys(drRestoreAttestationSchema.shape)
        expect(attestationKeys).toContain('attestationHash')
        expect(attestationKeys).not.toContain('shareSealed')
    })

    it('declares typed DR error codes and payload', () => {
        expect(drReplicationErrorCodeSchema.options).toEqual(
            expect.arrayContaining(Object.values(DR_REPLICATION_ERROR_CODES))
        )
        expect(
            drReplicationErrorPayloadSchema.safeParse({
                code: DR_REPLICATION_ERROR_CODES.shardMissing,
                reason: 'no healthy peer holds shard 1',
                dependency: 'mesh-peer:node-a',
                manualPath: 'docs/feature-wave/I07-integration.md',
                shardIndex: 1,
                peerNodeId: 'node-a',
            }).success
        ).toBe(true)
        expect(
            drReplicationErrorPayloadSchema.safeParse({
                code: 'unknown',
                reason: 'x',
            }).success
        ).toBe(false)
    })
})
