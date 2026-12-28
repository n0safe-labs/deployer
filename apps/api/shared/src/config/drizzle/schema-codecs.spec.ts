import { createCipheriv, randomBytes, scryptSync } from 'node:crypto'

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import { runSyncUnwrapped as sync } from '@n0safe-labs/effect-core'
import { Redacted } from 'effect'

import {
    makeSyncSecretBox,
    parseSealedText,
    type SyncSecretBox,
} from '@deployer/effect-infra'
import {
    configureSchemaCodecs,
    decryptSecret,
    encryptSecret,
    isSealedValue,
} from '@deployer/schema/codecs/codec-registry'
import { findEncryptedColumns } from '@deployer/schema/codecs/reseal'
import * as globalSchema from '@deployer/schema/global'

import { derivePurposeKeyRing } from '../../core/modules/node-state/purpose-keys'
import {
    bindColumnKeySource,
    bindEncryptionRoot,
    deriveColumnKeyRing,
    legacyRootFrom,
    registerSchemaCodecs,
    resolveColumnSealer,
    resolveSealer,
    type SealingRing,
} from './schema-codecs'

/**
 * The key policy for NEW writes (SEC-016) and the compatibility contract with rows the old
 * codec wrote. Runs under the Bun runtime (the sealer uses `Uint8Array#toBase64`).
 */

const STRONG = 'kJ8vQ2mP9xLr4TnB7yHs5WcZ1dGfA3eU6iO0pNqMvXbY='
const OTHER_STRONG = 'Zr5tYw8Qe1Lk3Vb7Nc9Xs2Pd4Gh6Jf0AaMoIuTyRbEn='
const HEX_SECRET =
    '00112233445566778899aabbccddeeff00112233445566778899aabbccddeeff'

/** The OLD writer, verbatim: scrypt(key, randomSalt) + AES-256-GCM, `salt:iv:tag:data`. */
function oldEncrypt(text: string, key: Buffer): string {
    const salt = randomBytes(32)
    const iv = randomBytes(16)
    const cipher = createCipheriv('aes-256-gcm', scryptSync(key, salt, 32), iv)
    let encrypted = cipher.update(text, 'utf8', 'hex')
    encrypted += cipher.final('hex')
    return `${salt.toString('hex')}:${iv.toString('hex')}:${cipher.getAuthTag().toString('hex')}:${encrypted}`
}

/** A ring with one generation, which is a node before any rotation. */
const only =
    (value: string | null): (() => SealingRing | null) =>
    () =>
        value === null ? null : { generation: 1, value, previous: [] }

/** The old synchronous secret box over a root ring (the pre-per-purpose implementation). */
const oldBoxFor = (ring: SealingRing): SyncSecretBox => {
    const rootsByGeneration: Record<number, Redacted.Redacted> = {
        [ring.generation]: Redacted.make(ring.value),
    }
    for (const entry of ring.previous) {
        rootsByGeneration[entry.generation] = Redacted.make(entry.value)
    }
    return sync(
        makeSyncSecretBox({
            rootSecret: Redacted.make(ring.value),
            rootsByGeneration,
            generations: {
                column: {
                    current: ring.generation,
                    accepted: [
                        ring.generation,
                        ...ring.previous.map((entry) => entry.generation),
                    ],
                },
            },
        })
    )
}

