import {
    createCipheriv,
    createDecipheriv,
    createHash,
    hkdfSync,
    randomBytes,
} from 'node:crypto'

import z from 'zod/v4'

import type {
    BackupEncryptionState,
    BackupEncryptionStatus,
} from '@deployer/runtime-contracts'

/**
 * Backup encryption at rest.
 *
 * Every archive is encrypted in the runtime process with AES-256-GCM before it
 * is written to `deployer-db-backups` / `deployer-volume-backups`. The backup
 * volume only ever holds ciphertext; a restore decrypts into a generated
 * scratch volume (or memory) and never materialises plaintext in the backup
 * volume.
 *
 * The sidecar carries the nonce, authentication tag and the format/KDF
 * versions. The key itself never leaves this module: it is not in an argv, a
 * container environment, a label, a sidecar or an error sentence.
 */

export const BACKUP_ENCRYPTION_ALGORITHM = 'aes-256-gcm' as const
export const BACKUP_ENCRYPTION_FORMAT_VERSION = 1
export const BACKUP_ENCRYPTION_KEY_VERSION = 1
export const BACKUP_ENCRYPTION_KDF_VERSION = 1
export const BACKUP_ENCRYPTION_KEY_BYTES = 32
export const BACKUP_ENCRYPTION_NONCE_BYTES = 12
export const BACKUP_ENCRYPTION_TAG_BYTES = 16
export const BACKUP_ENCRYPTION_MIN_KDF_SECRET_LENGTH = 32

export const BACKUP_ENCRYPTION_ENV = {
    key: 'BACKUP_ENCRYPTION_KEY',
    kdfSecret: 'BACKUP_ENCRYPTION_KDF_SECRET',
    keys: 'BACKUP_ENCRYPTION_KEYS',
    activeKeyVersion: 'BACKUP_ENCRYPTION_ACTIVE_KEY_VERSION',
} as const

const KDF_SALT = 'deployer-backup-encryption'
const KDF_INFO = 'backup-archive/aes-256-gcm/v1'
const SHA256_PATTERN = /^[0-9a-f]{64}$/

/**
 * The encryption fields stored in a sidecar. `nonceBase64`, `tagBase64` and
 * the plaintext checksum are enough to decrypt; the key is never here.
 * A legacy sidecar with no `encryption` block parses as `unencrypted`.
 */
export const backupEncryptionSidecarSchema = z.object({
    status: z.enum(['encrypted', 'unencrypted']),
    algorithm: z.literal(BACKUP_ENCRYPTION_ALGORITHM).nullable(),
    version: z.number().int().positive().nullable(),
    keyVersion: z.number().int().positive().nullable(),
    kdfVersion: z.number().int().positive().nullable(),
    nonceBase64: z.string().nullable(),
    tagBase64: z.string().nullable(),
    plaintextSizeBytes: z.number().int().nonnegative().nullable(),
    plaintextSha256: z.string().regex(SHA256_PATTERN).nullable(),
})
export type BackupEncryptionSidecar = z.output<
    typeof backupEncryptionSidecarSchema
>

export function unencryptedBackupEncryptionSidecar(): BackupEncryptionSidecar {
    return {
        status: 'unencrypted',
        algorithm: null,
        version: null,
        keyVersion: null,
        kdfVersion: null,
        nonceBase64: null,
        tagBase64: null,
        plaintextSizeBytes: null,
        plaintextSha256: null,
    }
}

export type BackupEncryptionEnvSource =
    { get(key: string): unknown } | Readonly<Record<string, unknown>>

export type BackupEncryptionResolution =
    | {
          readonly kind: 'disabled'
          readonly status: BackupEncryptionStatus
      }
    | {
          readonly kind: 'misconfigured'
          readonly status: BackupEncryptionStatus
          readonly reason: string
      }
    | {
          readonly kind: 'configured'
          readonly status: BackupEncryptionStatus
          /** The active key, and the keyring every archive version may be read with. */
          readonly key: Buffer
          readonly keys: ReadonlyMap<number, Buffer>
          readonly version: number
          readonly keyVersion: number
          readonly activeKeyVersion: number
          readonly kdfVersion: number | null
      }

