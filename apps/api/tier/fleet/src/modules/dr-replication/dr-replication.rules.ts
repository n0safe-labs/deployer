import {
    createPrivateKey,
    createPublicKey,
    randomBytes,
    sign,
    verify,
} from 'node:crypto'

import { canonicalJson } from '@deployer/shared-utils/canonical-json'
import { sha256Hex } from '@deployer/shared-utils/hash-node'

/**
 * Pure DR replication rules.
 *
 * No Effect, no repository, no network: Shamir secret sharing over GF(256)
 * (AES polynomial 0x11b), signed snapshot manifests, deterministic shard
 * placement, signed restore attestations and fresh-node restore plans.
 * Services translate thrown validation errors and `ok: false` verdicts into
 * typed domain errors; these rules never log secret material.
 */

const HEX64_PATTERN = /^[0-9a-f]{64}$/

export function isHex64(value: unknown): value is string {
    return typeof value === 'string' && HEX64_PATTERN.test(value)
}

export function checksumHex(bytes: Uint8Array): string {
    return sha256Hex(bytes)
}

export function verifyBytesChecksum(
    bytes: Uint8Array,
    expectedChecksum: string
): boolean {
    return isHex64(expectedChecksum) && checksumHex(bytes) === expectedChecksum
}

function isRecord(value: unknown): value is Record<string, unknown> {
    return value !== null && typeof value === 'object' && !Array.isArray(value)
}

function requireRecord(value: unknown, label: string): Record<string, unknown> {
    if (!isRecord(value)) throw new Error(`${label} must be an object`)
    return value
}

function requireString(value: unknown, label: string, maxLength = 200): string {
    if (
        typeof value !== 'string' ||
        value.length === 0 ||
        value.length > maxLength
    ) {
        throw new Error(`${label} must be a 1..${String(maxLength)} string`)
    }
    return value
}

function requireNonNegativeInt(value: unknown, label: string): number {
    if (typeof value !== 'number' || !Number.isInteger(value) || value < 0) {
        throw new Error(`${label} must be a non-negative integer`)
    }
    return value
}

function requireDateString(value: unknown, label: string): string {
    if (typeof value !== 'string' || value.length === 0) {
        throw new Error(`${label} must be an ISO date string`)
    }
    if (!Number.isFinite(Date.parse(value))) {
        throw new Error(`${label} must be a valid ISO date string`)
    }
    return value
}

function toBytes(input: string | Uint8Array): Buffer {
    return typeof input === 'string'
        ? Buffer.from(input, 'utf8')
        : Buffer.from(input)
}

/* -------------------------------------------------------------------------- */
/* Shamir secret sharing over GF(256)                                          */
/* -------------------------------------------------------------------------- */

export type ShamirShare = {
    readonly index: number
    readonly value: Uint8Array
}

export type SplitSecretOptions = {
    /** Injectable random source for deterministic vectors; defaults to node crypto. */
    readonly random?: (length: number) => Uint8Array
    /** Optional explicit share indexes (0..254); defaults to 0..totalShares-1. */
    readonly shareIndexes?: readonly number[]
}

function gfMul(a: number, b: number): number {
    let x = a & 0xff
    let y = b & 0xff
    let result = 0
    for (let bit = 0; bit < 8; bit += 1) {
        if ((y & 1) !== 0) result ^= x
        const high = x & 0x80
        x = (x << 1) & 0xff
        if (high !== 0) x ^= 0x1b
        y >>= 1
    }
    return result & 0xff
}

function gfPow(base: number, exponent: number): number {
    let result = 1
    let factor = base & 0xff
    let power = exponent
    while (power > 0) {
        if ((power & 1) !== 0) result = gfMul(result, factor)
        factor = gfMul(factor, factor)
        power >>= 1
    }
    return result
}

function gfInv(value: number): number {
    if ((value & 0xff) === 0) {
        throw new Error('GF(256) inverse of zero is undefined')
    }
    return gfPow(value, 254)
}

function validateShareIndex(index: unknown): number {
    if (
        typeof index !== 'number' ||
        !Number.isInteger(index) ||
        index < 0 ||
        index > 254
    ) {
        throw new Error('Shamir share index must be an integer in 0..254')
    }
    return index
}

