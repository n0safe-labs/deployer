import { createHash, createHmac, timingSafeEqual } from 'node:crypto'

import { oc } from '@orpc/contract'
import z from 'zod/v4'

import { RouteBuilder } from '@deployer/orpc-utils'

import { runtimeErrorContracts } from '../meta/protocol'

export {
    PEER_ASSERT_SCOPE,
    PEER_FEATURE,
    PEER_FEATURE_SCOPES,
    PEER_PROCEDURE_REGISTRY_ADDITIONS,
    PEER_VERIFY_SCOPE,
} from './registry'

export const PEER_ASSERTION_ISSUER = 'deployer-peer-workload' as const
export const PEER_ASSERTION_KIND = 'peer-workload' as const
export const PEER_ASSERTION_TTL_SECONDS = 60
export const PEER_ASSERTION_MAX_TTL_SECONDS = 120
const MAX_FUTURE_SKEW_SECONDS = 5
const PEER_ASSERTION_KEY_PURPOSE = 'deployer:peer-assertion:v1'
export const PEER_KEY_DERIVATION_PURPOSE = 'deployer:peer-key:v1'

export const peerAssertionScopeSchema = z
    .string()
    .min(1)
    .max(64)
    .regex(/^[a-z][a-z0-9_.:-]*$/, 'peer scope must be a lowercase identifier')
export type PeerAssertionScope = z.infer<typeof peerAssertionScopeSchema>

export const peerAssertionClaimsSchema = z.object({
    v: z.literal(1),
    kind: z.literal(PEER_ASSERTION_KIND),
    iss: z.string().min(1).max(200),
    aud: z.string().min(1).max(200),
    sourceServiceId: z.string().min(1).max(200),
    targetServiceId: z.string().min(1).max(200),
    organizationId: z.string().min(1).max(200),
    projectId: z.string().min(1).max(200),
    environmentId: z.string().min(1).max(200),
    environment: z.string().min(1).max(200),
    deploymentId: z.string().min(1).max(200),
    workloadId: z.string().min(1).max(200),
    scopes: z.array(peerAssertionScopeSchema).min(1).max(32),
    jti: z.string().min(1).max(200),
    requestId: z.string().min(1).max(200),
    traceparent: z.string().max(200).nullable(),
    keyId: z.string().min(1).max(200),
    keyGeneration: z.number().int().min(1),
    iat: z.number().int().nonnegative(),
    exp: z.number().int(),
})

export type PeerAssertionClaims = z.infer<typeof peerAssertionClaimsSchema>

export type PeerAssertionInput = Omit<
    PeerAssertionClaims,
    'v' | 'kind' | 'iss' | 'iat' | 'exp'
>

export type PeerAssertionVerifyFailureReason =
    | 'malformed'
    | 'signature_invalid'
    | 'wrong_audience'
    | 'expired'
    | 'not_yet_valid'
    | 'issuer_invalid'
    | 'ttl_exceeded'

export type PeerAssertionVerifyResult =
    | { readonly ok: true; readonly claims: PeerAssertionClaims }
    | {
          readonly ok: false
          readonly reason: PeerAssertionVerifyFailureReason
      }

/** Derive the deterministic per-key material from one platform secret. */
export function derivePeerKeyMaterial(
    platformSecret: string,
    keyId: string,
    generation: number
): string {
    if (typeof platformSecret !== 'string' || platformSecret.trim() === '') {
        throw new Error('Platform secret must not be empty')
    }
    return createHmac('sha256', platformSecret)
        .update(`${PEER_KEY_DERIVATION_PURPOSE}:${keyId}:${String(generation)}`)
        .digest('hex')
}

export function hashPeerKeyMaterial(keyMaterial: string): string {
    return createHash('sha256').update(keyMaterial).digest('hex')
}

const deriveSigningKey = (secret: string): Buffer =>
    createHmac('sha256', secret).update(PEER_ASSERTION_KEY_PURPOSE).digest()

const signPayload = (payload: string, secret: string): string =>
    createHmac('sha256', deriveSigningKey(secret))
        .update(payload)
        .digest('base64url')

