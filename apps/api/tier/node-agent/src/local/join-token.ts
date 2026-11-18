import { createHmac, timingSafeEqual } from 'node:crypto'

import z from 'zod/v4'

import {
    type JoinTokenFault,
    meshAdmissionKindSchema,
    meshAdmissionScopeSchema,
} from '@deployer/node-agent-contracts'

export type { JoinTokenFault }

/** The longest a join token lives: it is a grant to get in, not a membership. The contracts default to 15 minutes. */
export const JOIN_TOKEN_MAX_TTL_MS = 60 * 60 * 1000

/** The path a joining node posts its token to, on the agent the token names. */
export const JOIN_ADMISSION_PATH = '/mesh/join'

/**
 * What a join token carries (F-10).
 *
 * It carries **no secret**: only where to redeem it, which swarm it is for, optionally which node it is for, and when it
 * stops being good. The swarm's credential is handed over once, by the agent that accepts the token — walking through
 * this token would only reveal a grant that is already spent by the time anyone reads it.
 */
export const joinTokenClaimsSchema = z.object({
    v: z.literal(2),
    /** Unique id of this token: two tokens issued in the same millisecond differ, which is what makes revocation exact. */
    jti: z.string().min(1).max(128),
    /** The websocket of an agent of the swarm: the node that redeems the token posts to its HTTP surface. */
    address: z.string().min(1).max(2048),
    swarmId: z.string().min(1).max(128),
    /** The node the token is bound to, or null when the issuer did not know which node will redeem it. */
    nodeId: z.string().min(1).max(128).nullable(),
    /** What the token admits: a swarm node, or a time-boxed operator (NET-075). */
    kind: meshAdmissionKindSchema.default('node'),
    /** What an operator reaches. Empty for a node, which is unscoped. */
    scope: meshAdmissionScopeSchema,
    /** The member that minted it, so the admission this node ends up holding names its issuer. */
    issuer: z.string().max(256).default(''),
    /** Epoch ms. */
    issuedAt: z.number().int().nonnegative(),
    /** Epoch ms. */
    expiresAt: z.number().int().nonnegative(),
})

export type JoinTokenClaims = z.infer<typeof joinTokenClaimsSchema>

export type DecodedJoinToken =
    | { readonly ok: true; readonly claims: JoinTokenClaims }
    | { readonly ok: false; readonly reason: 'malformed' | 'expired' }

export type VerifiedJoinToken =
    | { readonly ok: true; readonly claims: JoinTokenClaims }
    | { readonly ok: false; readonly reason: 'malformed' | 'bad-signature' | 'expired' }

const signatureOf = (payload: string, secret: string) =>
    createHmac('sha256', secret).update(payload).digest('base64url')

/** Constant-time, and a length mismatch is a mismatch: two secrets of different sizes never compare equal by accident. */
const signatureMatches = (presented: string, expected: string): boolean => {
    const actual = Buffer.from(presented)
    const wanted = Buffer.from(expected)
    return (
        actual.length === wanted.length && timingSafeEqual(actual, wanted)
    )
}

/** Splits a token into its payload and signature; anything else is malformed before any crypto runs. */
const parts = (
    token: string
): { readonly payload: string; readonly signature: string } | undefined => {
    const [payload, signature, extra] = token.split('.')
    if (
        payload === undefined ||
        signature === undefined ||
        extra !== undefined ||
        payload.length === 0 ||
        signature.length === 0
    )
        return undefined
    return { payload, signature }
}

/**
 * Signs the claims with a swarm credential. The MAC is what a member can check without being told a secret, and what a
 * joiner cannot forge: the token proves it was minted by a member, not that the bearer is one.
 */
export function signJoinToken(
    claims: Omit<JoinTokenClaims, 'v'>,
    secret: string
): string {
    const payload = Buffer.from(
        JSON.stringify({ v: 2, ...claims }),
        'utf8'
    ).toString('base64url')
    return `${payload}.${signatureOf(payload, secret)}`
}

/** The claims a token claims to carry, or null. Structure only: no expiry, no signature. */
export function readJoinTokenClaims(token: string): JoinTokenClaims | null {
    const split = parts(token)
    if (split === undefined) return null
    let parsed: unknown
    try {
        parsed = JSON.parse(
            Buffer.from(split.payload, 'base64url').toString('utf8')
        )
    } catch {
        return null
    }
    const claims = joinTokenClaimsSchema.safeParse(parsed)
    return claims.success ? claims.data : null
}

/** Whether some secret in `secrets` signed this token. What a member checks; the joiner holds no secret yet. */
export function hasJoinTokenSignature(
    token: string,
    secrets: readonly string[]
): boolean {
    const split = parts(token)
    if (split === undefined) return false
    return secrets.some((secret) =>
        signatureMatches(split.signature, signatureOf(split.payload, secret))
    )
}

/**
 * Structure and expiry only. The joiner cannot check the MAC — it has no swarm secret until the token is accepted — so
 * this is exactly what it may decide locally, and the credential it gets back is what proves the rest.
 */
export function decodeJoinToken(
    token: string,
    now: number
): DecodedJoinToken {
    const claims = readJoinTokenClaims(token)
    if (claims === null) return { ok: false, reason: 'malformed' }
    if (claims.expiresAt <= now) return { ok: false, reason: 'expired' }
    return { ok: true, claims }
}

/** Signature, then structure and expiry: what an agent that holds the swarm credential decides. */
export function verifyJoinToken(
    token: string,
    secrets: readonly string[],
    now: number
): VerifiedJoinToken {
    if (parts(token) === undefined) return { ok: false, reason: 'malformed' }
    if (!hasJoinTokenSignature(token, secrets))
        return { ok: false, reason: 'bad-signature' }
    return decodeJoinToken(token, now)
}

/**
 * Where the token is redeemed: the same agent, on its HTTP surface. The peer websocket stays closed to a node that has
 * no credential yet — this one route is authenticated by the token itself.
 */
export function joinAdmissionUrl(address: string): string {
    const url = new URL(address)
    url.protocol = url.protocol === 'wss:' ? 'https:' : 'http:'
    url.pathname = JOIN_ADMISSION_PATH
    url.search = ''
    url.hash = ''
    return url.toString()
}
