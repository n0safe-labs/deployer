import { createPrivateKey, generateKeyPairSync, sign } from 'node:crypto'

import { describe, expect, it } from 'vitest'

import { canonicalJson } from '@deployer/shared-utils/canonical-json'
import { sha256Hex } from '@deployer/shared-utils/hash-node'

import {
    DR_MANIFEST_ROSTER_MAX_CLOCK_SKEW_MS,
    DR_MANIFEST_ROSTER_MAX_PAYLOAD_BYTES,
    DR_MANIFEST_SETTING_PREFIX,
    drManifestSettingKey,
    encodeDrManifestRosterSetting,
    isDrManifestSettingKey,
    keyIdOfPublicKey,
    parseDrManifestRosterSetting,
    verifyDrManifestRosterSetting,
} from './dr-manifest-roster'

function keyPair() {
    const pair = generateKeyPairSync('ed25519')
    return {
        privateKey: pair.privateKey.export<{
            type: 'pkcs8'
            format: 'pem'
        }>({
            type: 'pkcs8',
            format: 'pem',
        }),
        publicKey: pair.publicKey.export<{
            type: 'spki'
            format: 'pem'
        }>({
            type: 'spki',
            format: 'pem',
        }),
    }
}

const NOW = '2026-12-22T12:00:00.000Z'
const keys = keyPair()
const otherKeys = keyPair()

type ManifestOverrides = {
    readonly createdAt?: string
    readonly expiresAt?: string
    readonly padding?: string
}

function manifestBody(over: ManifestOverrides = {}) {
    return {
        snapshotId: 'snap-1',
        sourceNodeId: 'node-a',
        createdAt: over.createdAt ?? NOW,
        ...(over.expiresAt === undefined ? {} : { expiresAt: over.expiresAt }),
        encryption: {
            algorithm: 'aes-256-gcm',
            keyId: 'key-1',
            ...(over.padding === undefined
                ? {}
                : { metadata: { pad: over.padding } }),
        },
        shards: [
            {
                shardIndex: 0,
                totalShards: 1,
                checksum: 'a'.repeat(64),
                sizeBytes: 4,
            },
        ],
    }
}

function signedManifest(
    over: ManifestOverrides = {},
    pair: { readonly privateKey: string; readonly publicKey: string } = keys
) {
    const body = manifestBody(over)
    const canonicalBody = canonicalJson(body)
    const manifestHash = sha256Hex(canonicalBody)
    const signature = sign(
        null,
        Buffer.from(canonicalBody, 'utf8'),
        createPrivateKey(pair.privateKey)
    ).toString('base64url')
    return {
        body,
        manifestHash,
        signature,
        signerKeyId: keyIdOfPublicKey(pair.publicKey),
        signerPublicKey: pair.publicKey,
    }
}

function encodedSetting(manifest = signedManifest()): {
    readonly key: string
    readonly value: string
} {
    return encodeDrManifestRosterSetting({
        snapshotId: 'snap-1',
        manifestHash: manifest.manifestHash,
        signature: manifest.signature,
        signerKeyId: manifest.signerKeyId,
        manifest,
    })
}

