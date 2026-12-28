import {
    createCipheriv,
    createDecipheriv,
    randomBytes,
    scryptSync,
} from 'node:crypto'

import { Logger } from '@nestjs/common'

import {
    b64,
    COLUMN_CODEC_AAD,
    encodeAad,
    NONCE_BYTES,
    parseSealedText,
    sealedToText,
    TAG_BYTES,
    unb64,
} from '@deployer/effect-infra'
import { validateApiEnvPath } from '@deployer/env'
import {
    configureSchemaCodecs,
    type EncryptedTextKeyProvider,
    type EncryptedTextSealer,
    type TraefikConfigCodec,
} from '@deployer/schema/codecs/codec-registry'

import type { PurposeKeyRing } from '../../core/modules/node-state/purpose-keys'
import { TraefikConfigBuilder } from '../../core/modules/traefik/config-builder/builders'

import {
    deriveColumnKeyRing,
    missingRootError,
    type RootSource,
} from './sealing'

export {
    deriveColumnKeyRing,
    legacyRootFrom,
    type LegacyRootEnv,
    type RootSource,
    type SealingRing,
} from './sealing'

const logger = new Logger('SchemaCodecs')

/**
 * The APP half of the schema codecs: where the encryption key comes from, and
 * which traefik builder the config column uses.
 *
 * WHY THIS LIVES IN THE APP
 * Both answers are application POLICY, not schema mechanics. The key policy in
 * particular is security-sensitive: a missing `AUTH_SECRET` is a HARD BOOT
 * FAILURE in production (an in-source fallback key would make every stored
 * ciphertext decryptable by anyone with repo access). A shared schema package
 * cannot make that call. The sealing root is the node's platform secret; only the
 * LEGACY reader below still reads the environment.
 *
 * The package declares what it needs; this file is what it gets.
 */

/**
 * LEGACY key: used ONLY to read rows written before the sealing codec existed
 * (`salt:iv:tag:data`). Nothing is written with it any more.
 *
 * It is deliberately left byte-for-byte as it was, including its flaw: the key is
 * `Buffer.from(AUTH_SECRET, "hex")`, which is EMPTY for a non-hex secret (SEC-016). Old
 * rows must stay readable exactly as they were written; the reseal command rewrites them
 * under the real key, and this provider is deleted once it reports zero legacy rows.
 *
 * Validated through the shared env schema so a malformed secret fails with the
 * schema's message rather than a cryptic crypto error later.
 */
const legacyKeyProvider: EncryptedTextKeyProvider = {
    resolveKey(): Buffer {
        // `AUTH_SECRET` is OPTIONAL in the shared env schema, so the validated
        // value can legitimately be undefined — that is the "not configured"
        // case the fallback below handles, not an invariant to assert.
        const secret = process.env.AUTH_SECRET
            ? validateApiEnvPath(process.env.AUTH_SECRET, 'AUTH_SECRET')
            : undefined
        if (secret !== undefined && secret !== '') {
            return Buffer.from(secret, 'hex')
        }

        // Fail fast: never run production with an in-source fallback key — any
        // ciphertext written under it is trivially decryptable.
        if (process.env.NODE_ENV === 'production') {
            throw new Error(
                'Encryption key (AUTH_SECRET) is required in production — refusing to boot'
            )
        }

        logger.warn(
            '⚠️  AUTH_SECRET not found. PRODUCTION WILL REFUSE TO BOOT — this shows because ' +
                'non-production environments (dev/test) use a temporary key, which is NOT secure. ' +
                "Generate a key with: node -e \"console.log(require('crypto').randomBytes(32).toString('hex'))\""
        )
        return scryptSync('temporary-fallback-key', 'salt', 32)
    },
}

/**
 * The direct AES-256-GCM sealer for column codecs over an already-derived purpose ring.
 *
 * Byte-format compatible with `makeSyncSecretBox`: kid `column:<gen>`, AAD from the shared
 * `encodeAad(kid, COLUMN_CODEC_AAD)`, and `sealedToText({ v: 1, kid, nonce, ct })` with
 * ciphertext||tag in `ct`. Keys are 64 lowercase hex characters (32 bytes).
 */
