import { createHmac, sign, verify, type KeyObject } from 'node:crypto'

import z from 'zod/v4'

import { claimKeyPairFromSeed } from './actor-claim'

/** A session token covers one API call; a short TTL limits replay of a captured token. */
export const SESSION_TOKEN_TTL_SECONDS = 60

/** The single API audience accepted by default session-token verification. */
export const SESSION_TOKEN_AUDIENCE = 'deployer-api'

/** Header a peer presents the session token in. */
export const SESSION_TOKEN_HEADER = 'x-deployer-session-token'

/** Cookie the BFF keeps the session token in. */
export const SESSION_TOKEN_COOKIE = 'deployer.session_token'

/** Tolerated clock difference between minting and verifying processes, applied to `iat` only. */
const CLOCK_SKEW_SECONDS = 5

/**
 * Domain separation: the same shared secret derives actor-claim and session-token keys, so the HMAC labels must
 * never collide. Changing this label is a key-format break.
 */
const SESSION_TOKEN_SEED_LABEL = 'deployer:session-token:v1:seed'

export interface SessionTokenKeyPair {
    readonly generation: number
    readonly privateKey: KeyObject
    readonly publicKey: KeyObject
}

export interface SessionTokenKeyRing {
    readonly generation: number
    readonly current: string
    readonly previous: readonly {
        readonly generation: number
        readonly key: string
    }[]
}

export const sessionTokenClaimsSchema = z.object({
    v: z.literal(1),
    kind: z.literal('session'),
    /** The user id. */
    sub: z.string().min(1),
    /** Platform role at mint time; grants are resolved server-side, not from here. */
    role: z.string().nullable(),
    /** The effective organization at mint time; optional for rolling compatibility. */
    org: z.string().min(1).max(64).nullable().optional(),
    /** The Better Auth session id this token projects. */
    sid: z.string().min(1),
    /** Better Auth session row expiry (epoch seconds); checked on every verify. */
    sidExpiresAt: z.number().int(),
    /** Intended service audience; a token for one hop cannot replay against another. */
    aud: z.string().min(1),
    iat: z.number().int(),
    exp: z.number().int(),
    /** Authorization epoch at mint time; `null` means no epoch was available when minted. */
    epoch: z.number().int().min(0).nullable(),
    twoFactorEnabled: z.boolean(),
    banned: z.boolean().nullable(),
    impersonatedBy: z.string().nullable(),
    mfa: z.object({ totp: z.boolean(), passkey: z.boolean() }),
    /**
     * Credential ceiling from an API-key session; `null` for a browser session. A local token verifier must
     * enforce this ceiling so resolving the token never elevates beyond the key's role, scope, or permissions.
     */
    apiKey: z
        .object({
            role: z.string().min(1).nullable(),
            scope: z.discriminatedUnion('type', [
                z.object({ type: z.literal('platform') }),
                z.object({
                    type: z.literal('project'),
                    projectId: z.string().min(1),
                }),
                z.object({
                    type: z.literal('environment'),
                    projectId: z.string().min(1),
                    environmentId: z.string().min(1),
                }),
            ]),
            permissions: z.array(z.string()).max(500),
            /** The key's organization; optional for rolling compatibility. */
            organizationId: z.string().min(1).max(64).nullable().optional(),
        })
        .nullable(),
})

export type SessionTokenClaims = z.infer<typeof sessionTokenClaimsSchema>

/** Strict header shape: reject anything that could select a different primitive or algorithm. */
const sessionTokenHeaderSchema = z
    .object({
        alg: z.literal('EdDSA'),
        typ: z.literal('dc-session'),
        v: z.literal(1),
        kid: z.string().min(1),
    })
    .strict()

function isPositiveInteger(value: number): boolean {
    return Number.isSafeInteger(value) && value > 0
}

/**
 * Derive a generation's Ed25519 keypair from the shared secret.
 *
 * The seed comes from a distinct HMAC label, so a session-token key never equals an actor-claim key derived from
 * the same secret. The generation travels in the header `kid`, not in the seed.
 */
export function sessionTokenKeyPair(
    secret: string,
    generation: number
): SessionTokenKeyPair {
    if (secret.length === 0) {
        throw new Error(
            'Cannot derive a session-token key from an empty secret'
        )
    }
    if (!isPositiveInteger(generation)) {
        throw new Error(
            'A session-token key generation must be a positive integer'
        )
    }
    const seed = createHmac('sha256', secret)
        .update(SESSION_TOKEN_SEED_LABEL)
        .digest()
    const pair = claimKeyPairFromSeed(seed)
    return {
        generation,
        privateKey: pair.privateKey,
        publicKey: pair.publicKey,
    }
}

/**
 * Expand a signed key ring into the active signing key and the verifier map.
 *
 * Only generations present in the ring enter `publicKeys`, keyed by `String(generation)`. Unknown `kid`s therefore
 * fail closed instead of falling back to the current key.
 */