describe('DR manifest roster setting', () => {
    it('encodes, parses and verifies a signed manifest round-trip', () => {
        const manifest = signedManifest({
            expiresAt: '2026-12-22T13:00:00.000Z',
        })
        const setting = encodedSetting(manifest)
        expect(setting.key).toBe('dr.manifest.snap-1')
        expect(drManifestSettingKey('snap-1')).toBe(setting.key)
        expect(isDrManifestSettingKey(setting.key)).toBe(true)
        expect(setting.value).toBe(canonicalJson(JSON.parse(setting.value)))
        const parsed = parseDrManifestRosterSetting(setting.key, setting.value)
        expect(parsed.ok).toBe(true)
        if (!parsed.ok) return
        expect(parsed.snapshotId).toBe('snap-1')
        expect(parsed.payload).toMatchObject({
            schemaVersion: 1,
            snapshotId: 'snap-1',
            manifestHash: manifest.manifestHash,
            signature: manifest.signature,
            signerKeyId: manifest.signerKeyId,
        })
        const verified = verifyDrManifestRosterSetting({
            key: setting.key,
            value: setting.value,
            now: NOW,
            expectedKeyId: manifest.signerKeyId,
        })
        expect(verified.ok).toBe(true)
        if (!verified.ok) return
        expect(verified.snapshotId).toBe('snap-1')
        expect(verified.manifestHash).toBe(manifest.manifestHash)
        expect(verified.expiresAt).toBe('2026-12-22T13:00:00.000Z')
    })

    it('rejects invalid key prefixes and snapshot key mismatches', () => {
        const setting = encodedSetting()
        expect(drManifestSettingKey('snap-1')).toBe(
            `${DR_MANIFEST_SETTING_PREFIX}snap-1`
        )
        expect(isDrManifestSettingKey('node.doors')).toBe(false)
        expect(isDrManifestSettingKey('dr.manifest.')).toBe(false)
        expect(isDrManifestSettingKey('dr.manifest.has space')).toBe(false)
        expect(isDrManifestSettingKey('dr.other.snap-1')).toBe(false)
        expect(() => drManifestSettingKey('')).toThrow(/snapshotId/)
        expect(
            parseDrManifestRosterSetting('other.key', setting.value)
        ).toMatchObject({ ok: false, reason: 'invalid_key' })
        const wrongSnapshot = JSON.parse(setting.value) as Record<
            string,
            unknown
        >
        wrongSnapshot.snapshotId = 'snap-2'
        expect(
            parseDrManifestRosterSetting(
                setting.key,
                JSON.stringify(wrongSnapshot)
            )
        ).toMatchObject({ ok: false, reason: 'snapshot_mismatch' })
    })

    it('rejects tampered manifest body, signature, signer and expiry', () => {
        const manifest = signedManifest()
        const setting = encodedSetting(manifest)
        const payload = JSON.parse(setting.value) as Record<string, unknown>
        const tamperedBody = structuredClone(payload)
        const manifestRecord = tamperedBody.manifest as Record<string, unknown>
        const body = manifestRecord.body as {
            shards: { checksum: string }[]
        }
        const firstShard = body.shards[0]
        expect(firstShard).toBeDefined()
        if (firstShard === undefined) return
        body.shards[0] = { ...firstShard, checksum: 'b'.repeat(64) }
        // Re-hash is not possible for the attacker without breaking the signature.
        expect(
            verifyDrManifestRosterSetting({
                key: setting.key,
                value: canonicalJson(tamperedBody),
                now: NOW,
            })
        ).toMatchObject({ ok: false, reason: 'hash_mismatch' })

        const tamperedSignature = structuredClone(payload)
        const signedRecord = tamperedSignature.manifest as Record<
            string,
            unknown
        >
        signedRecord.signature = 'tampered-signature'
        expect(
            verifyDrManifestRosterSetting({
                key: setting.key,
                value: canonicalJson(tamperedSignature),
                now: NOW,
            })
        ).toMatchObject({ ok: false, reason: 'manifest_mismatch' })

        const tamperedManifestSignature = structuredClone(payload)
        const signedRecord2 = tamperedManifestSignature.manifest as Record<
            string,
            unknown
        >
        signedRecord2.signature = 'tampered-signature'
        tamperedManifestSignature.signature = 'tampered-signature'
        expect(
            verifyDrManifestRosterSetting({
                key: setting.key,
                value: canonicalJson(tamperedManifestSignature),
                now: NOW,
            })
        ).toMatchObject({ ok: false, reason: 'bad_signature' })

        const tamperedHash = structuredClone(payload)
        tamperedHash.manifestHash = 'c'.repeat(64)
        expect(
            verifyDrManifestRosterSetting({
                key: setting.key,
                value: canonicalJson(tamperedHash),
                now: NOW,
            })
        ).toMatchObject({ ok: false, reason: 'manifest_mismatch' })

        const tamperedKeyId = structuredClone(payload)
        const signedRecord3 = tamperedKeyId.manifest as Record<string, unknown>
        signedRecord3.signerKeyId = 'd'.repeat(64)
        tamperedKeyId.signerKeyId = 'd'.repeat(64)
        expect(
            verifyDrManifestRosterSetting({
                key: setting.key,
                value: canonicalJson(tamperedKeyId),
                now: NOW,
            })
        ).toMatchObject({ ok: false, reason: 'wrong_signer' })

        const otherManifest = signedManifest({}, otherKeys)
        const otherSetting = encodedSetting(otherManifest)
        expect(
            verifyDrManifestRosterSetting({
                key: otherSetting.key,
                value: otherSetting.value,
                now: NOW,
                expectedKeyId: manifest.signerKeyId,
            })
        ).toMatchObject({ ok: false, reason: 'wrong_signer' })

        const tamperedPublicKey = structuredClone(payload)
        const signedRecord4 = tamperedPublicKey.manifest as Record<
            string,
            unknown
        >
        signedRecord4.signerPublicKey = otherKeys.publicKey
        expect(
            verifyDrManifestRosterSetting({
                key: setting.key,
                value: canonicalJson(tamperedPublicKey),
                now: NOW,
            })
        ).toMatchObject({ ok: false, reason: 'wrong_signer' })

        const expiring = encodedSetting(
            signedManifest({ expiresAt: '2026-12-22T12:01:00.000Z' })
        )
        expect(
            verifyDrManifestRosterSetting({
                key: expiring.key,
                value: expiring.value,
                now: '2026-12-22T12:02:00.000Z',
            })
        ).toMatchObject({ ok: false, reason: 'expired' })
        expect(
            verifyDrManifestRosterSetting({
                key: expiring.key,
                value: expiring.value,
                now: '2026-12-22T12:01:02.000Z',
                clockSkewMs: 5000,
            }).ok
        ).toBe(true)
    })

    it('rejects malformed, unsupported and oversized payloads', () => {
        const setting = encodedSetting()
        expect(
            parseDrManifestRosterSetting(setting.key, 'not-json')
        ).toMatchObject({ ok: false, reason: 'invalid_payload' })
        expect(parseDrManifestRosterSetting(setting.key, '[]')).toMatchObject({
            ok: false,
            reason: 'invalid_payload',
        })
        const payload = JSON.parse(setting.value) as Record<string, unknown>
        expect(
            parseDrManifestRosterSetting(
                setting.key,
                JSON.stringify({ ...payload, schemaVersion: 2 })
            )
        ).toMatchObject({ ok: false, reason: 'wrong_schema' })
        expect(
            parseDrManifestRosterSetting(
                setting.key,
                JSON.stringify({ ...payload, manifestHash: 'bad' })
            )
        ).toMatchObject({ ok: false, reason: 'invalid_payload' })
        expect(
            parseDrManifestRosterSetting(
                setting.key,
                'x'.repeat(DR_MANIFEST_ROSTER_MAX_PAYLOAD_BYTES + 1)
            )
        ).toMatchObject({ ok: false, reason: 'oversized' })
        expect(() =>
            encodeDrManifestRosterSetting({
                snapshotId: 'snap-1',
                manifestHash: 'e'.repeat(64),
                signature: 'sig',
                signerKeyId: 'signer-1',
                manifest: { body: {}, pad: 'x'.repeat(70_000) },
            })
        ).toThrow(/exceeds the size bound/)
        expect(
            verifyDrManifestRosterSetting({
                key: setting.key,
                value: JSON.stringify({ ...payload, manifest: {} }),
                now: NOW,
            })
        ).toMatchObject({ ok: false, reason: 'malformed_manifest' })
    })

    it('rejects invalid clock and clock skew inputs with typed failures', () => {
        const setting = encodedSetting()
        const cases: { readonly label: string; readonly skew: number }[] = [
            { label: 'NaN', skew: Number.NaN },
            { label: 'Infinity', skew: Number.POSITIVE_INFINITY },
            { label: '-Infinity', skew: Number.NEGATIVE_INFINITY },
            { label: 'negative', skew: -1 },
            {
                label: 'over bound',
                skew: DR_MANIFEST_ROSTER_MAX_CLOCK_SKEW_MS + 1,
            },
        ]
        for (const { skew } of cases) {
            expect(
                verifyDrManifestRosterSetting({
                    key: setting.key,
                    value: setting.value,
                    now: NOW,
                    clockSkewMs: skew,
                })
            ).toMatchObject({ ok: false, reason: 'invalid_clock_skew' })
        }
        expect(
            verifyDrManifestRosterSetting({
                key: setting.key,
                value: setting.value,
                now: NOW,
                clockSkewMs: 'bad' as never,
            })
        ).toMatchObject({ ok: false, reason: 'invalid_clock_skew' })
        expect(
            verifyDrManifestRosterSetting({
                key: setting.key,
                value: setting.value,
                now: NOW,
                clockSkewMs: DR_MANIFEST_ROSTER_MAX_CLOCK_SKEW_MS,
            }).ok
        ).toBe(true)

        expect(
            verifyDrManifestRosterSetting({
                key: setting.key,
                value: setting.value,
                now: new Date(Number.NaN),
            })
        ).toMatchObject({ ok: false, reason: 'malformed_manifest' })
        expect(
            verifyDrManifestRosterSetting({
                key: setting.key,
                value: setting.value,
                now: 'not-a-date',
            })
        ).toMatchObject({ ok: false, reason: 'malformed_manifest' })
        expect(
            verifyDrManifestRosterSetting({
                key: setting.key,
                value: setting.value,
                now: 12345 as never,
            })
        ).toMatchObject({ ok: false, reason: 'malformed_manifest' })
    })

    it('enforces exact expiry boundaries and skew limits', () => {
        const expiring = encodedSetting(
            signedManifest({ expiresAt: '2026-12-22T13:00:00.000Z' })
        )
        expect(
            verifyDrManifestRosterSetting({
                key: expiring.key,
                value: expiring.value,
                now: '2026-12-22T13:00:00.000Z',
            }).ok
        ).toBe(true)
        expect(
            verifyDrManifestRosterSetting({
                key: expiring.key,
                value: expiring.value,
                now: '2026-12-22T13:00:00.001Z',
            })
        ).toMatchObject({ ok: false, reason: 'expired' })
        expect(
            verifyDrManifestRosterSetting({
                key: expiring.key,
                value: expiring.value,
                now: '2026-12-22T13:00:05.000Z',
                clockSkewMs: 5000,
            }).ok
        ).toBe(true)
        expect(
            verifyDrManifestRosterSetting({
                key: expiring.key,
                value: expiring.value,
                now: '2026-12-22T13:00:05.001Z',
                clockSkewMs: 5000,
            })
        ).toMatchObject({ ok: false, reason: 'expired' })

        const expired = encodedSetting(
            signedManifest({ expiresAt: '2026-12-22T12:01:00.000Z' })
        )
        expect(
            verifyDrManifestRosterSetting({
                key: expired.key,
                value: expired.value,
                now: '2026-12-22T12:02:00.000Z',
                clockSkewMs: 24 * 60 * 60 * 1000,
            })
        ).toMatchObject({ ok: false, reason: 'invalid_clock_skew' })
        expect(
            verifyDrManifestRosterSetting({
                key: expired.key,
                value: expired.value,
                now: '2026-12-22T12:02:00.000Z',
                clockSkewMs: Number.MAX_SAFE_INTEGER,
            })
        ).toMatchObject({ ok: false, reason: 'invalid_clock_skew' })
    })

    it('rejects malformed expiry and future createdAt beyond skew', () => {
        for (const expiresAt of ['', '   ', 'not-a-date']) {
            const malformed = encodedSetting(signedManifest({ expiresAt }))
            expect(
                verifyDrManifestRosterSetting({
                    key: malformed.key,
                    value: malformed.value,
                    now: NOW,
                })
            ).toMatchObject({ ok: false, reason: 'malformed_manifest' })
        }
        for (const expiresAt of [NOW, '2026-12-22T11:59:00.000Z']) {
            const notAfter = encodedSetting(signedManifest({ expiresAt }))
            expect(
                verifyDrManifestRosterSetting({
                    key: notAfter.key,
                    value: notAfter.value,
                    now: NOW,
                })
            ).toMatchObject({ ok: false, reason: 'malformed_manifest' })
        }

        const future = encodedSetting(
            signedManifest({ createdAt: '2026-12-22T12:05:00.000Z' })
        )
        expect(
            verifyDrManifestRosterSetting({
                key: future.key,
                value: future.value,
                now: NOW,
            })
        ).toMatchObject({ ok: false, reason: 'not_yet_valid' })
        expect(
            verifyDrManifestRosterSetting({
                key: future.key,
                value: future.value,
                now: NOW,
                clockSkewMs: 5 * 60 * 1000 - 1,
            })
        ).toMatchObject({ ok: false, reason: 'not_yet_valid' })
        expect(
            verifyDrManifestRosterSetting({
                key: future.key,
                value: future.value,
                now: NOW,
                clockSkewMs: 5 * 60 * 1000,
            }).ok
        ).toBe(true)
    })
})