export type EncryptedBackupArchive = {
    readonly ciphertext: Buffer
    readonly state: BackupEncryptionState
    readonly nonceBase64: string
    readonly tagBase64: string
    readonly plaintextSizeBytes: number
    readonly plaintextSha256: string
}

export type BackupDecryptFailure = {
    readonly ok: false
    /** True when the sidecar says encrypted and no usable key is configured. */
    readonly missingKey: boolean
    /** A safe sentence; never contains key material. */
    readonly reason: string
}

export type BackupDecryptResult =
    { readonly ok: true; readonly plaintext: Buffer } | BackupDecryptFailure

function readEnv(
    source: BackupEncryptionEnvSource,
    key: string
): string | null {
    const raw =
        typeof (source as { get?: unknown }).get === 'function'
            ? (source as { get(key: string): unknown }).get(key)
            : (source as Readonly<Record<string, unknown>>)[key]
    if (raw === undefined || raw === null) return null
    const text = toEnvText(raw).trim()
    return text === '' ? null : text
}

/** A config value as text; objects are serialized rather than rendered as `[object Object]`. */
function toEnvText(value: unknown): string {
    if (typeof value === 'string') return value
    if (
        typeof value === 'number' ||
        typeof value === 'boolean' ||
        typeof value === 'bigint'
    ) {
        return String(value)
    }
    try {
        return JSON.stringify(value)
    } catch {
        return ''
    }
}

function disabledStatus(): BackupEncryptionStatus {
    return {
        configured: false,
        misconfigured: false,
        algorithm: null,
        reason: null,
    }
}

function misconfiguredStatus(reason: string): BackupEncryptionStatus {
    return {
        configured: false,
        misconfigured: true,
        algorithm: null,
        reason,
    }
}

/**
 * A 32-byte key as 64 hex characters, standard base64 or url-safe base64.
 *
 * A value that decodes to something other than 32 bytes is refused; a typo
 * must not become a shorter (weaker) key.
 */
export function parseBackupEncryptionKey(raw: string): Buffer {
    const value = raw.trim()
    if (/^[0-9a-fA-F]{64}$/.test(value)) {
        return Buffer.from(value, 'hex')
    }
    if (/^[A-Za-z0-9+/_-]{43}=?$/.test(value)) {
        const normalized = value.replace(/-/g, '+').replace(/_/g, '/')
        const key = Buffer.from(normalized, 'base64')
        if (key.length !== BACKUP_ENCRYPTION_KEY_BYTES) {
            throw new TypeError(
                `${BACKUP_ENCRYPTION_ENV.key} must decode to exactly ${String(BACKUP_ENCRYPTION_KEY_BYTES)} bytes`
            )
        }
        // Buffer's base64 decoder is lenient; require the canonical encoding so
        // a truncated or padded-wrong value cannot silently decode.
        if (
            key.toString('base64').replace(/=+$/, '') !==
            normalized.replace(/=+$/, '')
        ) {
            throw new TypeError(
                `${BACKUP_ENCRYPTION_ENV.key} is not a canonical base64 encoding of a ${String(BACKUP_ENCRYPTION_KEY_BYTES)}-byte key`
            )
        }
        return key
    }
    throw new TypeError(
        `${BACKUP_ENCRYPTION_ENV.key} must be a ${String(BACKUP_ENCRYPTION_KEY_BYTES)}-byte key encoded as 64 hex characters or base64`
    )
}

/** HKDF-SHA256, version 1. The salt/info are part of the format contract. */
export function deriveBackupEncryptionKey(secret: string): Buffer {
    const derived = hkdfSync(
        'sha256',
        Buffer.from(secret, 'utf8'),
        Buffer.from(KDF_SALT, 'utf8'),
        Buffer.from(KDF_INFO, 'utf8'),
        BACKUP_ENCRYPTION_KEY_BYTES
    )
    return Buffer.from(derived)
}

/**
 * Parse a versioned keyring: comma/newline-separated `vN:<key>` entries.
 *
 * The active version is explicit when `BACKUP_ENCRYPTION_ACTIVE_KEY_VERSION`
 * is set, otherwise it is the highest version. A duplicate, malformed or
 * unknown active version is a refusal; guessing would silently make new
 * archives unreadable by the key the operator expects.
 */
