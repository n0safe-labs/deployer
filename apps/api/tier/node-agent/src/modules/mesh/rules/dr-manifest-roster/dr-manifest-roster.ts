import { createPublicKey, verify } from 'node:crypto'

import { canonicalJson } from '@deployer/shared-utils/canonical-json'
import { sha256Hex } from '@deployer/shared-utils/hash-node'

/**
 * Signed DR manifest roster setting (`I07 F3`).
 *
 * The fleet publishes a signed snapshot manifest under the replicated roster
 * setting key `dr.manifest.<snapshotId>`. A node that later restores from the
 * roster parses and verifies the same payload before trusting the shards:
 *
 *   - key must start with `dr.manifest.` and carry a bounded snapshot id;
 *   - value is canonical JSON with `schemaVersion: 1`, `snapshotId`,
 *     `manifestHash`, `signature`, `signerKeyId` and the signed manifest;
 *   - payload size is bounded before `JSON.parse` so a hostile roster value
 *     cannot allocate unbounded memory;
 *   - the manifest body hashes to `manifestHash`, the Ed25519 signature
 *     verifies under the embedded (or supplied) signer key, the key id is
 *     derived from that public key, and an expired manifest is refused.
 *
 * The primary integration must add the `dr.` prefix with a capability to
 * `REPLICATED_KEYS` in `../replicated-setting/replicated-setting.ts`
 * (e.g. `{ prefix: 'dr.', capability: 'settings:dr' }`). This module does not
 * edit that allowlist.
 */

export const DR_MANIFEST_SETTING_PREFIX = 'dr.manifest.' as const
export const DR_MANIFEST_ROSTER_SCHEMA_VERSION = 1 as const
export const DR_MANIFEST_ROSTER_MAX_PAYLOAD_BYTES = 64 * 1024
export const DR_MANIFEST_ROSTER_MAX_CLOCK_SKEW_MS = 5 * 60 * 1000

const HEX64 = /^[0-9a-f]{64}$/
const MAX_SNAPSHOT_ID_LENGTH = 200

export type DrManifestRosterPayload = {
    readonly schemaVersion: typeof DR_MANIFEST_ROSTER_SCHEMA_VERSION
    readonly snapshotId: string
    readonly manifestHash: string
    readonly signature: string
    readonly signerKeyId: string
    readonly manifest: Record<string, unknown>
}

export type DrManifestRosterEncodeInput = {
    readonly snapshotId: string
    readonly manifestHash: string
    readonly signature: string
    readonly signerKeyId: string
    readonly manifest: Record<string, unknown>
}

function isRecord(value: unknown): value is Record<string, unknown> {
    return value !== null && typeof value === 'object' && !Array.isArray(value)
}

function isHex64(value: unknown): value is string {
    return typeof value === 'string' && HEX64.test(value)
}

function isNonEmptyString(value: unknown, maxLength: number): value is string {
    return (
        typeof value === 'string' &&
        value.length >= 1 &&
        value.length <= maxLength
    )
}

function isValidSnapshotId(value: string): boolean {
    return (
        value.length >= 1 &&
        value.length <= MAX_SNAPSHOT_ID_LENGTH &&
        !/\s/.test(value)
    )
}

export function drManifestSettingKey(snapshotId: string): string {
    if (!isValidSnapshotId(snapshotId)) {
        throw new Error(
            'DR manifest snapshotId must be a 1..200 character non-whitespace string'
        )
    }
    return `${DR_MANIFEST_SETTING_PREFIX}${snapshotId}`
}

export function isDrManifestSettingKey(key: string): boolean {
    if (typeof key !== 'string') return false
    if (!key.startsWith(DR_MANIFEST_SETTING_PREFIX)) return false
    const snapshotId = key.slice(DR_MANIFEST_SETTING_PREFIX.length)
    return isValidSnapshotId(snapshotId)
}

export function keyIdOfPublicKey(publicKeyPem: string): string {
    const key = createPublicKey(publicKeyPem)
    const der = key.export({ type: 'spki', format: 'der' })
    return sha256Hex(new Uint8Array(der))
}

export function encodeDrManifestRosterSetting(
    input: DrManifestRosterEncodeInput
): { readonly key: string; readonly value: string } {
    const key = drManifestSettingKey(input.snapshotId)
    if (!isHex64(input.manifestHash)) {
        throw new Error(
            'DR manifest roster manifestHash must be 64 lowercase hex characters'
        )
    }
    if (!isNonEmptyString(input.signature, 2048)) {
        throw new Error('DR manifest roster signature is required')
    }
    if (!isNonEmptyString(input.signerKeyId, 200)) {
        throw new Error('DR manifest roster signerKeyId is required')
    }
    if (!isRecord(input.manifest)) {
        throw new Error('DR manifest roster manifest must be an object')
    }
    const payload: DrManifestRosterPayload = {
        schemaVersion: DR_MANIFEST_ROSTER_SCHEMA_VERSION,
        snapshotId: input.snapshotId,
        manifestHash: input.manifestHash,
        signature: input.signature,
        signerKeyId: input.signerKeyId,
        manifest: input.manifest,
    }
    const value = canonicalJson(payload)
    if (
        Buffer.byteLength(value, 'utf8') > DR_MANIFEST_ROSTER_MAX_PAYLOAD_BYTES
    ) {
        throw new Error('DR manifest roster payload exceeds the size bound')
    }
    return { key, value }
}