function validateThresholdAndShares(
    threshold: number,
    totalShares: number
): void {
    if (!Number.isInteger(threshold) || threshold < 2 || threshold > 255) {
        throw new Error('Shamir threshold must be an integer in 2..255')
    }
    if (
        !Number.isInteger(totalShares) ||
        totalShares < threshold ||
        totalShares > 255
    ) {
        throw new Error(
            'Shamir totalShares must be an integer >= threshold and <= 255'
        )
    }
}

export function shareChecksum(share: ShamirShare): string {
    return checksumHex(share.value)
}

export function verifyShareChecksum(
    share: ShamirShare,
    expectedChecksum: string
): boolean {
    return verifyBytesChecksum(share.value, expectedChecksum)
}

export function splitSecret(
    secret: Uint8Array,
    threshold: number,
    totalShares: number,
    options: SplitSecretOptions = {}
): ShamirShare[] {
    validateThresholdAndShares(threshold, totalShares)
    if (!(secret instanceof Uint8Array) || secret.length === 0) {
        throw new Error('Secret must be a non-empty byte array')
    }
    const indexes =
        options.shareIndexes === undefined
            ? Array.from({ length: totalShares }, (_, index) => index)
            : [...options.shareIndexes]
    if (indexes.length !== totalShares) {
        throw new Error('shareIndexes length must equal totalShares')
    }
    const seen = new Set<number>()
    for (const index of indexes) {
        validateShareIndex(index)
        if (seen.has(index)) {
            throw new Error('Shamir share indexes must be unique')
        }
        seen.add(index)
    }
    const random =
        options.random ??
        ((length: number): Uint8Array => new Uint8Array(randomBytes(length)))
    const coefficientBytes = random((threshold - 1) * secret.length)
    if (coefficientBytes.length !== (threshold - 1) * secret.length) {
        throw new Error('random source returned the wrong number of bytes')
    }

    return indexes.map((shareIndex) => {
        const x = shareIndex + 1
        const value = new Uint8Array(secret.length)
        for (let byte = 0; byte < secret.length; byte += 1) {
            let accumulator = 0
            for (let degree = threshold - 1; degree >= 1; degree -= 1) {
                const coefficient =
                    coefficientBytes[(degree - 1) * secret.length + byte] ?? 0
                accumulator = gfMul(accumulator, x) ^ coefficient
            }
            accumulator = gfMul(accumulator, x) ^ (secret[byte] ?? 0)
            value[byte] = accumulator
        }
        return { index: shareIndex, value }
    })
}

export function combineShares(
    inputShares: readonly ShamirShare[],
    threshold: number
): Uint8Array {
    if (!Number.isInteger(threshold) || threshold < 2 || threshold > 255) {
        throw new Error('Shamir threshold must be an integer in 2..255')
    }
    if (inputShares.length < threshold) {
        throw new Error(
            `Need at least ${String(threshold)} shares to combine, got ${String(inputShares.length)}`
        )
    }
    const shares = inputShares.slice(0, threshold)
    const length = shares[0]?.value.length ?? 0
    if (length === 0) {
        throw new Error('Shamir shares must carry a non-empty value')
    }
    const seen = new Set<number>()
    for (const share of shares) {
        validateShareIndex(share.index)
        if (seen.has(share.index)) {
            throw new Error('Shamir share indexes must be unique')
        }
        seen.add(share.index)
        if (
            !(share.value instanceof Uint8Array) ||
            share.value.length !== length
        ) {
            throw new Error('Shamir shares must have equal non-zero length')
        }
    }

    const secret = new Uint8Array(length)
    for (let targetByte = 0; targetByte < length; targetByte += 1) {
        let accumulator = 0
        for (let i = 0; i < shares.length; i += 1) {
            const share = shares[i]
            if (share === undefined) continue
            const xi = share.index + 1
            let numerator = 1
            let denominator = 1
            for (let j = 0; j < shares.length; j += 1) {
                if (i === j) continue
                const other = shares[j]
                if (other === undefined) continue
                const xj = other.index + 1
                numerator = gfMul(numerator, xj)
                denominator = gfMul(denominator, xi ^ xj)
            }
            const coefficient = gfMul(numerator, gfInv(denominator))
            accumulator ^= gfMul(share.value[targetByte] ?? 0, coefficient)
        }
        secret[targetByte] = accumulator
    }
    return secret
}

/* -------------------------------------------------------------------------- */
/* Ed25519 + canonical JSON                                                    */
/* -------------------------------------------------------------------------- */

export function signEd25519(
    privateKeyPem: string,
    message: string | Uint8Array
): string {
    return sign(
        null,
        toBytes(message),
        createPrivateKey(privateKeyPem)
    ).toString('base64url')
}