export function parseBackupEncryptionKeyring(
    raw: string,
    activeRaw: string | null
): { readonly keys: ReadonlyMap<number, Buffer>; readonly active: number } {
    const entries = raw
        .split(/[,\n]/)
        .map((entry) => entry.trim())
        .filter((entry) => entry !== '')
    if (entries.length === 0) {
        throw new TypeError(
            `${BACKUP_ENCRYPTION_ENV.keys} must contain at least one vN:<key> entry`
        )
    }
    const keys = new Map<number, Buffer>()
    for (const entry of entries) {
        const match = /^v([1-9][0-9]*):(.+)$/.exec(entry)
        if (match === null) {
            throw new TypeError(
                `${BACKUP_ENCRYPTION_ENV.keys} entries must be vN:<key>; '${entry.slice(0, 16)}' is not`
            )
        }
        const version = Number(match[1])
        if (keys.has(version)) {
            throw new TypeError(
                `${BACKUP_ENCRYPTION_ENV.keys} names key version ${String(version)} more than once`
            )
        }
        keys.set(version, parseBackupEncryptionKey(match[2] ?? ''))
    }
    let active = Math.max(...keys.keys())
    if (activeRaw !== null) {
        if (!/^[1-9][0-9]*$/.test(activeRaw)) {
            throw new TypeError(
                `${BACKUP_ENCRYPTION_ENV.activeKeyVersion} must be a positive integer`
            )
        }
        active = Number(activeRaw)
        if (!keys.has(active)) {
            throw new TypeError(
                `${BACKUP_ENCRYPTION_ENV.activeKeyVersion} names v${String(active)}, which is not in ${BACKUP_ENCRYPTION_ENV.keys}`
            )
        }
    }
    return { keys, active }
}

/**
 * Resolve the configured key. Nothing set is `disabled` (local backups keep
 * working, marked `unencrypted`). Anything present but invalid is
 * `misconfigured`: a backup must refuse rather than silently fall back.
 */