/** Sign a short-lived peer workload assertion as `payload.signature`. */
export function signPeerAssertion(
    secret: string,
    input: PeerAssertionInput & {
        readonly iat?: number
        readonly ttlSeconds?: number
    },
    nowSeconds: number = Math.floor(Date.now() / 1000)
): string {
    if (typeof secret !== 'string' || secret.trim() === '') {
        throw new Error('Peer assertion signing secret must not be empty')
    }
    const { ttlSeconds, iat: iatOverride, ...rest } = input
    const iat = Math.floor(iatOverride ?? nowSeconds)
    const ttl = Math.min(
        Math.max(1, Math.floor(ttlSeconds ?? PEER_ASSERTION_TTL_SECONDS)),
        PEER_ASSERTION_MAX_TTL_SECONDS
    )
    const claims = peerAssertionClaimsSchema.parse({
        ...rest,
        v: 1,
        kind: PEER_ASSERTION_KIND,
        iss: PEER_ASSERTION_ISSUER,
        iat,
        exp: iat + ttl,
    })
    const payload = Buffer.from(JSON.stringify(claims), 'utf8').toString(
        'base64url'
    )
    return `${payload}.${signPayload(payload, secret)}`
}

/**
 * Parse the unverified envelope to read `keyId`, `keyGeneration` and `jti` so
 * a verifier can look up the persisted key row. Never trust the result before
 * `verifyPeerAssertion` succeeds.
 */
export function parsePeerAssertionClaims(
    token: string
): PeerAssertionClaims | null {
    const parts = token.split('.')
    if (parts.length !== 2) return null
    const payload = parts[0] ?? ''
    if (payload === '' || (parts[1] ?? '') === '') return null
    try {
        const decoded = JSON.parse(
            Buffer.from(payload, 'base64url').toString('utf8')
        ) as unknown
        const parsed = peerAssertionClaimsSchema.safeParse(decoded)
        return parsed.success ? parsed.data : null
    } catch {
        return null
    }
}

/**
 * Verify an assertion cryptographically against one or more key materials and
 * the configured allowed audience list. Fail-closed: every failure has a typed
 * reason and never echoes the token or secret.
 */
export function verifyPeerAssertion(
    token: string,
    secrets: string | readonly string[],
    options: {
        readonly audiences: string | readonly string[]
        readonly nowSeconds?: number
        readonly maxTtlSeconds?: number
    }
): PeerAssertionVerifyResult {
    const parts = typeof token === 'string' ? token.split('.') : []
    if (parts.length !== 2) return { ok: false, reason: 'malformed' }
    const payload = parts[0] ?? ''
    const signature = parts[1] ?? ''
    if (payload === '' || signature === '') {
        return { ok: false, reason: 'malformed' }
    }

    const candidates = typeof secrets === 'string' ? [secrets] : secrets
    const actualSignature = Buffer.from(signature, 'utf8')
    let signerFound = false
    for (const secret of candidates) {
        if (typeof secret !== 'string' || secret.trim() === '') continue
        const expected = Buffer.from(signPayload(payload, secret), 'utf8')
        if (
            expected.length === actualSignature.length &&
            timingSafeEqual(expected, actualSignature)
        ) {
            signerFound = true
            break
        }
    }
    if (!signerFound) return { ok: false, reason: 'signature_invalid' }

    let decoded: unknown
    try {
        decoded = JSON.parse(
            Buffer.from(payload, 'base64url').toString('utf8')
        ) as unknown
    } catch {
        return { ok: false, reason: 'malformed' }
    }
    const parsed = peerAssertionClaimsSchema.safeParse(decoded)
    if (!parsed.success) return { ok: false, reason: 'malformed' }
    const claims = parsed.data

    if (claims.iss !== PEER_ASSERTION_ISSUER) {
        return { ok: false, reason: 'issuer_invalid' }
    }

    const audiences =
        typeof options.audiences === 'string'
            ? [options.audiences]
            : options.audiences
    if (!audiences.includes(claims.aud)) {
        return { ok: false, reason: 'wrong_audience' }
    }

    const now = Math.floor(options.nowSeconds ?? Math.floor(Date.now() / 1000))
    const maxTtl = options.maxTtlSeconds ?? PEER_ASSERTION_MAX_TTL_SECONDS
    if (claims.exp <= claims.iat || claims.exp - claims.iat > maxTtl) {
        return { ok: false, reason: 'ttl_exceeded' }
    }
    if (claims.iat > now + MAX_FUTURE_SKEW_SECONDS) {
        return { ok: false, reason: 'not_yet_valid' }
    }
    if (claims.exp <= now) {
        return { ok: false, reason: 'expired' }
    }

    return { ok: true, claims }
}