export function verifyEd25519(
    publicKeyPem: string,
    message: string | Uint8Array,
    signature: string
): boolean {
    if (typeof signature !== 'string' || signature.length === 0) return false
    try {
        return verify(
            null,
            toBytes(message),
            createPublicKey(publicKeyPem),
            Buffer.from(signature, 'base64url')
        )
    } catch {
        return false
    }
}

export function publicKeyKeyId(publicKeyPem: string): string {
    const key = createPublicKey(publicKeyPem)
    const der = key.export({ type: 'spki', format: 'der' })
    return checksumHex(new Uint8Array(der))
}

/* -------------------------------------------------------------------------- */
/* Signed snapshot manifest                                                    */
/* -------------------------------------------------------------------------- */

export type DrManifestShardDescriptor = {
    readonly shardIndex: number
    readonly totalShards: number
    readonly checksum: string
    readonly sizeBytes: number
    readonly path?: string
}

export type DrManifestEncryption = {
    readonly algorithm: string
    readonly keyId: string
    readonly metadata?: Readonly<Record<string, string>>
}

export type DrManifestBody = {
    readonly snapshotId: string
    readonly sourceNodeId: string
    readonly createdAt: string
    readonly expiresAt?: string
    readonly encryption: DrManifestEncryption
    readonly shards: readonly DrManifestShardDescriptor[]
}

export type SignedDrManifest = {
    readonly body: DrManifestBody
    readonly manifestHash: string
    readonly signature: string
    readonly signerKeyId: string
    readonly signerPublicKey: string
}

function parseManifestShardDescriptor(
    input: unknown
): DrManifestShardDescriptor {
    const record = requireRecord(input, 'manifest shard descriptor')
    const shardIndex = requireNonNegativeInt(record.shardIndex, 'shardIndex')
    const totalShards = requireNonNegativeInt(record.totalShards, 'totalShards')
    if (totalShards < 1 || totalShards > 255) {
        throw new Error('totalShards must be in 1..255')
    }
    if (shardIndex >= totalShards) {
        throw new Error('shardIndex must be < totalShards')
    }
    if (!isHex64(record.checksum)) {
        throw new Error('shard checksum must be 64 lowercase hex characters')
    }
    const sizeBytes = requireNonNegativeInt(record.sizeBytes, 'sizeBytes')
    if (record.path !== undefined) {
        const path = requireString(record.path, 'shard path', 1024)
        return {
            shardIndex,
            totalShards,
            checksum: record.checksum,
            sizeBytes,
            path,
        }
    }
    return {
        shardIndex,
        totalShards,
        checksum: record.checksum,
        sizeBytes,
    }
}

function parseManifestEncryption(input: unknown): DrManifestEncryption {
    const record = requireRecord(input, 'manifest encryption')
    const algorithm = requireString(
        record.algorithm,
        'encryption.algorithm',
        64
    )
    const keyId = requireString(record.keyId, 'encryption.keyId', 200)
    if (record.metadata === undefined) return { algorithm, keyId }
    const metadataRecord = requireRecord(record.metadata, 'encryption.metadata')
    const metadata: Record<string, string> = {}
    for (const [key, value] of Object.entries(metadataRecord)) {
        metadata[key] = requireString(value, `encryption.metadata.${key}`, 500)
    }
    return { algorithm, keyId, metadata }
}

export function parseDrManifestBody(input: unknown): DrManifestBody {
    const record = requireRecord(input, 'manifest body')
    const snapshotId = requireString(record.snapshotId, 'snapshotId')
    const sourceNodeId = requireString(record.sourceNodeId, 'sourceNodeId')
    const createdAt = requireDateString(record.createdAt, 'createdAt')
    const encryption = parseManifestEncryption(record.encryption)
    if (!Array.isArray(record.shards) || record.shards.length === 0) {
        throw new Error('manifest shards must be a non-empty array')
    }
    const seen = new Set<number>()
    let totalShards: number | null = null
    const shards = record.shards.map((entry) => {
        const descriptor = parseManifestShardDescriptor(entry)
        totalShards ??= descriptor.totalShards
        if (descriptor.totalShards !== totalShards) {
            throw new Error('manifest shards must share one totalShards value')
        }
        if (seen.has(descriptor.shardIndex)) {
            throw new Error('manifest shard indexes must be unique')
        }
        seen.add(descriptor.shardIndex)
        return descriptor
    })
    const base = {
        snapshotId,
        sourceNodeId,
        createdAt,
        encryption,
        shards,
    }
    if (record.expiresAt === undefined) return base
    const expiresAt = requireDateString(record.expiresAt, 'expiresAt')
    return { ...base, expiresAt }
}