export type DrManifestRosterParseFailureReason =
    | 'invalid_key'
    | 'oversized'
    | 'invalid_payload'
    | 'wrong_schema'
    | 'snapshot_mismatch'

export type DrManifestRosterParseResult =
    | {
          readonly ok: true
          readonly key: string
          readonly snapshotId: string
          readonly payload: DrManifestRosterPayload
      }
    | {
          readonly ok: false
          readonly reason: DrManifestRosterParseFailureReason
          readonly detail: string
      }

export function parseDrManifestRosterSetting(
    key: string,
    value: string
): DrManifestRosterParseResult {
    if (!isDrManifestSettingKey(key)) {
        return {
            ok: false,
            reason: 'invalid_key',
            detail: 'DR manifest roster key must start with dr.manifest. and name a bounded snapshot id.',
        }
    }
    if (typeof value !== 'string') {
        return {
            ok: false,
            reason: 'invalid_payload',
            detail: 'DR manifest roster value must be a JSON string.',
        }
    }
    if (
        Buffer.byteLength(value, 'utf8') > DR_MANIFEST_ROSTER_MAX_PAYLOAD_BYTES
    ) {
        return {
            ok: false,
            reason: 'oversized',
            detail: 'DR manifest roster payload exceeds the size bound.',
        }
    }
    let parsed: unknown
    try {
        parsed = JSON.parse(value)
    } catch {
        return {
            ok: false,
            reason: 'invalid_payload',
            detail: 'DR manifest roster payload is not valid JSON.',
        }
    }
    if (!isRecord(parsed)) {
        return {
            ok: false,
            reason: 'invalid_payload',
            detail: 'DR manifest roster payload must be an object.',
        }
    }
    if (parsed.schemaVersion !== DR_MANIFEST_ROSTER_SCHEMA_VERSION) {
        return {
            ok: false,
            reason: 'wrong_schema',
            detail: 'DR manifest roster schemaVersion is unsupported.',
        }
    }
    const snapshotId = key.slice(DR_MANIFEST_SETTING_PREFIX.length)
    if (parsed.snapshotId !== snapshotId) {
        return {
            ok: false,
            reason: 'snapshot_mismatch',
            detail: 'DR manifest roster payload snapshotId does not match the setting key.',
        }
    }
    if (
        !isHex64(parsed.manifestHash) ||
        !isNonEmptyString(parsed.signature, 2048) ||
        !isNonEmptyString(parsed.signerKeyId, 200) ||
        !isRecord(parsed.manifest)
    ) {
        return {
            ok: false,
            reason: 'invalid_payload',
            detail: 'DR manifest roster payload is missing manifestHash, signature, signerKeyId or manifest.',
        }
    }
    return {
        ok: true,
        key,
        snapshotId,
        payload: {
            schemaVersion: DR_MANIFEST_ROSTER_SCHEMA_VERSION,
            snapshotId,
            manifestHash: parsed.manifestHash,
            signature: parsed.signature,
            signerKeyId: parsed.signerKeyId,
            manifest: parsed.manifest,
        },
    }
}

export type DrManifestRosterVerifyFailureReason =
    | DrManifestRosterParseFailureReason
    | 'manifest_mismatch'
    | 'malformed_manifest'
    | 'hash_mismatch'
    | 'wrong_signer'
    | 'bad_signature'
    | 'expired'
    | 'not_yet_valid'
    | 'invalid_clock_skew'

export type DrManifestRosterVerifyResult =
    | {
          readonly ok: true
          readonly key: string
          readonly snapshotId: string
          readonly manifestHash: string
          readonly expiresAt: string | null
          readonly payload: DrManifestRosterPayload
      }
    | {
          readonly ok: false
          readonly reason: DrManifestRosterVerifyFailureReason
          readonly detail: string
      }

function parseManifestBodyFields(manifest: Record<string, unknown>): {
    readonly snapshotId: string
    readonly createdAt: string
    readonly expiresAt: string | null
} | null {
    const body = manifest.body
    if (!isRecord(body)) return null
    if (!isNonEmptyString(body.snapshotId, MAX_SNAPSHOT_ID_LENGTH)) return null
    if (
        typeof body.createdAt !== 'string' ||
        !Number.isFinite(Date.parse(body.createdAt))
    ) {
        return null
    }
    if (!Array.isArray(body.shards)) return null
    if (body.expiresAt !== undefined) {
        if (
            typeof body.expiresAt !== 'string' ||
            !Number.isFinite(Date.parse(body.expiresAt))
        ) {
            return null
        }
        return {
            snapshotId: body.snapshotId,
            createdAt: body.createdAt,
            expiresAt: body.expiresAt,
        }
    }
    return {
        snapshotId: body.snapshotId,
        createdAt: body.createdAt,
        expiresAt: null,
    }
}