describe('resolveSealer: the root is the platform secret, read at use time', () => {
    it('round-trips under a strong root (base64 is fine: no hex assumption)', () => {
        const sealer = resolveSealer(only(STRONG))
        const stored = sealer.seal('token')
        expect(stored.startsWith('enc:v1:')).toBe(true)
        expect(sealer.open(stored)).toBe('token')
    })

    it('reads the root when it is used, so a root that arrives after registration works', () => {
        let root: string | null = null
        const sealer = resolveSealer(() => only(root)())

        expect(() => sealer.seal('x')).toThrowError(
            /Encryption root unavailable/
        )
        root = STRONG
        expect(sealer.open(sealer.seal('x'))).toBe('x')
    })

    it('has no fallback key in any environment: no secret means no sealing and no opening', () => {
        const sealer = resolveSealer(() => null)
        expect(() => sealer.seal('x')).toThrowError(
            /Encryption root unavailable/
        )
        expect(() => sealer.open('enc:v1:{}')).toThrowError(
            /Encryption root unavailable/
        )
    })

    it('a different root cannot open what another sealed', () => {
        const stored = resolveSealer(only(STRONG)).seal('secret')
        expect(() => resolveSealer(only(OTHER_STRONG)).open(stored)).toThrow()
    })

    it.each([
        ['too short', 'short'],
        ['a placeholder', 'your-secure-auth-secret-here-0123456789abcdef'],
        ['a known fallback', 'fallback-auth-secret-fallback-auth-secret'],
        ['no variety', 'a'.repeat(64)],
    ])('refuses a root that is %s', (_label, secret) => {
        expect(() => resolveSealer(only(secret)).seal('x')).toThrow()
    })

    it('opens what an earlier generation sealed while it is accepted, and seals under the current one', () => {
        const before = resolveSealer(only(STRONG))
        const sealedBefore = before.seal('credential')

        const rotated = resolveSealer(() => ({
            generation: 2,
            value: OTHER_STRONG,
            previous: [{ generation: 1, value: STRONG }],
        }))

        expect(rotated.open(sealedBefore)).toBe('credential')
        const sealedAfter = rotated.seal('credential')
        expect(JSON.stringify(sealedAfter)).toContain('column:2')
        // A node that has not adopted the rotation cannot open what was sealed after it.
        expect(() => before.open(sealedAfter)).toThrow()
    })

    it('stops opening an earlier generation once it is retired', () => {
        const sealedBefore = resolveSealer(only(STRONG)).seal('credential')
        const retired = resolveSealer(() => ({
            generation: 2,
            value: OTHER_STRONG,
            previous: [],
        }))

        expect(() => retired.open(sealedBefore)).toThrow()
    })

    it('accepts the 64 hex characters a node generates for itself', () => {
        const generated = randomBytes(32).toString('hex')
        const sealer = resolveSealer(only(generated))
        expect(sealer.open(sealer.seal('v'))).toBe('v')
    })

    it('interoperates with makeSyncSecretBox under the same root ring', () => {
        const ring: SealingRing = {
            generation: 1,
            value: STRONG,
            previous: [],
        }
        const oldBox = oldBoxFor(ring)
        const oldStored = sync(oldBox.seal('sealed-by-old'))
        const sealer = resolveSealer(only(STRONG))
        expect(sealer.open(oldStored)).toBe('sealed-by-old')

        const newStored = sealer.seal('sealed-by-new')
        expect(sync(oldBox.open(newStored))).toBe('sealed-by-new')
    })
})

describe('deriveColumnKeyRing: validated root-to-column derivation', () => {
    it('derives the column ring for a strong root and refuses weak roots', () => {
        const root: SealingRing = {
            generation: 1,
            value: STRONG,
            previous: [],
        }
        expect(deriveColumnKeyRing(root)).toEqual(
            derivePurposeKeyRing(root, 'column')
        )
        expect(() =>
            deriveColumnKeyRing({ generation: 1, value: 'short', previous: [] })
        ).toThrowError(/root secret/)
        expect(() =>
            deriveColumnKeyRing({
                generation: 2,
                value: STRONG,
                previous: [{ generation: 1, value: 'a'.repeat(64) }],
            })
        ).toThrowError(/root secret/)
        expect(() =>
            deriveColumnKeyRing({
                generation: 1,
                value: 'your-secure-auth-secret-here-0123456789abcdef',
                previous: [],
            })
        ).toThrowError(/placeholder/)
    })
})