export function canonicalDrManifestBody(body: DrManifestBody): string {
    return canonicalJson(parseDrManifestBody(body))
}

export function drManifestHash(body: DrManifestBody): string {
    return sha256Hex(canonicalDrManifestBody(body))
}

export function parseSignedDrManifest(input: unknown): SignedDrManifest {
    const record = requireRecord(input, 'signed manifest')
    const body = parseDrManifestBody(record.body)
    if (!isHex64(record.manifestHash)) {
        throw new Error('manifestHash must be 64 lowercase hex characters')
    }
    const signature = requireString(record.signature, 'signature', 2048)
    const signerKeyId = requireString(record.signerKeyId, 'signerKeyId', 200)
    const signerPublicKey = requireString(
        record.signerPublicKey,
        'signerPublicKey',
        4096
    )
    return {
        body,
        manifestHash: record.manifestHash,
        signature,
        signerKeyId,
        signerPublicKey,
    }
}

export function buildSignedDrManifest(
    bodyInput: DrManifestBody,
    privateKeyPem: string,
    publicKeyPem: string
): SignedDrManifest {
    const body = parseDrManifestBody(bodyInput)
    const payload = canonicalJson(body)
    const manifestHash = sha256Hex(payload)
    const signature = signEd25519(privateKeyPem, payload)
    const signerKeyId = publicKeyKeyId(publicKeyPem)
    return {
        body,
        manifestHash,
        signature,
        signerKeyId,
        signerPublicKey: publicKeyPem,
    }
}

export type DrManifestVerification =
    | {
          readonly ok: true
          readonly manifestHash: string
          readonly signerKeyId: string
      }
    | {
          readonly ok: false
          readonly reason:
              | 'malformed'
              | 'hash_mismatch'
              | 'wrong_signer'
              | 'bad_signature'
              | 'expired'
              | 'not_yet_valid'
          readonly detail: string
      }

export type VerifySignedManifestOptions = {
    readonly now: Date | string
    readonly expectedKeyId?: string
    readonly expectedManifestHash?: string
    readonly maxAgeMs?: number
    readonly clockSkewMs?: number
    readonly publicKeyPem?: string
}

export function verifySignedDrManifest(
    input: unknown,
    options: VerifySignedManifestOptions
): DrManifestVerification {
    let manifest: SignedDrManifest
    try {
        manifest = parseSignedDrManifest(input)
    } catch (error) {
        return {
            ok: false,
            reason: 'malformed',
            detail:
                error instanceof Error ? error.message : 'Malformed manifest',
        }
    }
    const payload = canonicalJson(manifest.body)
    const computedHash = sha256Hex(payload)
    if (computedHash !== manifest.manifestHash) {
        return {
            ok: false,
            reason: 'hash_mismatch',
            detail: 'Manifest body does not match its declared manifestHash.',
        }
    }
    if (
        options.expectedManifestHash !== undefined &&
        options.expectedManifestHash !== computedHash
    ) {
        return {
            ok: false,
            reason: 'hash_mismatch',
            detail: 'Manifest hash does not match the expected hash.',
        }
    }
    const publicKeyPem = options.publicKeyPem ?? manifest.signerPublicKey
    let derivedKeyId: string
    try {
        derivedKeyId = publicKeyKeyId(publicKeyPem)
    } catch {
        return {
            ok: false,
            reason: 'wrong_signer',
            detail: 'Signer public key is not a valid Ed25519 PEM key.',
        }
    }
    if (
        derivedKeyId !== manifest.signerKeyId ||
        (options.expectedKeyId !== undefined &&
            options.expectedKeyId !== derivedKeyId)
    ) {
        return {
            ok: false,
            reason: 'wrong_signer',
            detail: 'Manifest signer key id does not match the signer public key.',
        }
    }
    if (!verifyEd25519(publicKeyPem, payload, manifest.signature)) {
        return {
            ok: false,
            reason: 'bad_signature',
            detail: 'Manifest signature does not verify.',
        }
    }
    const nowMs =
        options.now instanceof Date
            ? options.now.getTime()
            : Date.parse(options.now)
    if (!Number.isFinite(nowMs)) {
        return {
            ok: false,
            reason: 'malformed',
            detail: 'Verification clock is not a valid date.',
        }
    }
    const skew = Math.max(0, options.clockSkewMs ?? 0)
    const createdMs = Date.parse(manifest.body.createdAt)
    if (createdMs > nowMs + skew) {
        return {
            ok: false,
            reason: 'not_yet_valid',
            detail: 'Manifest createdAt is in the future.',
        }
    }
    if (
        options.maxAgeMs !== undefined &&
        nowMs - createdMs > options.maxAgeMs
    ) {
        return {
            ok: false,
            reason: 'expired',
            detail: 'Manifest is older than the allowed maximum age.',
        }
    }
    if (manifest.body.expiresAt !== undefined) {
        const expiresMs = Date.parse(manifest.body.expiresAt)
        if (nowMs > expiresMs + skew) {
            return {
                ok: false,
                reason: 'expired',
                detail: 'Manifest has expired.',
            }
        }
    }
    return {
        ok: true,
        manifestHash: computedHash,
        signerKeyId: derivedKeyId,
    }
}