export function verifyDrManifestRosterSetting(input: {
    readonly key: string
    readonly value: string
    readonly now?: Date | string
    readonly publicKeyPem?: string
    readonly expectedKeyId?: string
    readonly clockSkewMs?: number
}): DrManifestRosterVerifyResult {
    const parsed = parseDrManifestRosterSetting(input.key, input.value)
    if (!parsed.ok) return parsed
    const { payload } = parsed
    const manifest = payload.manifest
    if (
        !isHex64(manifest.manifestHash) ||
        !isNonEmptyString(manifest.signature, 2048) ||
        !isNonEmptyString(manifest.signerKeyId, 200) ||
        !isNonEmptyString(manifest.signerPublicKey, 4096) ||
        !isRecord(manifest.body)
    ) {
        return {
            ok: false,
            reason: 'malformed_manifest',
            detail: 'Signed manifest in roster payload is malformed.',
        }
    }
    if (
        payload.manifestHash !== manifest.manifestHash ||
        payload.signature !== manifest.signature ||
        payload.signerKeyId !== manifest.signerKeyId
    ) {
        return {
            ok: false,
            reason: 'manifest_mismatch',
            detail: 'Roster payload fields do not match the embedded signed manifest.',
        }
    }
    const bodyFields = parseManifestBodyFields(manifest)
    if (bodyFields === null) {
        return {
            ok: false,
            reason: 'malformed_manifest',
            detail: 'Signed manifest body is malformed.',
        }
    }
    if (bodyFields.snapshotId !== parsed.snapshotId) {
        return {
            ok: false,
            reason: 'manifest_mismatch',
            detail: 'Signed manifest snapshotId does not match the roster setting snapshot.',
        }
    }
    const canonicalBody = canonicalJson(manifest.body)
    const computedHash = sha256Hex(canonicalBody)
    if (computedHash !== payload.manifestHash) {
        return {
            ok: false,
            reason: 'hash_mismatch',
            detail: 'Signed manifest body does not match manifestHash.',
        }
    }
    const publicKeyPem = input.publicKeyPem ?? manifest.signerPublicKey
    let derivedKeyId: string
    try {
        derivedKeyId = keyIdOfPublicKey(publicKeyPem)
    } catch {
        return {
            ok: false,
            reason: 'wrong_signer',
            detail: 'Roster manifest signer public key is not a valid PEM key.',
        }
    }
    if (
        derivedKeyId !== payload.signerKeyId ||
        (input.expectedKeyId !== undefined &&
            input.expectedKeyId !== derivedKeyId)
    ) {
        return {
            ok: false,
            reason: 'wrong_signer',
            detail: 'Roster manifest signer key id does not match the signer public key.',
        }
    }
    let signatureOk: boolean
    try {
        signatureOk = verify(
            null,
            Buffer.from(canonicalBody, 'utf8'),
            createPublicKey(publicKeyPem),
            Buffer.from(payload.signature, 'base64url')
        )
    } catch {
        signatureOk = false
    }
    if (!signatureOk) {
        return {
            ok: false,
            reason: 'bad_signature',
            detail: 'Roster manifest Ed25519 signature does not verify.',
        }
    }
    const createdMs = Date.parse(bodyFields.createdAt)
    if (
        bodyFields.expiresAt !== null &&
        Date.parse(bodyFields.expiresAt) <= createdMs
    ) {
        return {
            ok: false,
            reason: 'malformed_manifest',
            detail: 'Signed manifest expiresAt must be after createdAt.',
        }
    }
    const nowMs =
        input.now === undefined
            ? Date.now()
            : input.now instanceof Date
              ? input.now.getTime()
              : typeof input.now === 'string'
                ? Date.parse(input.now)
                : Number.NaN
    if (!Number.isFinite(nowMs)) {
        return {
            ok: false,
            reason: 'malformed_manifest',
            detail: 'Verification clock is not a valid date.',
        }
    }
    const rawSkew = input.clockSkewMs ?? 0
    if (
        typeof rawSkew !== 'number' ||
        !Number.isFinite(rawSkew) ||
        rawSkew < 0 ||
        rawSkew > DR_MANIFEST_ROSTER_MAX_CLOCK_SKEW_MS
    ) {
        return {
            ok: false,
            reason: 'invalid_clock_skew',
            detail: `clockSkewMs must be a finite number in 0..${String(DR_MANIFEST_ROSTER_MAX_CLOCK_SKEW_MS)}.`,
        }
    }
    const skew = rawSkew
    if (createdMs > nowMs + skew) {
        return {
            ok: false,
            reason: 'not_yet_valid',
            detail: 'Signed manifest createdAt is in the future.',
        }
    }
    if (bodyFields.expiresAt !== null) {
        if (nowMs > Date.parse(bodyFields.expiresAt) + skew) {
            return {
                ok: false,
                reason: 'expired',
                detail: 'Roster manifest has expired.',
            }
        }
    }
    return {
        ok: true,
        key: parsed.key,
        snapshotId: parsed.snapshotId,
        manifestHash: computedHash,
        expiresAt: bodyFields.expiresAt,
        payload,
    }
}
