import {
    createHmac,
    createPrivateKey,
    createPublicKey,
    randomUUID,
    sign,
    verify,
    type KeyObject,
} from 'node:crypto'

import z from 'zod/v4'

import { isPermission } from '../authz/definition'

import { CLAIM_HEADER } from './claim-header'

import type {
    CredentialConstraint,
    CredentialScope,
    MfaMethods,
} from '../authz/actor/actor'
import type { Permission } from '../authz/definition'

/**
 * The ACTOR CLAIM: what the BFF tells a service about the caller (`AUTH-057`, `ARCH-054`, `SEC-030`).
 *
 * ── WHY A SIGNED CLAIM ──────────────────────────────────────────────────────
 * The BFF calls services itself, so the browser's request stops at the BFF. Forwarding the cookie made every
 * service re-resolve the session with the same secret (a second auth stack per service), and a stolen cookie
 * was accepted by any `svc-*` port. A claim states the identity ONCE, bound to the service it is for.
 *
 * ── WHAT IT BINDS ───────────────────────────────────────────────────────────
 * - `aud`: the service the claim is addressed to. A claim captured on one hop does not replay against another.
 * - `exp`: 30 s for an actor claim, 60 s for a service token. Enforced at MINT and again at VERIFY (`exp - iat`
 *   above the cap is refused), so a signer bug cannot mint a long-lived one.
 * - `jti`: single use. `verifyClaim` refuses a claim the replay guard already saw.
 * - Permissions are NOT in the claim: a service resolves grants from the shared database, so revocation is
 *   immediate and the claim stays small.
 *
 * ── ONE FORMAT, TWO KINDS ───────────────────────────────────────────────────
 * `kind: 'actor'` is a user-originated call (credential and assurance travel with it). `kind: 'service'` is a
 * background/system caller, which has no user and no cookie (`ARCH-056`). Both are the same compact token, so a
 * verifier parses once.
 */

/** The header a peer presents a claim in. One header for both kinds: the claim says which it is. */
export { CLAIM_HEADER }

/** A user claim must survive one call; the call takes milliseconds. */
export const ACTOR_CLAIM_TTL_SECONDS = 30

/** A service token covers one fan-out, same reasoning. */
export const SERVICE_TOKEN_TTL_SECONDS = 60

/** Tolerated clock difference between the minting and verifying process. */
const CLOCK_SKEW_SECONDS = 5

/** `base64url({"alg":"EdDSA","typ":"dc-claim","v":1})`, precomputed so the signer cannot drift from the verifier. */
const CLAIM_HEADER_SEGMENT = Buffer.from(
    JSON.stringify({ alg: 'EdDSA', typ: 'dc-claim', v: 1 })
).toString('base64url')

const credentialScopeSchema = z.discriminatedUnion('type', [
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
])

/**
 * The API-key ceiling, as the claim carries it (`AUTH-056`, `AUTH-061`).
 *
 * It travels with the actor because a service resolves GRANTS from the shared database but has no `apikey` row of its
 * own. The scope is part of the claim for the same reason: a project key's role string cannot say "only project P".
 */
const credentialClaimSchema = z.object({
    /** The key's role ceiling; null for a row minted before ceilings existed. */
    role: z.string().min(1).nullable(),
    scope: credentialScopeSchema,
    /** The permission strings the key recorded. Absent means "the role's own set" (legacy). */
    permissions: z.array(z.string()).max(500).optional(),
})

const actorClaimSchema = z.object({
    v: z.literal(1),
    kind: z.literal('actor'),
    /** The user id. */
    sub: z.string().min(1),
    /** The platform role, for the gate's `{ id, role }`. Grants are resolved from the database, not from here. */
    role: z.string().min(1),
    /** The effective organization, when the caller acts inside one. */
    org: z.string().min(1).max(64).optional(),
    /** The session the proof is bound to. */
    sid: z.string().min(1),
    /** How the user proved it, so a service can tell a session from an API key. */
    cred: z.enum(['session', 'api_token', 'device_session']),
    /** Authenticator assurance level. */
    aal: z.number().int().min(0).max(3),
    authTime: z.string().optional(),
    stepUpAt: z.string().optional(),
    /** The scoped ceiling an API key carries; absent for a browser session. */
    credential: credentialClaimSchema.optional(),
    /** The account's enrolled second factors (`AUTH-064`), so a peer can enforce the policy without identity's rows. */
    mfa: z.object({ totp: z.boolean(), passkey: z.boolean() }).optional(),
    /** The people this call acts for, when the BFF is delegating on their behalf. */
    obo: z
        .array(z.object({ id: z.string(), principal: z.string() }))
        .optional(),
    /** The inbound BFF request id, for audit correlation. */
    req: z.string().optional(),
    /** Which service the claim is for. */
    aud: z.string().min(1),
    iat: z.number(),
    exp: z.number(),
    jti: z.string().min(1),
})