export function sessionTokenRingKeys(ring: SessionTokenKeyRing): {
    readonly signing: SessionTokenKeyPair
    readonly publicKeys: ReadonlyMap<string, KeyObject>
} {
    if (!isPositiveInteger(ring.generation)) {
        throw new Error(
            'A session-token ring generation must be a positive integer'
        )
    }
    if (ring.current.length === 0) {
        throw new Error('A session-token ring current key must not be empty')
    }
    const seen = new Set<number>()
    const previous: SessionTokenKeyPair[] = []
    for (const entry of ring.previous) {
        if (
            !isPositiveInteger(entry.generation) ||
            entry.generation >= ring.generation
        ) {
            throw new Error(
                'A previous session-token generation must be positive and older than the current generation'
            )
        }
        if (seen.has(entry.generation)) {
            throw new Error('Previous session-token generations must be unique')
        }
        if (entry.key.length === 0) {
            throw new Error('A session-token ring key must not be empty')
        }
        seen.add(entry.generation)
        previous.push(sessionTokenKeyPair(entry.key, entry.generation))
    }

    const signing = sessionTokenKeyPair(ring.current, ring.generation)
    const publicKeys = new Map<string, KeyObject>()
    publicKeys.set(String(signing.generation), signing.publicKey)
    for (const pair of previous) {
        publicKeys.set(String(pair.generation), pair.publicKey)
    }
    return { signing, publicKeys }
}

/** Same opaque id shape as tenant-context: a letter or digit first, then `_`/`-`, at most 64 chars. */
const ORGANIZATION_ID_PATTERN = /^[A-Za-z0-9][A-Za-z0-9_-]{0,63}$/

function normalizedOrganizationClaim(
    value: string | null | undefined
): string | undefined {
    if (typeof value !== 'string') return undefined
    const trimmed = value.trim()
    return ORGANIZATION_ID_PATTERN.test(trimmed) ? trimmed : undefined
}

/**
 * Mint a compact token: `base64url(header).base64url(payload).base64url(signature)`.
 *
 * The claim carries the session's API-key credential ceiling (`role`, `scope`, `permissions`) when present, or
 * `null` for a browser session, so a service verifying the token locally cannot elevate past the key's authority.
 * Claims are schema-validated before signing so a malformed token cannot be minted. Validation errors are generic
 * and never echo claim values or key material.
 */
export function signSessionToken(
    input: {
        readonly sub: string
        readonly role: string | null
        /** Effective organization; omitted from claims when null/undefined. */
        readonly org?: string | null
        readonly sid: string
        readonly sidExpiresAt: number
        readonly epoch: number | null
        readonly twoFactorEnabled: boolean
        readonly banned: boolean | null
        readonly impersonatedBy: string | null
        readonly mfa: { readonly totp: boolean; readonly passkey: boolean }
        readonly apiKey?: {
            readonly role: string | null
            readonly scope:
                | { readonly type: 'platform' }
                | {
                      readonly type: 'project'
                      readonly projectId: string
                  }
                | {
                      readonly type: 'environment'
                      readonly projectId: string
                      readonly environmentId: string
                  }
            readonly permissions: readonly string[]
            /** The key's organization; omitted from claims when null/undefined. */
            readonly organizationId?: string | null
        } | null
    },
    key: SessionTokenKeyPair,
    options: {
        readonly now?: Date
        readonly ttlSeconds?: number
        readonly audience?: string
    } = {}
): string {
    if (!isPositiveInteger(key.generation)) {
        throw new Error('Invalid session-token key')
    }
    const ttlSeconds = options.ttlSeconds ?? SESSION_TOKEN_TTL_SECONDS
    if (!isPositiveInteger(ttlSeconds)) {
        throw new Error('Session-token TTL must be a positive integer')
    }

    const now = options.now ?? new Date()
    const iat = Math.floor(now.getTime() / 1000)
    const org = normalizedOrganizationClaim(input.org)
    const apiKeyOrganizationId = normalizedOrganizationClaim(
        input.apiKey?.organizationId
    )
    const apiKey =
        input.apiKey === undefined || input.apiKey === null
            ? null
            : {
                  role: input.apiKey.role,
                  scope: input.apiKey.scope,
                  permissions: [...input.apiKey.permissions],
                  ...(apiKeyOrganizationId === undefined
                      ? {}
                      : { organizationId: apiKeyOrganizationId }),
              }
    const claims: SessionTokenClaims = {
        v: 1,
        kind: 'session',
        sub: input.sub,
        role: input.role,
        ...(org === undefined ? {} : { org }),
        sid: input.sid,
        sidExpiresAt: input.sidExpiresAt,
        aud: options.audience ?? SESSION_TOKEN_AUDIENCE,
        iat,
        exp: iat + ttlSeconds,
        epoch: input.epoch,
        twoFactorEnabled: input.twoFactorEnabled,
        banned: input.banned,
        impersonatedBy: input.impersonatedBy,
        mfa: { totp: input.mfa.totp, passkey: input.mfa.passkey },
        apiKey,
    }
    const parsed = sessionTokenClaimsSchema.safeParse(claims)
    if (!parsed.success) {
        throw new Error('Invalid session-token claims')
    }

    const header = Buffer.from(
        JSON.stringify({
            alg: 'EdDSA',
            typ: 'dc-session',
            v: 1,
            kid: String(key.generation),
        })
    ).toString('base64url')
    const payload = Buffer.from(JSON.stringify(parsed.data)).toString(
        'base64url'
    )
    const signingInput = `${header}.${payload}`
    const signature = sign(
        null,
        Buffer.from(signingInput, 'utf8'),
        key.privateKey
    ).toString('base64url')
    return `${signingInput}.${signature}`
}

