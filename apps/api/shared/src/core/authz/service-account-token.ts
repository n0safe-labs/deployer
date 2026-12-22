import { createHash, randomBytes } from 'node:crypto'

/**
 * Format, verification and synthetic-session helpers for service-account bearer tokens (`H06`).
 *
 * A service-account token is a `dsa_` prefixed opaque bearer: 32 cryptographically random bytes,
 * base64url encoded. Only its SHA-256 hex digest and its display prefix (the first 12 characters)
 * are persisted; the raw token is returned once at mint/rotate time and never stored or logged.
 *
 * The functions here are pure apart from token generation/hashing, so the identity service and the
 * auth runtime (Wave 2) agree on the exact format, refusal vocabulary and synthetic session shape.
 */

export const SERVICE_ACCOUNT_TOKEN_PREFIX = 'dsa_'

/** 32 random bytes encode to 43 base64url characters without padding. */
const SERVICE_ACCOUNT_TOKEN_PATTERN = /^dsa_[A-Za-z0-9_-]{43}$/

/** How long the request-scoped synthetic session built for a verified token is valid. */
export const SERVICE_ACCOUNT_SESSION_TTL_MS = 5 * 60 * 1000

export function mintServiceAccountToken(): string {
    return `${SERVICE_ACCOUNT_TOKEN_PREFIX}${randomBytes(32).toString('base64url')}`
}

/** True for a well-formed `dsa_` token: right prefix, 32 bytes of base64url entropy, nothing else. */
export function isServiceAccountToken(value: unknown): value is string {
    return (
        typeof value === 'string' && SERVICE_ACCOUNT_TOKEN_PATTERN.test(value)
    )
}

/** The display prefix persisted beside the digest: the first 12 characters (`dsa_` + 8). */
export function tokenPrefixOf(token: string): string {
    return token.slice(0, 12)
}

/** SHA-256 hex digest of a raw service-account token. The only representation that may be persisted. */
export function hashServiceAccountToken(token: string): string {
    return createHash('sha256').update(token, 'utf8').digest('hex')
}

export type ServiceAccountTokenRefusalCode =
    | 'service_account_forbidden'
    | 'service_account_revoked'
    | 'service_account_expired'

export type ServiceAccountTokenRecord = {
    readonly tokenId: string
    readonly accountId: string
    readonly organizationId: string
    readonly role: string
    /** Optional token status (`active` / `revoked` / `expired`); absent means active. */
    readonly status?: string | null | undefined
    readonly expiresAt: Date | string | null
    readonly revokedAt: Date | string | null
    readonly accountExpiresAt: Date | string | null
    readonly accountStatus: string
}

export type ServiceAccountTokenEvaluationInput = {
    /** False when the caller's digest comparison failed. Absent means the lookup matched. */
    readonly tokenHashMatches?: boolean | undefined
    readonly record: ServiceAccountTokenRecord
    readonly now?: Date | string | undefined
}

export type ServiceAccountTokenActor = {
    readonly id: string
    readonly role: string
    readonly organizationId: string
    readonly tokenId: string
}

export type ServiceAccountTokenEvaluation =
    | { readonly ok: true; readonly actor: ServiceAccountTokenActor }
    | {
          readonly ok: false
          readonly code: ServiceAccountTokenRefusalCode
          readonly reason: string
      }

function asDate(value: Date | string | null | undefined): Date | null {
    if (value === null || value === undefined) return null
    const date = value instanceof Date ? value : new Date(value)
    return Number.isNaN(date.getTime()) ? null : date
}

function refuse(
    code: ServiceAccountTokenRefusalCode,
    reason: string
): ServiceAccountTokenEvaluation {
    return { ok: false, code, reason }
}

/**
 * Decide whether a stored token/account record may authenticate a request.
 *
 * Checks are fail-closed and ordered so destructive states win: digest mismatch, missing identity
 * fields, revoked token, revoked account, then expiry of the token followed by expiry of the account.
 * Expiry is reached AT the boundary (`now >= expiresAt`), matching Better Auth's session checks.
 */