const serviceClaimSchema = z.object({
    v: z.literal(1),
    kind: z.literal('service'),
    /** The service principal, e.g. `svc-project`. */
    sub: z.string().min(1),
    role: z.literal('service'),
    /** Which service the claim is for. */
    aud: z.string().min(1),
    iat: z.number(),
    exp: z.number(),
    jti: z.string().min(1),
})

export const claimSchema = z.discriminatedUnion('kind', [
    actorClaimSchema,
    serviceClaimSchema,
])

export type ActorClaim = z.infer<typeof actorClaimSchema>
export type ServiceClaim = z.infer<typeof serviceClaimSchema>
export type Claim = z.infer<typeof claimSchema>

/** What an actor claim is minted from: the caller, not the audience or the timing. */
export interface ActorClaimSubject {
    readonly id: string
    readonly role: string
    /** The authoritative effective organization, when one applies. Omitted from the claim when null/absent. */
    readonly organizationId?: string | null
    readonly sessionId: string
    readonly credential: ActorClaim['cred']
    readonly aal: number
    readonly authTime?: Date
    readonly stepUpAt?: Date
    /**
     * The API key's ceiling (`AUTH-056`). Carried so a service can refuse outside the key's scope and permission set
     * without reading the key row, which it does not own.
     */
    readonly credentialCeiling?: CredentialConstraint
    /** The account's enrolled second factors (`AUTH-064`), for the organisation MFA policy at a peer. */
    readonly mfa?: MfaMethods
    readonly onBehalfOf?: readonly {
        readonly id: string
        readonly principal: string
    }[]
    readonly requestId?: string
}

export interface ServiceTokenSubject {
    /** `svc-project`, `svc-runtime`, `scheduler:cleanup`, … */
    readonly subject: string
}

/**
 * Replay protection: the first presentation of a `jti` wins.
 *
 * In-process, so it protects one API replica. A multi-replica deployment needs a shared store (`SEC-024`).
 */
export interface ClaimReplayGuard {
    /** False when the `jti` was already seen. */
    readonly claim: (jti: string, expiresAtSeconds: number) => Promise<boolean>
}

export function memoryClaimReplayGuard(): ClaimReplayGuard {
    const seen = new Map<string, number>()
    return {
        claim: (jti, expiresAtSeconds) => {
            const now = Date.now() / 1000
            for (const [key, expiresAt] of seen) {
                if (expiresAt <= now) seen.delete(key)
            }
            if (seen.has(jti)) return Promise.resolve(false)
            // The claim's own expiry, not a fixed window: an entry can never be presented again after this.
            seen.set(jti, expiresAtSeconds + CLOCK_SKEW_SECONDS)
            return Promise.resolve(true)
        },
    }
}

export interface ClaimKeyPair {
    readonly privateKey: KeyObject
    readonly publicKey: KeyObject
}

const SEED_LABEL = 'deployer:actor-claim:v1:seed'

/**
 * A keypair derived from a shared secret.
 *
 * ── WHY DERIVED ─────────────────────────────────────────────────────────────
 * The signer (BFF) and every verifier (services) must hold matching keys, and the platform already distributes one
 * secret to all of them. Deriving the Ed25519 seed from it keeps the keys on the asymmetric code path without a
 * second provisioning mechanism. The ceiling: whoever holds the secret can sign, so rotating the secret is the
 * revocation act. Upgrade path: a real keypair per service admitted in the roster (`SEC-076`).
 */