export function resolveBackupEncryption(
    source: BackupEncryptionEnvSource
): BackupEncryptionResolution {
    const rawKey = readEnv(source, BACKUP_ENCRYPTION_ENV.key)
    const kdfSecret = readEnv(source, BACKUP_ENCRYPTION_ENV.kdfSecret)
    const rawKeys = readEnv(source, BACKUP_ENCRYPTION_ENV.keys)
    const rawActive = readEnv(source, BACKUP_ENCRYPTION_ENV.activeKeyVersion)

    if (rawKeys !== null) {
        if (rawKey !== null || kdfSecret !== null) {
            const reason = `Use either ${BACKUP_ENCRYPTION_ENV.keys} or the single ${BACKUP_ENCRYPTION_ENV.key}/${BACKUP_ENCRYPTION_ENV.kdfSecret} form, not both; backups refuse rather than choose a key silently`
            return {
                kind: 'misconfigured',
                status: misconfiguredStatus(reason),
                reason,
            }
        }
        try {
            const keyring = parseBackupEncryptionKeyring(rawKeys, rawActive)
            const key = keyring.keys.get(keyring.active)
            if (key === undefined) {
                throw new TypeError('the active key version is missing')
            }
            const versions = [...keyring.keys.keys()].sort((a, b) => a - b)
            return {
                kind: 'configured',
                status: {
                    configured: true,
                    misconfigured: false,
                    algorithm: BACKUP_ENCRYPTION_ALGORITHM,
                    reason: null,
                    activeKeyVersion: keyring.active,
                    keyVersions: versions,
                },
                key,
                keys: keyring.keys,
                version: BACKUP_ENCRYPTION_FORMAT_VERSION,
                keyVersion: keyring.active,
                activeKeyVersion: keyring.active,
                kdfVersion: null,
            }
        } catch (cause) {
            const reason =
                cause instanceof Error
                    ? cause.message
                    : `${BACKUP_ENCRYPTION_ENV.keys} is invalid`
            return {
                kind: 'misconfigured',
                status: misconfiguredStatus(reason),
                reason,
            }
        }
    }

    if (rawActive !== null) {
        const reason = `${BACKUP_ENCRYPTION_ENV.activeKeyVersion} is set without ${BACKUP_ENCRYPTION_ENV.keys}; backups refuse rather than ignore it`
        return {
            kind: 'misconfigured',
            status: misconfiguredStatus(reason),
            reason,
        }
    }

    if (rawKey === null && kdfSecret === null) {
        return { kind: 'disabled', status: disabledStatus() }
    }
    if (rawKey !== null && kdfSecret !== null) {
        const reason = `Set only one of ${BACKUP_ENCRYPTION_ENV.key} and ${BACKUP_ENCRYPTION_ENV.kdfSecret}; backups refuse rather than choose a key silently`
        return {
            kind: 'misconfigured',
            status: misconfiguredStatus(reason),
            reason,
        }
    }

    let key: Buffer
    let kdfVersion: number | null = null
    if (rawKey !== null) {
        try {
            key = parseBackupEncryptionKey(rawKey)
        } catch (cause) {
            const reason =
                cause instanceof Error
                    ? cause.message
                    : `${BACKUP_ENCRYPTION_ENV.key} is invalid`
            return {
                kind: 'misconfigured',
                status: misconfiguredStatus(reason),
                reason,
            }
        }
    } else {
        if (
            kdfSecret === null ||
            kdfSecret.length < BACKUP_ENCRYPTION_MIN_KDF_SECRET_LENGTH
        ) {
            const reason = `${BACKUP_ENCRYPTION_ENV.kdfSecret} must be at least ${String(BACKUP_ENCRYPTION_MIN_KDF_SECRET_LENGTH)} characters; backups refuse rather than derive a weak key`
            return {
                kind: 'misconfigured',
                status: misconfiguredStatus(reason),
                reason,
            }
        }
        key = deriveBackupEncryptionKey(kdfSecret)
        kdfVersion = BACKUP_ENCRYPTION_KDF_VERSION
    }

    return {
        kind: 'configured',
        status: {
            configured: true,
            misconfigured: false,
            algorithm: BACKUP_ENCRYPTION_ALGORITHM,
            reason: null,
        },
        key,
        keys: new Map([[BACKUP_ENCRYPTION_KEY_VERSION, key]]),
        version: BACKUP_ENCRYPTION_FORMAT_VERSION,
        keyVersion: BACKUP_ENCRYPTION_KEY_VERSION,
        activeKeyVersion: BACKUP_ENCRYPTION_KEY_VERSION,
        kdfVersion,
    }
}

function additionalData(version: number): Buffer {
    return Buffer.from(`${BACKUP_ENCRYPTION_ALGORITHM}:v${String(version)}`)
}

export function sha256HexOf(bytes: Uint8Array): string {
    return createHash('sha256').update(bytes).digest('hex')
}

/**
 * AES-256-GCM. A fresh 12-byte nonce per archive; the tag is stored beside the
 * ciphertext in the sidecar, never appended to the archive, so the recorded
 * ciphertext SHA-256 is the exact value the S3 destination verifies.
 */
export function encryptBackupArchive(input: {
    readonly plaintext: Uint8Array
    readonly resolution: Extract<
        BackupEncryptionResolution,
        { kind: 'configured' }
    >
}): EncryptedBackupArchive {
    const nonce = randomBytes(BACKUP_ENCRYPTION_NONCE_BYTES)
    const cipher = createCipheriv(
        BACKUP_ENCRYPTION_ALGORITHM,
        input.resolution.key,
        nonce
    )
    cipher.setAAD(additionalData(input.resolution.version))
    const ciphertext = Buffer.concat([
        cipher.update(input.plaintext),
        cipher.final(),
    ])
    const tag = cipher.getAuthTag()
    return {
        ciphertext,
        state: {
            status: 'encrypted',
            algorithm: BACKUP_ENCRYPTION_ALGORITHM,
            version: input.resolution.version,
            keyVersion: input.resolution.keyVersion,
            kdfVersion: input.resolution.kdfVersion,
        },
        nonceBase64: nonce.toString('base64'),
        tagBase64: tag.toString('base64'),
        plaintextSizeBytes: input.plaintext.byteLength,
        plaintextSha256: sha256HexOf(input.plaintext),
    }
}

function decodeExact(value: string, length: number): Buffer | null {
    const bytes = Buffer.from(value, 'base64')
    return bytes.length === length ? bytes : null
}