/* -------------------------------------------------------------------------- */
/* Deterministic shard placement                                               */
/* -------------------------------------------------------------------------- */

export type ShardPlacement = {
    readonly shardIndex: number
    readonly peers: readonly string[]
}

export type ShardPlacementResult =
    | {
          readonly ok: true
          readonly placements: readonly ShardPlacement[]
      }
    | {
          readonly ok: false
          readonly reason:
              | 'no_peers'
              | 'invalid_peers'
              | 'insufficient_peers'
              | 'invalid_replication_factor'
              | 'invalid_shards'
          readonly detail: string
      }

const MAX_SHARD_PLACEMENT_PEERS = 255
const MAX_PEER_ID_LENGTH = 200

export function planShardPlacement(input: {
    readonly shardIndexes: readonly number[]
    readonly peers: readonly string[]
    readonly replicationFactor: number
}): ShardPlacementResult {
    if (
        !Number.isInteger(input.replicationFactor) ||
        input.replicationFactor < 1 ||
        input.replicationFactor > 255
    ) {
        return {
            ok: false,
            reason: 'invalid_replication_factor',
            detail: 'replicationFactor must be an integer in 1..255.',
        }
    }
    if (input.shardIndexes.length === 0) {
        return {
            ok: false,
            reason: 'invalid_shards',
            detail: 'At least one shard index is required.',
        }
    }
    const shardSet = new Set<number>()
    for (const shardIndex of input.shardIndexes) {
        if (
            !Number.isInteger(shardIndex) ||
            shardIndex < 0 ||
            shardIndex > 254 ||
            shardSet.has(shardIndex)
        ) {
            return {
                ok: false,
                reason: 'invalid_shards',
                detail: 'Shard indexes must be unique integers in 0..254.',
            }
        }
        shardSet.add(shardIndex)
    }
    if (
        !Array.isArray(input.peers) ||
        input.peers.length > MAX_SHARD_PLACEMENT_PEERS
    ) {
        return {
            ok: false,
            reason: 'invalid_peers',
            detail: `peers must be an array of at most ${String(MAX_SHARD_PLACEMENT_PEERS)} peer ids.`,
        }
    }
    const uniquePeers = new Set<string>()
    for (const peer of input.peers) {
        if (
            typeof peer !== 'string' ||
            peer.length === 0 ||
            peer.length > MAX_PEER_ID_LENGTH ||
            peer !== peer.trim()
        ) {
            return {
                ok: false,
                reason: 'invalid_peers',
                detail: `Peer ids must be trimmed 1..${String(MAX_PEER_ID_LENGTH)} character strings.`,
            }
        }
        uniquePeers.add(peer)
    }
    const peers = [...uniquePeers].sort()
    if (peers.length === 0) {
        return {
            ok: false,
            reason: 'no_peers',
            detail: 'No mesh peer is available to receive shards.',
        }
    }
    if (input.replicationFactor > peers.length) {
        return {
            ok: false,
            reason: 'insufficient_peers',
            detail: `replicationFactor ${String(input.replicationFactor)} exceeds the ${String(peers.length)} available peers.`,
        }
    }
    const replicas = input.replicationFactor
    const shards = [...shardSet].sort((left, right) => left - right)
    const placements = shards.map((shardIndex) => {
        const start = shardIndex % peers.length
        const assigned: string[] = []
        for (let offset = 0; offset < replicas; offset += 1) {
            const peer = peers[(start + offset) % peers.length]
            if (peer !== undefined) assigned.push(peer)
        }
        return { shardIndex, peers: assigned }
    })
    return { ok: true, placements }
}