export function claimKeyPairFromSecret(secret: string): ClaimKeyPair {
    if (secret.length === 0) {
        throw new Error('Cannot derive an actor-claim key from an empty secret')
    }
    const seed = createHmac('sha256', secret).update(SEED_LABEL).digest()
    return claimKeyPairFromSeed(seed)
}

/** A keypair from a 32-byte Ed25519 seed. */
export function claimKeyPairFromSeed(seed: Buffer | Uint8Array): ClaimKeyPair {
    if (seed.length !== 32) {
        throw new Error('An Ed25519 seed must be 32 bytes')
    }
    // PKCS#8 wrapper for an Ed25519 private key: fixed header + the raw seed. `createPrivateKey` with a JWK also needs
    // the public `x`, which is what has to be derived, so the DER form is the one that takes a seed alone.
    const der = Buffer.concat([
        Buffer.from('302e020100300506032b657004220420', 'hex'),
        Buffer.from(seed),
    ])
    const privateKey = createPrivateKey({
        key: der,
        format: 'der',
        type: 'pkcs8',
    })
    return { privateKey, publicKey: createPublicKey(privateKey) }
}

/** The verifier half of `claimKeyPairFromSecret`, for a process that only has to check claims. */
export function claimPublicKeyFromSecret(secret: string): KeyObject {
    return claimKeyPairFromSecret(secret).publicKey
}

/** A keypair from PEM strings, for a deployment that manages the key itself. */
export function claimKeyPairFromPem(
    privateKeyPem: string,
    publicKeyPem?: string
): ClaimKeyPair {
    const privateKey = createPrivateKey(privateKeyPem)
    return {
        privateKey,
        publicKey:
            publicKeyPem === undefined
                ? createPublicKey(privateKey)
                : createPublicKey(publicKeyPem),
    }
}

/** The SPKI PEM a verifier is provisioned with, when it is not deriving from the shared secret. */
export function claimPublicKeyPem(key: ClaimKeyPair): string {
    return key.publicKey.export({ type: 'spki', format: 'pem' })
}

