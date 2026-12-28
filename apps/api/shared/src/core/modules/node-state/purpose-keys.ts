import { createHash, hkdfSync } from 'node:crypto'

/**
 * Per-purpose key derivation (projection v2/v3).
 *
 * One root secret per generation derives independent keys for each purpose with HKDF-SHA256:
 * salt `deployer/key-ring/v1`, info `${purpose}:${generation}`. This is the same derivation the
 * Effect `KeyRing` / sync secret box uses, so `column` keys are byte-identical to the keys
 * existing sealed columns were written under.
 *
 * `sso-legacy` is the documented compatibility purpose: its key is the pre-purpose-key SSO
 * envelope key `sha256(root + ':deployer:sso-secret:v1')`, never an HKDF key and never used for
 * new sealing. It exists only so already-sealed SSO client-secret envelopes can still be opened.
 */
export const PURPOSE_KEY_VERSION = 'v1' as const

export const PURPOSE_NAMES = [
    'session',
    'column',
    'claim',
    'ingress',
    'workload',
    'backup',
    'sso',
    'sso-legacy',
] as const

/** The five purposes carried by the legacy single-file projection v2. */
export const LEGACY_V2_PURPOSE_NAMES = [
    'session',
    'column',
    'claim',
    'ingress',
    'workload',
] as const

export type PurposeName = (typeof PURPOSE_NAMES)[number]

export type PurposeKeyEntry = {
    readonly generation: number
    readonly key: string
}

export type PurposeKeyRing = {
    readonly generation: number
    readonly current: string
    readonly previous: readonly PurposeKeyEntry[]
}

export type RootSecretRing = {
    readonly generation: number
    readonly value: string
    readonly previous: readonly {
        readonly generation: number
        readonly value: string
    }[]
}

const SALT = Buffer.from(`deployer/key-ring/${PURPOSE_KEY_VERSION}`, 'utf8')

const validateGeneration = (generation: number): void => {
    if (!Number.isInteger(generation) || generation < 1) {
        throw new Error('generation must be a positive integer')
    }
}

const validateRoot = (root: string): void => {
    if (typeof root !== 'string' || root.trim().length === 0) {
        throw new Error('root secret must not be empty')
    }
}

const validateRootRing = (rootRing: RootSecretRing): void => {
    validateGeneration(rootRing.generation)
    validateRoot(rootRing.value)
    for (const entry of rootRing.previous) {
        validateGeneration(entry.generation)
        validateRoot(entry.value)
    }
}

export function derivePurposeKey(
    root: string,
    purpose: PurposeName,
    generation: number
): string {
    if (!(PURPOSE_NAMES as readonly string[]).includes(purpose)) {
        throw new Error('unknown purpose')
    }
    validateGeneration(generation)
    validateRoot(root)
    if (purpose === 'sso-legacy') {
        return createHash('sha256')
            .update(`${root}:deployer:sso-secret:v1`)
            .digest('hex')
    }
    return Buffer.from(
        hkdfSync(
            'sha256',
            Buffer.from(root, 'utf8'),
            SALT,
            Buffer.from(`${purpose}:${String(generation)}`, 'utf8'),
            32
        )
    ).toString('hex')
}

export function derivePurposeKeyRing(
    rootRing: RootSecretRing,
    purpose: PurposeName
): PurposeKeyRing {
    validateRootRing(rootRing)
    return {
        generation: rootRing.generation,
        current: derivePurposeKey(rootRing.value, purpose, rootRing.generation),
        previous: rootRing.previous.map((entry) => ({
            generation: entry.generation,
            key: derivePurposeKey(entry.value, purpose, entry.generation),
        })),
    }
}

export function derivePurposeKeys(
    rootRing: RootSecretRing
): Record<PurposeName, PurposeKeyRing> {
    const keys = {} as Record<PurposeName, PurposeKeyRing>
    for (const purpose of PURPOSE_NAMES) {
        keys[purpose] = derivePurposeKeyRing(rootRing, purpose)
    }
    return keys
}

/**
 * The raw root ring as keys: the pre-v2 compatibility mapping where the platform root was used
 * directly for every purpose (legacy `off`/`prefer` sources).
 */
export function legacyPurposeKeyRing(rootRing: RootSecretRing): PurposeKeyRing {
    validateRootRing(rootRing)
    return {
        generation: rootRing.generation,
        current: rootRing.value,
        previous: rootRing.previous.map((entry) => ({
            generation: entry.generation,
            key: entry.value,
        })),
    }
}
