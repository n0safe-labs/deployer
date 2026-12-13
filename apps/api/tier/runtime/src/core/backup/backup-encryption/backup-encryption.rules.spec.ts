import { describe, expect, it } from 'vitest'

import {
    BACKUP_ENCRYPTION_ALGORITHM,
    decryptBackupArchive,
    deriveBackupEncryptionKey,
    encryptBackupArchive,
    parseBackupEncryptionKey,
    parseBackupEncryptionKeyring,
    resolveBackupEncryption,
} from './backup-encryption.rules'

const KEY_HEX =
    '00112233445566778899aabbccddeeff00112233445566778899aabbccddeeff'
const OTHER_KEY_HEX =
    'ffeeddccbbaa99887766554433221100ffeeddccbbaa99887766554433221100'
const PLAINTEXT = Buffer.from('a custom-format postgres dump')

function configured(env: Record<string, string | undefined>) {
    const resolution = resolveBackupEncryption(env)
    if (resolution.kind !== 'configured') {
        throw new Error(`expected a configured key, got ${resolution.kind}`)
    }
    return resolution
}

describe('backup encryption key resolution', () => {
    it('accepts a 32-byte hex key and a canonical base64 key', () => {
        const fromHex = parseBackupEncryptionKey(KEY_HEX)
        const fromBase64 = parseBackupEncryptionKey(
            Buffer.from(KEY_HEX, 'hex').toString('base64')
        )
        expect(fromHex.equals(fromBase64)).toBe(true)
        expect(fromHex).toHaveLength(32)
    })

    it('refuses a short, malformed or non-canonical key', () => {
        for (const value of [
            'abc',
            KEY_HEX.slice(0, 62),
            Buffer.from(KEY_HEX, 'hex').toString('base64').slice(0, 40),
            'not*base64*value',
        ]) {
            expect(() => parseBackupEncryptionKey(value), value).toThrow()
        }
    })

    it('is disabled when neither variable is set', () => {
        const resolution = resolveBackupEncryption({})
        expect(resolution.kind).toBe('disabled')
        expect(resolution.status).toEqual({
            configured: false,
            misconfigured: false,
            algorithm: null,
            reason: null,
        })
    })

    it('refuses both key sources instead of choosing one', () => {
        const resolution = resolveBackupEncryption({
            BACKUP_ENCRYPTION_KEY: KEY_HEX,
            BACKUP_ENCRYPTION_KDF_SECRET: 'x'.repeat(40),
        })
        expect(resolution.kind).toBe('misconfigured')
        if (resolution.kind === 'misconfigured') {
            expect(resolution.reason).toContain('Set only one')
        }
    })

    it('refuses an invalid raw key and a short KDF secret', () => {
        const badKey = resolveBackupEncryption({
            BACKUP_ENCRYPTION_KEY: 'abc',
        })
        expect(badKey.kind).toBe('misconfigured')
        const shortSecret = resolveBackupEncryption({
            BACKUP_ENCRYPTION_KDF_SECRET: 'too short',
        })
        expect(shortSecret.kind).toBe('misconfigured')
        if (shortSecret.kind === 'misconfigured') {
            expect(shortSecret.reason).toContain('at least 32')
        }
    })

    it('derives a deterministic 32-byte key with HKDF version 1', () => {
        const first = deriveBackupEncryptionKey('x'.repeat(40))
        const second = deriveBackupEncryptionKey('x'.repeat(40))
        const other = deriveBackupEncryptionKey('y'.repeat(40))
        expect(first).toHaveLength(32)
        expect(first.equals(second)).toBe(true)
        expect(first.equals(other)).toBe(false)

        const resolution = configured({
            BACKUP_ENCRYPTION_KDF_SECRET: 'x'.repeat(40),
        })
        expect(resolution.kdfVersion).toBe(1)
    })

    it('parses a versioned keyring and uses the highest version by default', () => {
        const keyring = parseBackupEncryptionKeyring(
            `v1:${KEY_HEX},v2:${OTHER_KEY_HEX}`,
            null
        )
        expect([...keyring.keys.keys()].sort()).toEqual([1, 2])
        expect(keyring.active).toBe(2)

        const resolution = configured({
            BACKUP_ENCRYPTION_KEYS: `v1:${KEY_HEX},v2:${OTHER_KEY_HEX}`,
        })
        expect(resolution.keyVersion).toBe(2)
        expect(resolution.activeKeyVersion).toBe(2)
        expect(resolution.status).toMatchObject({
            configured: true,
            activeKeyVersion: 2,
            keyVersions: [1, 2],
        })
    })

    it('honours an explicit active version and refuses an unknown one', () => {
        const active = configured({
            BACKUP_ENCRYPTION_KEYS: `v1:${KEY_HEX},v2:${OTHER_KEY_HEX}`,
            BACKUP_ENCRYPTION_ACTIVE_KEY_VERSION: '1',
        })
        expect(active.keyVersion).toBe(1)
        expect(active.key.equals(Buffer.from(KEY_HEX, 'hex'))).toBe(true)

        const unknown = resolveBackupEncryption({
            BACKUP_ENCRYPTION_KEYS: `v1:${KEY_HEX}`,
            BACKUP_ENCRYPTION_ACTIVE_KEY_VERSION: '3',
        })
        expect(unknown.kind).toBe('misconfigured')
    })

    it('refuses duplicate versions, malformed entries and mixed key forms', () => {
        for (const env of [
            {
                BACKUP_ENCRYPTION_KEYS: `v1:${KEY_HEX},v1:${OTHER_KEY_HEX}`,
            },
            { BACKUP_ENCRYPTION_KEYS: `v1:${KEY_HEX},nope` },
            {
                BACKUP_ENCRYPTION_KEYS: `v1:${KEY_HEX}`,
                BACKUP_ENCRYPTION_KEY: OTHER_KEY_HEX,
            },
            { BACKUP_ENCRYPTION_ACTIVE_KEY_VERSION: '1' },
        ]) {
            expect(resolveBackupEncryption(env).kind, JSON.stringify(env)).toBe(
                'misconfigured'
            )
        }
    })
})