function signClaim(claim: Claim, key: ClaimKeyPair): string {
    const payload = Buffer.from(JSON.stringify(claim)).toString('base64url')
    const signingInput = `${CLAIM_HEADER_SEGMENT}.${payload}`
    const signature = sign(
        null,
        Buffer.from(signingInput, 'utf8'),
        key.privateKey
    ).toString('base64url')
    return `${signingInput}.${signature}`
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

export function signActorClaim(
    subject: ActorClaimSubject,
    audience: string,
    key: ClaimKeyPair,
    now: Date = new Date()
): string {
    const iat = Math.floor(now.getTime() / 1000)
    const org = normalizedOrganizationClaim(subject.organizationId)
    return signClaim(
        {
            v: 1,
            kind: 'actor',
            sub: subject.id,
            role: subject.role,
            ...(org === undefined ? {} : { org }),
            sid: subject.sessionId,
            cred: subject.credential,
            aal: subject.aal,
            ...(subject.authTime === undefined
                ? {}
                : { authTime: subject.authTime.toISOString() }),
            ...(subject.stepUpAt === undefined
                ? {}
                : { stepUpAt: subject.stepUpAt.toISOString() }),
            ...(subject.credentialCeiling === undefined
                ? {}
                : {
                      credential: {
                          role: subject.credentialCeiling.role,
                          scope: subject.credentialCeiling.scope,
                          ...(subject.credentialCeiling.permissions ===
                          undefined
                              ? {}
                              : {
                                    permissions: [
                                        ...subject.credentialCeiling
                                            .permissions,
                                    ],
                                }),
                      },
                  }),
            ...(subject.mfa === undefined ? {} : { mfa: subject.mfa }),
            ...(subject.onBehalfOf === undefined
                ? {}
                : {
                      obo: subject.onBehalfOf.map((ref) => ({
                          id: ref.id,
                          principal: ref.principal,
                      })),
                  }),
            ...(subject.requestId === undefined
                ? {}
                : { req: subject.requestId }),
            aud: audience,
            iat,
            exp: iat + ACTOR_CLAIM_TTL_SECONDS,
            jti: randomUUID(),
        },
        key
    )
}

export function signServiceToken(
    subject: ServiceTokenSubject,
    audience: string,
    key: ClaimKeyPair,
    now: Date = new Date()
): string {
    const iat = Math.floor(now.getTime() / 1000)
    return signClaim(
        {
            v: 1,
            kind: 'service',
            sub: subject.subject,
            role: 'service',
            aud: audience,
            iat,
            exp: iat + SERVICE_TOKEN_TTL_SECONDS,
            jti: randomUUID(),
        },
        key
    )
}

export interface VerifyClaimOptions {
    readonly audience: string
    /** The signer's public key, from `claimPublicKeyFromSecret` or provisioned out of band. */
    readonly publicKey: KeyObject
    /** Single use. Omit only where replay is impossible (a one-shot test), never on a live route. */
    readonly replay?: ClaimReplayGuard
    readonly now?: Date
}

const MAX_TTL: Readonly<Record<Claim['kind'], number>> = {
    actor: ACTOR_CLAIM_TTL_SECONDS,
    service: SERVICE_TOKEN_TTL_SECONDS,
}

function signatureBytes(value: string): Buffer | null {
    try {
        const decoded = Buffer.from(value, 'base64url')
        return decoded.length === 64 ? decoded : null
    } catch {
        return null
    }
}

/**
 * The claim, or `null` for anything that is not a valid, unexpired, single-use claim for `audience`.
 *
 * Every refusal is the same `null` on purpose: a caller that could tell "wrong audience" from "expired" would learn
 * how a captured token failed. The reasons are covered by the spec instead.
 */
export async function verifyClaim(
    token: string,
    options: VerifyClaimOptions
): Promise<Claim | null> {
    const [header, payload, signature, ...rest] = token.split('.')
    if (!header || !payload || !signature || rest.length > 0) return null
    // Not "the header we expect" only: an attacker-supplied `alg` would otherwise pick the verification primitive.
    if (header !== CLAIM_HEADER_SEGMENT) return null

    const signatureValue = signatureBytes(signature)
    if (signatureValue === null) return null
    if (
        !verify(
            null,
            Buffer.from(`${header}.${payload}`, 'utf8'),
            options.publicKey,
            signatureValue
        )
    ) {
        return null
    }

    let decoded: unknown
    try {
        decoded = JSON.parse(Buffer.from(payload, 'base64url').toString('utf8'))
    } catch {
        return null
    }
    const parsed = claimSchema.safeParse(decoded)
    if (!parsed.success) return null
    const claim = parsed.data

    // `aud` is part of the claim's meaning, not its shape: a claim captured on one hop must not replay on another.
    if (claim.aud !== options.audience) return null

    const now = Math.floor((options.now ?? new Date()).getTime() / 1000)
    if (claim.exp + CLOCK_SKEW_SECONDS < now) return null
    if (claim.iat > now + CLOCK_SKEW_SECONDS) return null
    // A token minted with a longer life than the cap is a signer defect or a leaked key; refuse it here too.
    if (claim.exp - claim.iat > MAX_TTL[claim.kind] + CLOCK_SKEW_SECONDS)
        return null

    if (options.replay !== undefined) {
        const first = await options.replay.claim(claim.jti, claim.exp)
        if (!first) return null
    }

    return claim
}

/** The actor facts a verified claim carries, in the shape the gate's `Actor` needs. */
export function actorFromClaim(claim: Claim): {
    readonly id: string
    readonly role: string
    readonly sessionId: string | null
    readonly credential?: CredentialConstraint
    readonly mfa?: MfaMethods
} {
    if (claim.kind !== 'actor') {
        return { id: claim.sub, role: claim.role, sessionId: null }
    }
    const credential = claim.credential
    const permissions: Permission[] | undefined =
        credential?.permissions?.filter(
            (permission): permission is Permission => isPermission(permission)
        )
    return {
        id: claim.sub,
        role: claim.role,
        sessionId: claim.sid,
        ...(credential === undefined
            ? {}
            : {
                  credential: {
                      role: credential.role,
                      scope: credential.scope as CredentialScope,
                      ...(permissions === undefined ? {} : { permissions }),
                  },
              }),
        ...(claim.mfa === undefined
            ? {}
            : { mfa: { totp: claim.mfa.totp, passkey: claim.mfa.passkey } }),
    }
}