/* -------------------------------------------------------------------------- */
/* Signed restore attestation                                                  */
/* -------------------------------------------------------------------------- */

export type DrRestoreShardChecksum = {
    readonly shardIndex: number
    readonly checksum: string
}

export type DrRestoreAttestationStatement = {
    readonly manifestHash: string
    readonly restoreNodeId: string
    readonly drillId?: string | null
    readonly shardChecksums: readonly DrRestoreShardChecksum[]
    readonly startedAt: string
    readonly finishedAt: string
    readonly outcome: 'passed' | 'failed'
}

export type SignedDrRestoreAttestation = {
    readonly statement: DrRestoreAttestationStatement
    readonly attestationHash: string
    readonly signature: string
    readonly signerKeyId: string
    readonly signerPublicKey: string
}

export function parseDrRestoreAttestationStatement(
    input: unknown
): DrRestoreAttestationStatement {
    const record = requireRecord(input, 'restore attestation statement')
    if (!isHex64(record.manifestHash)) {
        throw new Error('manifestHash must be 64 lowercase hex characters')
    }
    const restoreNodeId = requireString(record.restoreNodeId, 'restoreNodeId')
    const startedAt = requireDateString(record.startedAt, 'startedAt')
    const finishedAt = requireDateString(record.finishedAt, 'finishedAt')
    if (Date.parse(finishedAt) < Date.parse(startedAt)) {
        throw new Error('finishedAt must not precede startedAt')
    }
    const outcome = record.outcome
    if (outcome !== 'passed' && outcome !== 'failed') {
        throw new Error("outcome must be 'passed' or 'failed'")
    }
    if (
        !Array.isArray(record.shardChecksums) ||
        record.shardChecksums.length === 0
    ) {
        throw new Error('shardChecksums must be a non-empty array')
    }
    const seen = new Set<number>()
    const shardChecksums = record.shardChecksums.map((entry) => {
        const shard = requireRecord(entry, 'shard checksum')
        const shardIndex = requireNonNegativeInt(shard.shardIndex, 'shardIndex')
        if (seen.has(shardIndex)) {
            throw new Error('shardChecksums indexes must be unique')
        }
        seen.add(shardIndex)
        if (!isHex64(shard.checksum)) {
            throw new Error(
                'shard checksum must be 64 lowercase hex characters'
            )
        }
        return { shardIndex, checksum: shard.checksum }
    })
    const base: DrRestoreAttestationStatement = {
        manifestHash: record.manifestHash,
        restoreNodeId,
        shardChecksums,
        startedAt,
        finishedAt,
        outcome,
    }
    if (record.drillId === undefined) return base
    if (record.drillId === null) return { ...base, drillId: null }
    return { ...base, drillId: requireString(record.drillId, 'drillId') }
}

export function canonicalDrAttestationStatement(
    statement: DrRestoreAttestationStatement
): string {
    return canonicalJson(parseDrRestoreAttestationStatement(statement))
}

export function drAttestationHash(
    statement: DrRestoreAttestationStatement
): string {
    return sha256Hex(canonicalDrAttestationStatement(statement))
}

export function parseSignedDrRestoreAttestation(
    input: unknown
): SignedDrRestoreAttestation {
    const record = requireRecord(input, 'signed restore attestation')
    const statement = parseDrRestoreAttestationStatement(record.statement)
    if (!isHex64(record.attestationHash)) {
        throw new Error('attestationHash must be 64 lowercase hex characters')
    }
    return {
        statement,
        attestationHash: record.attestationHash,
        signature: requireString(record.signature, 'signature', 2048),
        signerKeyId: requireString(record.signerKeyId, 'signerKeyId', 200),
        signerPublicKey: requireString(
            record.signerPublicKey,
            'signerPublicKey',
            4096
        ),
    }
}

export function buildSignedDrRestoreAttestation(
    statementInput: DrRestoreAttestationStatement,
    privateKeyPem: string,
    publicKeyPem: string
): SignedDrRestoreAttestation {
    const statement = parseDrRestoreAttestationStatement(statementInput)
    const payload = canonicalJson(statement)
    const attestationHash = sha256Hex(payload)
    const signature = signEd25519(privateKeyPem, payload)
    return {
        statement,
        attestationHash,
        signature,
        signerKeyId: publicKeyKeyId(publicKeyPem),
        signerPublicKey: publicKeyPem,
    }
}