export const peerAssertionMintInputSchema = z.object({
    audience: z.string().min(1).max(200),
    targetServiceId: z.string().min(1).max(200),
    scopes: z.array(peerAssertionScopeSchema).min(1).max(32),
    ttlSeconds: z
        .number()
        .int()
        .min(1)
        .max(PEER_ASSERTION_MAX_TTL_SECONDS)
        .optional(),
})
export type PeerAssertionMintInput = z.infer<
    typeof peerAssertionMintInputSchema
>

export const peerAssertionMintOutputSchema = z.object({
    assertion: z.string().min(1),
    tokenType: z.literal('Bearer'),
    audience: z.string(),
    sourceServiceId: z.string(),
    targetServiceId: z.string(),
    expiresAt: z.iso.datetime(),
    keyId: z.string(),
    keyGeneration: z.number().int().positive(),
})
export type PeerAssertionMintOutput = z.infer<
    typeof peerAssertionMintOutputSchema
>

export const peerAssertionVerifyInputSchema = z.object({
    assertion: z.string().min(1).max(16_384),
    audience: z.string().min(1).max(200),
})
export type PeerAssertionVerifyInput = z.infer<
    typeof peerAssertionVerifyInputSchema
>

export const peerAssertionVerifyOutputSchema = z.object({
    verified: z.literal(true),
    audience: z.string(),
    sourceServiceId: z.string(),
    targetServiceId: z.string(),
    organizationId: z.string(),
    projectId: z.string(),
    environmentId: z.string(),
    environment: z.string(),
    deploymentId: z.string(),
    workloadId: z.string(),
    scopes: z.array(peerAssertionScopeSchema),
    keyId: z.string(),
    keyGeneration: z.number().int().positive(),
    jti: z.string(),
    requestId: z.string(),
    traceparent: z.string().nullable(),
    issuedAt: z.iso.datetime(),
    expiresAt: z.iso.datetime(),
})
export type PeerAssertionVerifyOutput = z.infer<
    typeof peerAssertionVerifyOutputSchema
>

/** Workload-facing runtime door: mint a peer assertion as the caller service. */
export const runtimePeerAssertionContract = new RouteBuilder({
    method: 'POST',
    path: '/v1/auth/peer-assertion',
})
    .input((b) => b.body(peerAssertionMintInputSchema))
    .output(peerAssertionMintOutputSchema)
    .errors((e) => [...runtimeErrorContracts(e)])
    .build()

/** Workload-facing runtime door: verify an assertion addressed to this service. */
export const runtimePeerVerifyContract = new RouteBuilder({
    method: 'POST',
    path: '/v1/auth/peer/verify',
})
    .input((b) => b.body(peerAssertionVerifyInputSchema))
    .output(peerAssertionVerifyOutputSchema)
    .errors((e) => [...runtimeErrorContracts(e)])
    .build()

/** Domain-app routes on runtime-tier (called by the node-agent gateway). */
export const runtimePeerDomainAssertionContract = new RouteBuilder({
    method: 'POST',
    path: '/app/v1/runtime/peer/assertion',
})
    .input((b) => b.body(peerAssertionMintInputSchema))
    .output(peerAssertionMintOutputSchema)
    .errors((e) => [...runtimeErrorContracts(e)])
    .build()

export const runtimePeerDomainVerifyContract = new RouteBuilder({
    method: 'POST',
    path: '/app/v1/runtime/peer/verify',
})
    .input((b) => b.body(peerAssertionVerifyInputSchema))
    .output(peerAssertionVerifyOutputSchema)
    .errors((e) => [...runtimeErrorContracts(e)])
    .build()

export const runtimePeerDomainContract = oc.router({
    assertion: runtimePeerDomainAssertionContract,
    verify: runtimePeerDomainVerifyContract,
})

export const runtimePeerContract = oc.router({
    assertion: runtimePeerAssertionContract,
    verify: runtimePeerVerifyContract,
})

export type RuntimePeerContract = typeof runtimePeerContract