describe('resolveColumnSealer: direct column keys from derivePurposeKeyRing', () => {
    it('opens makeSyncSecretBox ciphertext and round-trips with the derived column ring', () => {
        const ring: SealingRing = {
            generation: 1,
            value: STRONG,
            previous: [],
        }
        const columnRing = derivePurposeKeyRing(ring, 'column')
        const oldBox = oldBoxFor(ring)
        const oldStored = sync(oldBox.seal('from-old-box'))
        const sealer = resolveColumnSealer(() => columnRing)

        expect(sealer.open(oldStored)).toBe('from-old-box')
        const fresh = sealer.seal('from-column-sealer')
        expect(parseSealedText(fresh)).toMatchObject({
            v: 1,
            kid: 'column:1',
        })
        expect(sealer.open(fresh)).toBe('from-column-sealer')
        expect(sync(oldBox.open(fresh))).toBe('from-column-sealer')
    })

    it('keeps accepted previous generations open and fails a retired generation', () => {
        const oldRing: SealingRing = {
            generation: 1,
            value: STRONG,
            previous: [],
        }
        const sealedGen1 = sync(oldBoxFor(oldRing).seal('old-gen'))

        const rotated: SealingRing = {
            generation: 2,
            value: OTHER_STRONG,
            previous: [{ generation: 1, value: STRONG }],
        }
        const rotatedSealer = resolveColumnSealer(() =>
            derivePurposeKeyRing(rotated, 'column')
        )
        expect(rotatedSealer.open(sealedGen1)).toBe('old-gen')
        expect(parseSealedText(rotatedSealer.seal('new-gen'))).toMatchObject({
            kid: 'column:2',
        })

        const retired: SealingRing = {
            generation: 2,
            value: OTHER_STRONG,
            previous: [],
        }
        expect(() =>
            resolveColumnSealer(() =>
                derivePurposeKeyRing(retired, 'column')
            ).open(sealedGen1)
        ).toThrow()
        expect(() => resolveSealer(() => retired).open(sealedGen1)).toThrow()
        expect(() => resolveColumnSealer(() => null).seal('none')).toThrowError(
            /Encryption root unavailable/
        )
    })

    it('rejects malformed column keys and duplicate generations', () => {
        expect(() =>
            resolveColumnSealer(() => ({
                generation: 1,
                current: 'not-hex',
                previous: [],
            })).seal('x')
        ).toThrowError(/Invalid column key/)
        expect(() =>
            resolveColumnSealer(() => ({
                generation: 1,
                current: HEX_SECRET,
                previous: [{ generation: 1, key: HEX_SECRET }],
            })).seal('x')
        ).toThrowError(/Duplicate column key generation/)
    })
})

describe('legacyRootFrom: what an upgraded install may bring along', () => {
    it('prefers DEPLOYER_ROOT_SECRET over AUTH_SECRET', () => {
        expect(
            legacyRootFrom({
                DEPLOYER_ROOT_SECRET: STRONG,
                AUTH_SECRET: OTHER_STRONG,
            })
        ).toBe(STRONG)
        expect(legacyRootFrom({ AUTH_SECRET: OTHER_STRONG })).toBe(OTHER_STRONG)
    })

    it('skips a weak value and falls through to the next, or to nothing', () => {
        expect(
            legacyRootFrom({
                DEPLOYER_ROOT_SECRET: 'short',
                AUTH_SECRET: OTHER_STRONG,
            })
        ).toBe(OTHER_STRONG)
        expect(
            legacyRootFrom({ AUTH_SECRET: 'fallback-auth-secret' })
        ).toBeNull()
        expect(legacyRootFrom({ DEPLOYER_ROOT_SECRET: '   ' })).toBeNull()
        expect(legacyRootFrom({})).toBeNull()
    })
})