export type DrAttestationVerification =
    | {
          readonly ok: true
          readonly attestationHash: string
          readonly signerKeyId: string
      }
    | {
          readonly ok: false
          readonly reason:
              | 'malformed'
              | 'hash_mismatch'
              | 'wrong_signer'
              | 'bad_signature'
              | 'manifest_mismatch'
              | 'restore_node_mismatch'
          readonly detail: string
      }

export function verifySignedDrRestoreAttestation(
    input: unknown,
    options: {
        readonly expectedManifestHash?: string
        readonly expectedRestoreNodeId?: string
        readonly expectedKeyId?: string
        readonly publicKeyPem?: string
    } = {}
): DrAttestationVerification {
    let attestation: SignedDrRestoreAttestation
    try {
        attestation = parseSignedDrRestoreAttestation(input)
    } catch (error) {
        return {
            ok: false,
            reason: 'malformed',
            detail:
                error instanceof Error
                    ? error.message
                    : 'Malformed restore attestation',
        }
    }
    const payload = canonicalJson(attestation.statement)
    const computedHash = sha256Hex(payload)
    if (computedHash !== attestation.attestationHash) {
        return {
            ok: false,
            reason: 'hash_mismatch',
            detail: 'Attestation statement does not match its declared hash.',
        }
    }
    if (
        options.expectedManifestHash !== undefined &&
        options.expectedManifestHash !== attestation.statement.manifestHash
    ) {
        return {
            ok: false,
            reason: 'manifest_mismatch',
            detail: 'Attestation names a different manifest hash.',
        }
    }
    if (
        options.expectedRestoreNodeId !== undefined &&
        options.expectedRestoreNodeId !== attestation.statement.restoreNodeId
    ) {
        return {
            ok: false,
            reason: 'restore_node_mismatch',
            detail: 'Attestation names a different restore node.',
        }
    }
    const publicKeyPem = options.publicKeyPem ?? attestation.signerPublicKey
    let derivedKeyId: string
    try {
        derivedKeyId = publicKeyKeyId(publicKeyPem)
    } catch {
        return {
            ok: false,
            reason: 'wrong_signer',
            detail: 'Attestation signer public key is not a valid Ed25519 PEM key.',
        }
    }
    if (
        derivedKeyId !== attestation.signerKeyId ||
        (options.expectedKeyId !== undefined &&
            options.expectedKeyId !== derivedKeyId)
    ) {
        return {
            ok: false,
            reason: 'wrong_signer',
            detail: 'Attestation signer key id does not match its public key.',
        }
    }
    if (!verifyEd25519(publicKeyPem, payload, attestation.signature)) {
        return {
            ok: false,
            reason: 'bad_signature',
            detail: 'Attestation signature does not verify.',
        }
    }
    return {
        ok: true,
        attestationHash: computedHash,
        signerKeyId: derivedKeyId,
    }
}

/* -------------------------------------------------------------------------- */
/* Fresh-node restore plan                                                     */
/* -------------------------------------------------------------------------- */

export type DrFetchedShard = {
    readonly shardIndex: number
    readonly checksum: string
    readonly sizeBytes: number
    readonly sourcePeerId: string
}

export type DrRestorePlanStep = {
    readonly sequence: number
    readonly key: string
    readonly title: string
    readonly description: string
}

export type DrRestoreValidationCheck = {
    readonly key: string
    readonly description: string
}

export type DrRestorePlanResult =
    | {
          readonly ok: true
          readonly manifestHash: string
          readonly steps: readonly DrRestorePlanStep[]
          readonly checks: readonly DrRestoreValidationCheck[]
      }
    | {
          readonly ok: false
          readonly reason:
              | 'invalid_manifest'
              | 'missing_shards'
              | 'shard_checksum_mismatch'
              | 'shard_size_mismatch'
          readonly detail: string
          readonly missingShardIndexes?: readonly number[]
      }