function decodeSegment(segment: string): Buffer | null {
    if (segment.length === 0 || !/^[A-Za-z0-9_-]+$/.test(segment)) return null
    const bytes = Buffer.from(segment, 'base64url')
    // Non-canonical base64url would give one token several textual forms; refuse them.
    return bytes.toString('base64url') === segment ? bytes : null
}

/**
 * Verify a session token, failing closed on every structural, cryptographic, timing, and revocation check.
 *
 * Order matters: the signature is checked over the raw header+payload BEFORE the payload is parsed as claims, so
 * no attacker-controlled claim is trusted. Reasons are coarse and never include token bytes or key material.
 *
 * `exp` is strict (no clock skew); skew only tolerates a slightly fast signer clock via `iat`. When `currentEpoch`
 * is omitted the epoch check is skipped (pure verification helper); when provided, `null` means the epoch store is
 * unavailable and the token is refused, and any mismatch (stale or ahead) is revoked.
 */
export function verifySessionToken(
    token: string,
    options: {
        readonly audience: string
        readonly publicKeys: ReadonlyMap<string, KeyObject>
        readonly now?: Date
        readonly clockSkewSeconds?: number
        readonly currentEpoch?: number | null
    }
):
    | { ok: true; claims: SessionTokenClaims; generation: number }
    | {
          ok: false
          reason:
              | 'malformed'
              | 'unknown_key'
              | 'bad_signature'
              | 'expired'
              | 'session_expired'
              | 'not_yet_valid'
              | 'wrong_audience'
              | 'epoch_missing'
              | 'epoch_unavailable'
              | 'revoked'
      } {
    const parts = token.split('.')
    if (parts.length !== 3) return { ok: false, reason: 'malformed' }
    const [headerSegment, payloadSegment, signatureSegment] = parts
    if (!headerSegment || !payloadSegment || !signatureSegment) {
        return { ok: false, reason: 'malformed' }
    }

    const headerBytes = decodeSegment(headerSegment)
    const payloadBytes = decodeSegment(payloadSegment)
    const signatureBytes = decodeSegment(signatureSegment)
    if (!headerBytes || !payloadBytes || !signatureBytes) {
        return { ok: false, reason: 'malformed' }
    }
    if (signatureBytes.length !== 64) {
        return { ok: false, reason: 'malformed' }
    }

    let decodedHeader: unknown
    try {
        decodedHeader = JSON.parse(headerBytes.toString('utf8'))
    } catch {
        return { ok: false, reason: 'malformed' }
    }
    const header = sessionTokenHeaderSchema.safeParse(decodedHeader)
    if (!header.success) return { ok: false, reason: 'malformed' }

    const generation = Number(header.data.kid)
    if (
        !isPositiveInteger(generation) ||
        String(generation) !== header.data.kid
    ) {
        return { ok: false, reason: 'malformed' }
    }
    const publicKey = options.publicKeys.get(header.data.kid)
    if (publicKey === undefined) {
        return { ok: false, reason: 'unknown_key' }
    }

    let signatureValid = false
    try {
        signatureValid = verify(
            null,
            Buffer.from(`${headerSegment}.${payloadSegment}`, 'utf8'),
            publicKey,
            signatureBytes
        )
    } catch {
        // A verifier throw is an invalid signature; the initial false stands.
    }
    if (!signatureValid) return { ok: false, reason: 'bad_signature' }

    let decodedPayload: unknown
    try {
        decodedPayload = JSON.parse(payloadBytes.toString('utf8'))
    } catch {
        return { ok: false, reason: 'malformed' }
    }
    const parsed = sessionTokenClaimsSchema.safeParse(decodedPayload)
    if (!parsed.success) return { ok: false, reason: 'malformed' }
    const claims = parsed.data

    if (claims.aud !== options.audience) {
        return { ok: false, reason: 'wrong_audience' }
    }

    const nowSec = Math.floor((options.now ?? new Date()).getTime() / 1000)
    const skewSeconds = options.clockSkewSeconds ?? CLOCK_SKEW_SECONDS
    if (claims.exp <= nowSec) return { ok: false, reason: 'expired' }
    if (claims.iat > nowSec + skewSeconds) {
        return { ok: false, reason: 'not_yet_valid' }
    }
    if (claims.sidExpiresAt <= nowSec) {
        return { ok: false, reason: 'session_expired' }
    }

    if (options.currentEpoch !== undefined) {
        if (options.currentEpoch === null) {
            return { ok: false, reason: 'epoch_unavailable' }
        }
        if (claims.epoch === null) {
            return { ok: false, reason: 'epoch_missing' }
        }
        if (claims.epoch !== options.currentEpoch) {
            return { ok: false, reason: 'revoked' }
        }
    }

    return { ok: true, claims, generation }
}