describe('registerSchemaCodecs: compatibility with rows written by the old codec', () => {
    beforeEach(() => {
        vi.stubEnv('NODE_ENV', 'production')
        vi.stubEnv('AUTH_SECRET', HEX_SECRET)
        bindEncryptionRoot(only(STRONG))
    })

    afterEach(() => {
        vi.unstubAllEnvs()
        bindEncryptionRoot(() => null)
        // Leave the module-level registry in a harmless state for other suites in this worker.
        configureSchemaCodecs({
            encryption: { resolveKey: () => Buffer.alloc(32, 7) },
        })
    })

    it('reads legacy rows (key = AUTH_SECRET as hex) and writes only the sealed form', () => {
        const legacyRow = oldEncrypt(
            'old-github-private-key',
            Buffer.from(HEX_SECRET, 'hex')
        )

        registerSchemaCodecs()

        expect(isSealedValue(legacyRow)).toBe(false)
        expect(decryptSecret(legacyRow)).toBe('old-github-private-key')
        const fresh = encryptSecret('new-github-private-key')
        expect(isSealedValue(fresh)).toBe(true)
        expect(fresh).not.toContain('new-github')
        expect(decryptSecret(fresh)).toBe('new-github-private-key')
    })

    it('reads rows that were written under an EMPTY key (non-hex AUTH_SECRET), the SEC-016 case', () => {
        vi.stubEnv('AUTH_SECRET', STRONG) // base64: parsed as hex it is empty
        const legacyRow = oldEncrypt(
            'exposed-dns-token',
            Buffer.from(STRONG, 'hex')
        )
        expect(Buffer.from(STRONG, 'hex').length).toBe(0)

        registerSchemaCodecs()

        expect(decryptSecret(legacyRow)).toBe('exposed-dns-token')
    })

    it('registering needs no secret: sealing waits for the root and says so until it is bound', () => {
        bindEncryptionRoot(() => null)

        expect(() => {
            registerSchemaCodecs()
        }).not.toThrow()
        // The registry wraps the cause (and logs it); what matters is that it fails instead of writing plaintext.
        expect(() => encryptSecret('too early')).toThrowError(
            'Failed to encrypt data'
        )
    })

    it('seals and opens under a bound column key ring, interoperating with makeSyncSecretBox', () => {
        const ring: SealingRing = { generation: 1, value: STRONG, previous: [] }
        const oldBox = oldBoxFor(ring)
        const oldStored = sync(oldBox.seal('from-old-column'))

        bindColumnKeySource(() => derivePurposeKeyRing(ring, 'column'))
        registerSchemaCodecs()

        expect(decryptSecret(oldStored)).toBe('from-old-column')
        const fresh = encryptSecret('from-new-column')
        expect(isSealedValue(fresh)).toBe(true)
        expect(decryptSecret(fresh)).toBe('from-new-column')
        expect(sync(oldBox.open(fresh))).toBe('from-new-column')
    })
})

describe("the REAL schema's encrypted columns use the registry that registerSchemaCodecs configures", () => {
    /**
     * Regression guard. When `@deployer/schema`'s built chunks imported the registry through the
     * package's own name, Bun resolved that specifier to the SOURCE file (via the package's
     * tsconfig `paths`) while consumers got the DIST file: two copies of the module-level
     * registry, one configured and one not. Every real column then threw "used before the
     * encryption key was configured". Tables built inside a spec cannot catch that; the real
     * schema can.
     */
    beforeEach(() => {
        vi.stubEnv('NODE_ENV', 'production')
        vi.stubEnv('AUTH_SECRET', HEX_SECRET)
        bindEncryptionRoot(only(STRONG))
        registerSchemaCodecs()
    })

    afterEach(() => {
        vi.unstubAllEnvs()
        bindEncryptionRoot(() => null)
        configureSchemaCodecs({
            encryption: { resolveKey: () => Buffer.alloc(32, 7) },
        })
    })

    it('finds the encrypted columns, so none is bound to an unconfigured copy of the registry', () => {
        const { targets, skipped } = findEncryptedColumns(globalSchema)

        expect(skipped).toEqual([])
        // 11 at the time of writing; the point is "all of them", not the exact count.
        expect(targets.length).toBeGreaterThanOrEqual(11)
        expect(targets.map((t) => `${t.table}.${t.column}`)).toEqual(
            expect.arrayContaining([
                'environment_variables.value',
                'dns_providers.credentials',
                'github_apps.private_key',
                'webhooks.secret',
            ])
        )
    })
})