export function evaluateServiceAccountTokenRecord(
    input: ServiceAccountTokenEvaluationInput
): ServiceAccountTokenEvaluation {
    const { record } = input
    if (input.tokenHashMatches === false) {
        return refuse(
            'service_account_forbidden',
            'service account token verification failed'
        )
    }
    if (
        record.tokenId.trim() === '' ||
        record.accountId.trim() === '' ||
        record.organizationId.trim() === '' ||
        record.role.trim() === ''
    ) {
        return refuse(
            'service_account_forbidden',
            'service account token is missing its identity, tenant or role'
        )
    }

    const tokenStatus = record.status?.trim().toLowerCase()
    if (tokenStatus === 'revoked') {
        return refuse(
            'service_account_revoked',
            'service account token has been revoked'
        )
    }
    if (tokenStatus === 'expired') {
        return refuse(
            'service_account_expired',
            'service account token has expired'
        )
    }
    if (
        tokenStatus !== undefined &&
        tokenStatus !== '' &&
        tokenStatus !== 'active'
    ) {
        return refuse(
            'service_account_forbidden',
            `service account token is ${tokenStatus}`
        )
    }

    if (record.revokedAt !== null) {
        return refuse(
            'service_account_revoked',
            'service account token has been revoked'
        )
    }

    const accountStatus = record.accountStatus.trim().toLowerCase()
    if (accountStatus === 'revoked') {
        return refuse(
            'service_account_revoked',
            'service account has been revoked'
        )
    }
    if (accountStatus !== 'active') {
        return refuse(
            'service_account_forbidden',
            `service account is ${accountStatus || 'inactive'}`
        )
    }

    const now = asDate(input.now ?? new Date())
    if (now === null) {
        return refuse(
            'service_account_forbidden',
            'service account token evaluation requires a valid clock'
        )
    }

    if (record.expiresAt !== null) {
        const tokenExpires = asDate(record.expiresAt)
        if (tokenExpires === null) {
            return refuse(
                'service_account_forbidden',
                'service account token expiry is unreadable'
            )
        }
        if (now.getTime() >= tokenExpires.getTime()) {
            return refuse(
                'service_account_expired',
                'service account token has expired'
            )
        }
    }

    if (record.accountExpiresAt !== null) {
        const accountExpires = asDate(record.accountExpiresAt)
        if (accountExpires === null) {
            return refuse(
                'service_account_forbidden',
                'service account expiry is unreadable'
            )
        }
        if (now.getTime() >= accountExpires.getTime()) {
            return refuse(
                'service_account_expired',
                'service account has expired'
            )
        }
    }

    return {
        ok: true,
        actor: {
            id: record.accountId,
            role: record.role,
            organizationId: record.organizationId,
            tokenId: record.tokenId,
        },
    }
}

export type ServiceAccountActor = ServiceAccountTokenActor & {
    /** Optional display name for the synthetic user; evaluation supplies no name. */
    readonly name?: string | undefined
}

export type ServiceAccountSessionShape = {
    readonly session: {
        readonly id: string
        readonly userId: string
        readonly expiresAt: Date
        readonly activeOrganizationId: string
    }
    readonly user: {
        readonly id: string
        readonly name: string
        readonly role: string
        readonly kind: 'service_account'
        readonly email: string
        readonly emailVerified: false
        readonly twoFactorEnabled: false
    }
}

/**
 * The synthetic, request-scoped session a verified service-account token presents to the rest of
 * the auth stack (Wave 2 integration).
 *
 * It carries no raw token, hash or session secret: the session id names the token row and the user
 * is the service account with `kind: 'service_account'`. No persistent Better Auth session is
 * created and no interactive login route ever accepts it.
 *
 * Wave 2 wiring snippet:
 *
 * ```ts
 * const evaluation = evaluateServiceAccountTokenRecord({ record, now })
 * if (!evaluation.ok) return refuse(evaluation.code)
 * const session = serviceAccountSessionShape(evaluation.actor, now)
 * // provide `session` where `UserSession` is expected; the caller is the service account and
 * // `session.session.activeOrganizationId` is the token's tenant.
 * ```
 */
export function serviceAccountSessionShape(
    actor: ServiceAccountActor,
    now: Date = new Date()
): ServiceAccountSessionShape {
    const expiresAt = new Date(now.getTime() + SERVICE_ACCOUNT_SESSION_TTL_MS)
    return {
        session: {
            id: `sa-token:${actor.tokenId}`,
            userId: actor.id,
            expiresAt,
            activeOrganizationId: actor.organizationId,
        },
        user: {
            id: actor.id,
            name: actor.name ?? 'Service account',
            role: actor.role,
            kind: 'service_account',
            email: '',
            emailVerified: false,
            twoFactorEnabled: false,
        },
    }
}