export function planFreshNodeRestore(input: {
    readonly manifest: SignedDrManifest
    readonly shards: readonly DrFetchedShard[]
    readonly restoreNodeId: string
    readonly requireAttestation: boolean
}): DrRestorePlanResult {
    let manifest: SignedDrManifest
    try {
        manifest = parseSignedDrManifest(input.manifest)
        requireString(input.restoreNodeId, 'restoreNodeId')
    } catch (error) {
        return {
            ok: false,
            reason: 'invalid_manifest',
            detail:
                error instanceof Error
                    ? error.message
                    : 'Invalid restore plan input.',
        }
    }
    const fetched = new Map<number, DrFetchedShard>()
    for (const shard of input.shards) {
        if (
            !Number.isInteger(shard.shardIndex) ||
            shard.shardIndex < 0 ||
            fetched.has(shard.shardIndex)
        ) {
            return {
                ok: false,
                reason: 'invalid_manifest',
                detail: 'Fetched shards carry an invalid or duplicate shard index.',
            }
        }
        fetched.set(shard.shardIndex, shard)
    }
    const missing = manifest.body.shards
        .filter((descriptor) => !fetched.has(descriptor.shardIndex))
        .map((descriptor) => descriptor.shardIndex)
        .sort((left, right) => left - right)
    if (missing.length > 0) {
        return {
            ok: false,
            reason: 'missing_shards',
            detail: `Missing shards: ${missing.join(', ')}.`,
            missingShardIndexes: missing,
        }
    }
    for (const descriptor of manifest.body.shards) {
        const shard = fetched.get(descriptor.shardIndex)
        if (shard === undefined) continue
        if (shard.checksum !== descriptor.checksum) {
            return {
                ok: false,
                reason: 'shard_checksum_mismatch',
                detail: `Fetched shard ${String(descriptor.shardIndex)} checksum does not match the manifest.`,
            }
        }
        if (shard.sizeBytes !== descriptor.sizeBytes) {
            return {
                ok: false,
                reason: 'shard_size_mismatch',
                detail: `Fetched shard ${String(descriptor.shardIndex)} size does not match the manifest.`,
            }
        }
    }

    const steps: DrRestorePlanStep[] = [
        {
            sequence: 10,
            key: 'verify-manifest',
            title: 'Verify signed snapshot manifest',
            description:
                'Verify the manifest hash, signer key id and Ed25519 signature from the roster record.',
        },
        {
            sequence: 20,
            key: 'validate-shard-coverage',
            title: 'Validate shard coverage and checksums',
            description: `Confirm all ${String(manifest.body.shards.length)} manifest shards were fetched with matching checksum and size.`,
        },
        {
            sequence: 30,
            key: 'assemble-shards',
            title: 'Assemble shards into staging',
            description:
                'Write fetched shards to staging in shard_index order and confirm every per-shard checksum after write.',
        },
        {
            sequence: 40,
            key: 'decrypt-snapshot',
            title: 'Decrypt snapshot with manifest encryption metadata',
            description: `Use manifest encryption algorithm ${manifest.body.encryption.algorithm} (key ${manifest.body.encryption.keyId}) to decrypt the assembled snapshot.`,
        },
        {
            sequence: 50,
            key: 'verify-restored-data',
            title: 'Verify restored data against manifest descriptors',
            description:
                'Re-hash restored files and confirm every descriptor checksum and size matches the signed manifest.',
        },
    ]
    if (input.requireAttestation) {
        steps.push({
            sequence: 60,
            key: 'sign-restore-attestation',
            title: 'Sign and persist restore attestation',
            description: `Sign the canonical restore statement for node ${input.restoreNodeId} and manifest ${manifest.manifestHash}, verify the signature, and persist it verified.`,
        })
    }

    const checks: DrRestoreValidationCheck[] = [
        {
            key: 'manifest-signature',
            description:
                'Manifest hash matches canonical body and its Ed25519 signature verifies under the signer public key.',
        },
        {
            key: 'shard-coverage',
            description:
                'Each manifest shard descriptor has exactly one fetched shard.',
        },
        {
            key: 'shard-checksums',
            description:
                'Every fetched shard checksum equals its manifest descriptor checksum.',
        },
        {
            key: 'shard-sizes',
            description:
                'Every fetched shard size equals its manifest descriptor size.',
        },
        {
            key: 'restored-data-hash',
            description:
                'Restored file hashes and sizes match the manifest descriptors.',
        },
    ]
    if (input.requireAttestation) {
        checks.push({
            key: 'restore-attestation',
            description:
                'Restore attestation statement hash and Ed25519 signature verify and were persisted as verified.',
        })
    }
    return {
        ok: true,
        manifestHash: manifest.manifestHash,
        steps,
        checks,
    }
}
