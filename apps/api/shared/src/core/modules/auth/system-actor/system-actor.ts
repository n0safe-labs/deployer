import { createHmac, timingSafeEqual } from 'node:crypto'

import z from 'zod/v4'

/**
 * The SYSTEM ACTOR: who a deployment belongs to when no person started it.
 *
 * ── WHY A SIGNED CLAIM ──────────────────────────────────────────────────────
 * A webhook carries a repository, not a session, so the user-based access check
 * (`assertDeploymentServiceAccess`) has nobody to check. Faking a user id would either trip
 * that check or pass it for the wrong reason. Instead the caller (fleet, which verified the
 * webhook's own signature) states "this is the system, acting for <source>" and signs it, so
 * a peer that merely reaches the port cannot claim it.
 *
 * ── WHAT THE CLAIM BINDS ────────────────────────────────────────────────────
 * - `aud`: the service the claim is for, so a claim captured on one hop cannot be replayed
 *   against another service.
 * - `exp`: short, because the claim only has to survive one call.
 * - `source` / `deliveryId`: audit trail ("which webhook deployed this?").
 *
 * The signing key is DERIVED from the platform secret with a purpose label, so the raw
 * secret is never used directly as an HMAC key for a second purpose.
 */

export const SYSTEM_ACTOR_HEADER = 'x-deployer-system-actor'

/** A claim must be used within this window; the call it rides on takes milliseconds. */
export const SYSTEM_ACTOR_TTL_SECONDS = 60

/**
 * The claim's wire shape, in one schema: the payload arrives from another service over HTTP, so every field is checked
 * once here instead of in a chain of `typeof` comparisons that can drift from the type.
 */
export const systemActorClaimSchema = z.object({
    kind: z.literal('system'),
    /** What started it: "github-push", "schedule", … */
    source: z.string().min(1),
    /** The provider's delivery id, when there is one. */
    deliveryId: z.string().nullable(),
    /**
     * What the claim speaks about, when it speaks about one thing: the session whose step-up a peer asks identity to check.
     * Absent on a claim that names none (a webhook), and read as null so a claim an older signer made still verifies.
     */
    subject: z.string().min(1).nullable().default(null),
    /** The service this claim is addressed to. */
    aud: z.string(),
    /** Expiry, seconds since the epoch. */
    exp: z.number(),
})

export type SystemActorClaim = z.infer<typeof systemActorClaimSchema>

/** The bounded set of reasons a system actor claim can be refused (DL-033). */
export type SystemActorClaimRejectionReason =
    | 'missing-token'
    | 'no-secret'
    | 'wrong-audience'
    | 'bad-signature'
    | 'expired'
    | 'malformed'

/** Safe, untrusted metadata from a schema-valid payload. Never carries the token or secret. */
export type SystemActorClaimRejectionDetails = {
    readonly source?: string
    readonly audience?: string
    readonly expiresAt?: number
}

export type VerifySystemActorClaimResult =
    | { readonly ok: true; readonly claim: SystemActorClaim }
    | {
          readonly ok: false
          readonly reason: SystemActorClaimRejectionReason
          readonly details?: SystemActorClaimRejectionDetails
      }

const deriveKey = (secret: string): Buffer =>
    createHmac('sha256', secret).update('deployer:system-actor:v1').digest()

const sign = (payload: string, secret: string): string =>
    createHmac('sha256', deriveKey(secret)).update(payload).digest('base64url')

type ParsedSystemActorToken = {
    readonly payload: string
    readonly signature: string
    readonly claim: SystemActorClaim
}

/** Parse the wire structure and schema without trusting the signature yet. */
function parseSystemActorToken(token: string): ParsedSystemActorToken | null {
    const [payload, signature, ...rest] = token.split('.')
    if (!payload || !signature || rest.length > 0) return null

    let raw: unknown
    try {
        raw = JSON.parse(Buffer.from(payload, 'base64url').toString('utf8'))
    } catch {
        return null
    }
    const parsed = systemActorClaimSchema.safeParse(raw)
    if (!parsed.success) return null
    return { payload, signature, claim: parsed.data }
}

function detailsOf(
    claim: SystemActorClaim
): SystemActorClaimRejectionDetails {
    return {
        source: claim.source,
        audience: claim.aud,
        expiresAt: claim.exp,
    }
}

/** `<base64url(json)>.<base64url(hmac)>` */
export function signSystemActorClaim(
    input: {
        source: string
        deliveryId?: string | null
        subject?: string | null
        aud: string
    },
    secret: string,
    now: Date = new Date()
): string {
    const claim: SystemActorClaim = {
        kind: 'system',
        source: input.source,
        deliveryId: input.deliveryId ?? null,
        subject: input.subject ?? null,
        aud: input.aud,
        exp: Math.floor(now.getTime() / 1000) + SYSTEM_ACTOR_TTL_SECONDS,
    }
    const payload = Buffer.from(JSON.stringify(claim)).toString('base64url')
    return `${payload}.${sign(payload, secret)}`
}

/**
 * Verify a claim and return the bounded refusal reason (DL-033).
 *
 * Precedence: blank token (`missing-token`) → blank secret (`no-secret`) → token structure/JSON/schema
 * (`malformed`) → signature (`bad-signature`) → audience (`wrong-audience`) → expiry (`expired`).
 * `details` is populated only when the payload itself parsed as a valid claim shape, even when the signature is
 * bad; it is untrusted claimed metadata, sanitized by the caller before logging, and never includes the token or secret.
 */
export function verifySystemActorClaimWithReason(
    token: string,
    secret: string,
    aud: string,
    now: Date = new Date()
): VerifySystemActorClaimResult {
    if (typeof token !== 'string' || token.trim() === '') {
        return { ok: false, reason: 'missing-token' }
    }
    const parsedToken = parseSystemActorToken(token)
    if (typeof secret !== 'string' || secret.trim() === '') {
        return {
            ok: false,
            reason: 'no-secret',
            ...(parsedToken === null
                ? {}
                : { details: detailsOf(parsedToken.claim) }),
        }
    }
    if (parsedToken === null) return { ok: false, reason: 'malformed' }

    const { payload, signature, claim } = parsedToken
    const expected = Buffer.from(sign(payload, secret))
    const given = Buffer.from(signature)
    if (
        expected.length !== given.length ||
        !timingSafeEqual(expected, given)
    ) {
        return {
            ok: false,
            reason: 'bad-signature',
            details: detailsOf(claim),
        }
    }
    // `aud` is part of the claim's meaning, not its shape: a claim captured on one hop must not replay against another.
    if (claim.aud !== aud) {
        return { ok: false, reason: 'wrong-audience', details: detailsOf(claim) }
    }
    if (claim.exp * 1000 < now.getTime()) {
        return { ok: false, reason: 'expired', details: detailsOf(claim) }
    }
    return { ok: true, claim }
}

/** The claim, or `null` for anything that is not a valid, unexpired claim for `aud`. */
export function verifySystemActorClaim(
    token: string,
    secret: string,
    aud: string,
    now: Date = new Date()
): SystemActorClaim | null {
    const result = verifySystemActorClaimWithReason(token, secret, aud, now)
    return result.ok ? result.claim : null
}