function directColumnSealer(ring: PurposeKeyRing): EncryptedTextSealer {
    if (!Number.isInteger(ring.generation) || ring.generation < 1) {
        throw new Error('Invalid column key ring generation')
    }
    const keys = new Map<string, Buffer>()
    const addKey = (generation: number, key: string): void => {
        if (!Number.isInteger(generation) || generation < 1) {
            throw new Error('Invalid column key generation')
        }
        const kid = `column:${String(generation)}`
        if (keys.has(kid)) {
            throw new Error('Duplicate column key generation')
        }
        if (!/^[0-9a-f]{64}$/.test(key)) {
            throw new Error(
                'Invalid column key: expected 64 lowercase hexadecimal characters'
            )
        }
        keys.set(kid, Buffer.from(key, 'hex'))
    }
    addKey(ring.generation, ring.current)
    for (const entry of ring.previous) addKey(entry.generation, entry.key)

    const currentKid = `column:${String(ring.generation)}`
    const currentKey = keys.get(currentKid)
    if (currentKey === undefined) {
        throw new Error('Column key ring has no current key')
    }

    return {
        seal: (plaintext: string): string => {
            const nonce = randomBytes(NONCE_BYTES)
            const cipher = createCipheriv('aes-256-gcm', currentKey, nonce)
            cipher.setAAD(encodeAad(currentKid, COLUMN_CODEC_AAD))
            const body = Buffer.concat([
                cipher.update(plaintext, 'utf8'),
                cipher.final(),
            ])
            // Same layout as WebCrypto AES-GCM: ciphertext followed by the 16-byte tag.
            const ct = Buffer.concat([body, cipher.getAuthTag()])
            return sealedToText({
                v: 1,
                kid: currentKid,
                nonce: b64(nonce),
                ct: b64(ct),
            })
        },
        open: (stored: string): string => {
            const box = parseSealedText(stored)
            if (box === undefined) {
                throw new Error('Invalid sealed column value')
            }
            const key = keys.get(box.kid)
            if (key === undefined) {
                throw new Error(`Unknown column key id: ${box.kid}`)
            }
            const nonce = unb64(box.nonce)
            const ct = unb64(box.ct)
            if (
                nonce === undefined ||
                ct === undefined ||
                nonce.length !== NONCE_BYTES ||
                ct.length < TAG_BYTES
            ) {
                throw new Error('Invalid sealed column value')
            }
            // GCM cannot tell a wrong AAD from tampering or a wrong key: one error, no detail.
            try {
                const decipher = createDecipheriv('aes-256-gcm', key, nonce)
                decipher.setAAD(encodeAad(box.kid, COLUMN_CODEC_AAD))
                decipher.setAuthTag(
                    Buffer.from(ct.subarray(ct.length - TAG_BYTES))
                )
                return Buffer.concat([
                    decipher.update(ct.subarray(0, ct.length - TAG_BYTES)),
                    decipher.final(),
                ]).toString('utf8')
            } catch {
                throw new Error('Failed to open sealed column value')
            }
        },
    }
}

/**
 * Build the sealing codec over final column keys: the key ring that protects NEW writes is the
 * node's per-purpose `column` ring, read when a value is sealed or opened rather than when the codecs
 * are registered. Registration runs at module load, before the node's config can be read; a drizzle
 * column codec is synchronous, so the source is a synchronous reader of the snapshot/projection the
 * node keeps.
 *
 * The ring is a ring of generations: new values are sealed under the current generation (`column:N`),
 * and a value sealed under an earlier generation still opens while that generation is accepted.
 * Retiring a generation is what makes its rows unreadable, so it is an operator's act, after the reseal.
 *
 * There is no fallback key, in any environment: a node with no column key cannot seal or open anything,
 * and says so. Root-source callers validate weak roots before deriving keys.
 */
export function resolveColumnSealer(
    source: () => PurposeKeyRing | null
): EncryptedTextSealer {
    let current: {
        readonly key: string
        readonly sealer: EncryptedTextSealer
    } | null = null
    const sealer = (): EncryptedTextSealer => {
        const ring = source()
        if (ring === null || ring.current === '') {
            throw missingRootError()
        }
        const key = JSON.stringify(ring)
        if (current?.key !== key) {
            current = { key, sealer: directColumnSealer(ring) }
        }
        return current.sealer
    }
    return {
        seal: (plaintext) => sealer().seal(plaintext),
        open: (stored) => sealer().open(stored),
    }
}

/**
 * Compatibility root-ring entry point: derives the `column` purpose keys from the root ring (same
 * HKDF salt/info as the legacy sync secret box) and seals directly with them. Weak roots are refused.
 */
export function resolveSealer(source: RootSource): EncryptedTextSealer {
    return resolveColumnSealer(() => {
        const ring = source()
        if (ring === null || ring.value === '') return null
        return deriveColumnKeyRing(ring)
    })
}

let boundColumnSource: () => PurposeKeyRing | null = () => null

/**
 * Legacy binding: tells the codecs where the node's platform ROOT ring is. The column keys are derived
 * from it (`column` purpose) at use time, so existing root-backed callers keep working.
 */
export function bindEncryptionRoot(source: RootSource): void {
    boundColumnSource = () => {
        const ring = source()
        if (ring === null || ring.value === '') return null
        return deriveColumnKeyRing(ring)
    }
}

/** Tells the codecs where the node's final `column` purpose key ring is (projection v2 path). */
export function bindColumnKeySource(source: () => PurposeKeyRing | null): void {
    boundColumnSource = source
}

/**
 * The traefik config builder, as the schema's `jsonb` column needs it.
 *
 * `load` accepts both a stored JSON string and an already-parsed object, which
 * is what the column receives depending on the driver path.
 */
const traefikConfigCodec: TraefikConfigCodec<TraefikConfigBuilder> = {
    // `load` accepts a stored JSON string OR an already-parsed object, which is
    // what the column receives depending on the driver path.
    load: (value: string | object) =>
        TraefikConfigBuilder.load(
            typeof value === 'string' ? value : JSON.stringify(value)
        ),
    empty: () => new TraefikConfigBuilder(),
    build: (builder: TraefikConfigBuilder) => builder.build(),
}

/**
 * Wire the schema codecs. MUST run before the first query touches an encrypted
 * or traefik-config column; the package throws a named error if it does not.
 */
export function registerSchemaCodecs(): void {
    configureSchemaCodecs({
        // Reads of rows written by the old codec.
        encryption: legacyKeyProvider,
        // Every write, and every read of a sealed value, under the node's column key ring (bound once it can be read).
        sealing: resolveColumnSealer(() => boundColumnSource()),
        traefik: traefikConfigCodec,
    })
}