/**
 * Decrypt one archive according to its sidecar. An `unencrypted` sidecar is
 * returned as-is so legacy backups keep working; an `encrypted` sidecar with no
 * usable key is a refusal, never a guessed plaintext.
 */
export function decryptBackupArchive(input: {
    readonly state: BackupEncryptionState
    readonly ciphertext: Uint8Array
    readonly nonceBase64: string | null
    readonly tagBase64: string | null
    readonly plaintextSha256: string | null
    readonly resolution: BackupEncryptionResolution
}): BackupDecryptResult {
    if (input.state.status === 'unencrypted') {
        return { ok: true, plaintext: Buffer.from(input.ciphertext) }
    }
    if (
        input.state.algorithm !== BACKUP_ENCRYPTION_ALGORITHM ||
        input.state.version !== BACKUP_ENCRYPTION_FORMAT_VERSION
    ) {
        return {
            ok: false,
            missingKey: false,
            reason: `The backup uses an unsupported encryption format (${input.state.algorithm ?? 'unknown'} v${String(input.state.version)}); this runtime can decrypt ${BACKUP_ENCRYPTION_ALGORITHM} v${String(BACKUP_ENCRYPTION_FORMAT_VERSION)}`,
        }
    }
    if (input.resolution.kind !== 'configured') {
        return {
            ok: false,
            missingKey: true,
            reason:
                input.resolution.kind === 'disabled'
                    ? `The backup is encrypted with ${BACKUP_ENCRYPTION_ALGORITHM}, but ${BACKUP_ENCRYPTION_ENV.key} is not configured; refusing to restore or download it`
                    : `${input.resolution.reason}; refusing to decrypt an encrypted backup`,
        }
    }
    if (input.state.keyVersion === null) {
        return {
            ok: false,
            missingKey: false,
            reason: 'The backup sidecar has no key version; refusing to decrypt',
        }
    }
    const key = input.resolution.keys.get(input.state.keyVersion)
    if (key === undefined) {
        return {
            ok: false,
            missingKey: true,
            reason: `The backup was encrypted with key version ${String(input.state.keyVersion)}, which is not present in the configured keyring; refusing to decrypt`,
        }
    }
    if ((input.state.kdfVersion ?? null) !== input.resolution.kdfVersion) {
        return {
            ok: false,
            missingKey: false,
            reason: `The backup was encrypted with KDF version ${String(input.state.kdfVersion)}, but the configured key for v${String(input.state.keyVersion)} uses ${input.resolution.kdfVersion === null ? 'a raw key' : `KDF v${String(input.resolution.kdfVersion)}`}; refusing to decrypt`,
        }
    }
    const nonce =
        input.nonceBase64 === null
            ? null
            : decodeExact(input.nonceBase64, BACKUP_ENCRYPTION_NONCE_BYTES)
    const tag =
        input.tagBase64 === null
            ? null
            : decodeExact(input.tagBase64, BACKUP_ENCRYPTION_TAG_BYTES)
    if (nonce === null || tag === null) {
        return {
            ok: false,
            missingKey: false,
            reason: 'The backup sidecar has a missing or malformed nonce/tag; refusing to decrypt',
        }
    }
    let plaintext: Buffer
    try {
        const decipher = createDecipheriv(
            BACKUP_ENCRYPTION_ALGORITHM,
            key,
            nonce
        )
        decipher.setAAD(additionalData(input.state.version))
        decipher.setAuthTag(tag)
        plaintext = Buffer.concat([
            decipher.update(input.ciphertext),
            decipher.final(),
        ])
    } catch {
        return {
            ok: false,
            missingKey: false,
            reason: `The backup did not authenticate with ${BACKUP_ENCRYPTION_ALGORITHM}; the key is wrong or the archive is corrupt`,
        }
    }
    if (
        input.plaintextSha256 !== null &&
        SHA256_PATTERN.test(input.plaintextSha256) &&
        sha256HexOf(plaintext) !== input.plaintextSha256
    ) {
        return {
            ok: false,
            missingKey: false,
            reason: 'The decrypted archive does not match the plaintext SHA-256 in its sidecar; refusing to use a corrupt archive',
        }
    }
    return { ok: true, plaintext }
}