describe('AES-256-GCM archive encryption', () => {
    it('round-trips and records a nonce, tag, version and plaintext checksum', () => {
        const resolution = configured({ BACKUP_ENCRYPTION_KEY: KEY_HEX })
        const encrypted = encryptBackupArchive({
            plaintext: PLAINTEXT,
            resolution,
        })

        expect(encrypted.ciphertext.equals(PLAINTEXT)).toBe(false)
        expect(encrypted.state).toMatchObject({
            status: 'encrypted',
            algorithm: BACKUP_ENCRYPTION_ALGORITHM,
            version: 1,
            keyVersion: 1,
            kdfVersion: null,
        })
        expect(Buffer.from(encrypted.nonceBase64, 'base64')).toHaveLength(12)
        expect(Buffer.from(encrypted.tagBase64, 'base64')).toHaveLength(16)
        expect(encrypted.plaintextSizeBytes).toBe(PLAINTEXT.byteLength)

        const decrypted = decryptBackupArchive({
            state: encrypted.state,
            ciphertext: encrypted.ciphertext,
            nonceBase64: encrypted.nonceBase64,
            tagBase64: encrypted.tagBase64,
            plaintextSha256: encrypted.plaintextSha256,
            resolution,
        })
        expect(decrypted.ok).toBe(true)
        if (decrypted.ok)
            expect(decrypted.plaintext.equals(PLAINTEXT)).toBe(true)
    })

    it('decrypts an older version while new archives use the active version', () => {
        const oldResolution = configured({
            BACKUP_ENCRYPTION_KEY: KEY_HEX,
        })
        const oldArchive = encryptBackupArchive({
            plaintext: PLAINTEXT,
            resolution: oldResolution,
        })

        const keyring = configured({
            BACKUP_ENCRYPTION_KEYS: `v1:${KEY_HEX},v2:${OTHER_KEY_HEX}`,
        })
        expect(keyring.keyVersion).toBe(2)

        const decryptedOld = decryptBackupArchive({
            state: oldArchive.state,
            ciphertext: oldArchive.ciphertext,
            nonceBase64: oldArchive.nonceBase64,
            tagBase64: oldArchive.tagBase64,
            plaintextSha256: oldArchive.plaintextSha256,
            resolution: keyring,
        })
        expect(decryptedOld.ok).toBe(true)
        if (decryptedOld.ok)
            expect(decryptedOld.plaintext.equals(PLAINTEXT)).toBe(true)

        const newArchive = encryptBackupArchive({
            plaintext: PLAINTEXT,
            resolution: keyring,
        })
        expect(newArchive.state.keyVersion).toBe(2)

        const missingV2 = decryptBackupArchive({
            state: newArchive.state,
            ciphertext: newArchive.ciphertext,
            nonceBase64: newArchive.nonceBase64,
            tagBase64: newArchive.tagBase64,
            plaintextSha256: newArchive.plaintextSha256,
            resolution: configured({
                BACKUP_ENCRYPTION_KEYS: `v1:${KEY_HEX}`,
            }),
        })
        expect(missingV2).toMatchObject({ ok: false, missingKey: true })
    })

    it('uses a fresh nonce for every archive', () => {
        const resolution = configured({ BACKUP_ENCRYPTION_KEY: KEY_HEX })
        const first = encryptBackupArchive({ plaintext: PLAINTEXT, resolution })
        const second = encryptBackupArchive({
            plaintext: PLAINTEXT,
            resolution,
        })
        expect(first.nonceBase64).not.toBe(second.nonceBase64)
        expect(first.ciphertext.equals(second.ciphertext)).toBe(false)
    })

    it('refuses to decrypt when the key is missing', () => {
        const configuredResolution = configured({
            BACKUP_ENCRYPTION_KEY: KEY_HEX,
        })
        const encrypted = encryptBackupArchive({
            plaintext: PLAINTEXT,
            resolution: configuredResolution,
        })
        const result = decryptBackupArchive({
            state: encrypted.state,
            ciphertext: encrypted.ciphertext,
            nonceBase64: encrypted.nonceBase64,
            tagBase64: encrypted.tagBase64,
            plaintextSha256: encrypted.plaintextSha256,
            resolution: resolveBackupEncryption({}),
        })
        expect(result).toMatchObject({ ok: false, missingKey: true })
        if (!result.ok) expect(result.reason).toContain('BACKUP_ENCRYPTION_KEY')
    })

    it('refuses to decrypt with the wrong key or a tampered ciphertext', () => {
        const encrypted = encryptBackupArchive({
            plaintext: PLAINTEXT,
            resolution: configured({ BACKUP_ENCRYPTION_KEY: KEY_HEX }),
        })
        const wrongKey = decryptBackupArchive({
            state: encrypted.state,
            ciphertext: encrypted.ciphertext,
            nonceBase64: encrypted.nonceBase64,
            tagBase64: encrypted.tagBase64,
            plaintextSha256: encrypted.plaintextSha256,
            resolution: configured({ BACKUP_ENCRYPTION_KEY: OTHER_KEY_HEX }),
        })
        expect(wrongKey).toMatchObject({ ok: false, missingKey: false })
        if (!wrongKey.ok) expect(wrongKey.reason).toContain('authenticate')

        const tampered = Buffer.from(encrypted.ciphertext)
        tampered[0] = (tampered[0] ?? 0) ^ 0xff
        const corrupt = decryptBackupArchive({
            state: encrypted.state,
            ciphertext: tampered,
            nonceBase64: encrypted.nonceBase64,
            tagBase64: encrypted.tagBase64,
            plaintextSha256: encrypted.plaintextSha256,
            resolution: configured({ BACKUP_ENCRYPTION_KEY: KEY_HEX }),
        })
        expect(corrupt.ok).toBe(false)
    })

    it('passes a legacy unencrypted archive through unchanged', () => {
        const result = decryptBackupArchive({
            state: {
                status: 'unencrypted',
                algorithm: null,
                version: null,
                keyVersion: null,
                kdfVersion: null,
            },
            ciphertext: PLAINTEXT,
            nonceBase64: null,
            tagBase64: null,
            plaintextSha256: null,
            resolution: resolveBackupEncryption({}),
        })
        expect(result.ok).toBe(true)
        if (result.ok) expect(result.plaintext.equals(PLAINTEXT)).toBe(true)
    })

    it('does not put key material in the sidecar state', () => {
        const resolution = configured({ BACKUP_ENCRYPTION_KEY: KEY_HEX })
        const encrypted = encryptBackupArchive({
            plaintext: PLAINTEXT,
            resolution,
        })
        const sidecar = JSON.stringify({
            ...encrypted.state,
            nonceBase64: encrypted.nonceBase64,
            tagBase64: encrypted.tagBase64,
        })
        expect(sidecar).not.toContain(KEY_HEX)
        expect(sidecar).not.toContain(
            Buffer.from(KEY_HEX, 'hex').toString('base64')
        )
    })
})
