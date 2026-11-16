import type { Risk } from './builder'
import type { Permission } from './definition'
import type { Scope } from './types'

/**
 * The caller, with the credential that produced it (`AUTH-054`).
 *
 * The gate only needs `{ id, role }` (see `Actor`), but a decision also depends on WHAT the caller authenticated with: a
 * browser session at AAL3 is not a deploy token with a read-only ceiling. This is the fuller shape the verifiers return,
 * and it stays structurally assignable to `Actor`, so the existing access middleware keeps working unchanged.
 */

/** How the caller exists at all. A token is a credential, never a principal. */
export type PrincipalKind =
    | 'user'
    | 'service_account'
    | 'agent'
    | 'service'
    | 'mesh_member'
    | 'webhook'
    | 'system'
    | 'setup_claim'
    | 'anonymous'

/** How the caller proved it. Exactly one per request (`AUTH-054`). */
export type CredentialKind =
    | 'session'
    | 'api_token'
    | 'service_token'
    | 'mesh_signature'
    | 'webhook_signature'
    | 'setup_claim'
    | 'none'

/** Authenticator Assurance Level: password 1, +TOTP 2, passkey user-verification 3. */
export type Aal = 0 | 1 | 2 | 3

export interface Assurance {
    readonly aal: Aal
    /** When the caller last proved the first factor. */
    readonly authTime?: Date
    /** When the caller last re-proved a factor for this session (`AUTH-062`). */
    readonly stepUpAt?: Date
}

/**
 * What a credential can never exceed, regardless of the owner's grants.
 *
 * `all` is a session. A token carries a scoped ceiling, and the effective permission is the owner's grants INTERSECTED
 * with it (`AUTH-061`): a revoked or narrowed credential cannot be outlived by its grants.
 */
export type Ceiling =
    | { readonly kind: 'all' }
    | {
          readonly kind: 'scoped'
          /** Absent means "every permission the owner holds". */
          readonly permissions?: readonly Permission[]
          /** Absent means "every scope the owner holds". */
          readonly scopes?: readonly Scope[]
          /** Absent means "no risk cap". */
          readonly maxRisk?: Risk
          /** A read-only credential may not exercise any mutating action. */
          readonly readOnly?: boolean
          readonly expiresAt?: Date
      }

/** One hop of an `onBehalfOf` chain. */
export interface ActorRef {
    readonly id: string
    readonly principal: PrincipalKind
}

/** The verifier's output. Assignable to the gate's `Actor`, so adoption needs no gate change. */
export interface AuthenticatedActor {
    readonly id: string
    readonly role: string
    readonly principal: PrincipalKind
    readonly credential: CredentialKind
    readonly assurance: Assurance
    readonly ceiling: Ceiling
    /** The session the proof is bound to; null for token/system/anonymous callers. */
    readonly sessionId?: string | null
    /** The individual credential (key id, device id), when one exists. Never the secret. */
    readonly credentialId?: string
    readonly onBehalfOf?: readonly ActorRef[]
}

/** Risk, ordered from least to most dangerous. `reveal` sits above destructive: it discloses a secret without changing it. */
const RISK_RANK: Readonly<Record<Risk, number>> = {
    read: 0,
    write: 1,
    destructive: 2,
    reveal: 3,
    admin: 4,
}

export function riskRank(risk: Risk): number {
    return RISK_RANK[risk]
}

export function allCeiling(): Ceiling {
    return { kind: 'all' }
}

export function actorFromSession(input: {
    readonly userId: string
    readonly role: string
    readonly sessionId: string
    readonly assurance?: Assurance
}): AuthenticatedActor {
    return {
        id: input.userId,
        role: input.role,
        principal: 'user',
        credential: 'session',
        assurance: input.assurance ?? { aal: 1 },
        ceiling: allCeiling(),
        sessionId: input.sessionId,
    }
}

export function anonymousActor(): AuthenticatedActor {
    return {
        id: 'anonymous',
        role: 'anonymous',
        principal: 'anonymous',
        credential: 'none',
        assurance: { aal: 0 },
        ceiling: allCeiling(),
        sessionId: null,
    }
}

export function systemActor(job: string): AuthenticatedActor {
    return {
        id: `system:${job}`,
        role: 'system',
        principal: 'system',
        credential: 'none',
        assurance: { aal: 0 },
        ceiling: allCeiling(),
        sessionId: null,
    }
}

export function webhookActor(webhookId: string): AuthenticatedActor {
    return {
        id: webhookId,
        role: 'webhook',
        principal: 'webhook',
        credential: 'webhook_signature',
        assurance: { aal: 0 },
        ceiling: allCeiling(),
        sessionId: null,
        credentialId: webhookId,
    }
}

export function setupClaimActor(): AuthenticatedActor {
    return {
        id: 'setup-claim',
        role: 'setup',
        principal: 'setup_claim',
        credential: 'setup_claim',
        assurance: { aal: 0 },
        ceiling: allCeiling(),
        sessionId: null,
    }
}

/** A node of the mesh, proved by an Ed25519 signature from its roster entry (`AUTH-058`). */
export function meshMemberActor(input: {
    readonly memberId: string
    readonly role?: string
}): AuthenticatedActor {
    return {
        id: input.memberId,
        // A node is not a user: an unknown role grants nothing, which is the safe default until roster capabilities
        // become catalog permissions (`SEC-076`).
        role: input.role ?? 'mesh',
        principal: 'mesh_member',
        credential: 'mesh_signature',
        assurance: { aal: 0 },
        ceiling: allCeiling(),
        sessionId: null,
        credentialId: input.memberId,
    }
}

/** Narrow a wider ceiling with a second one: both must allow. */
export function intersectCeilings(a: Ceiling, b: Ceiling): Ceiling {
    if (a.kind === 'all') return b
    if (b.kind === 'all') return a

    const permissions =
        a.permissions === undefined
            ? b.permissions
            : b.permissions === undefined
              ? a.permissions
              : a.permissions.filter((permission) =>
                    b.permissions?.includes(permission)
                )
    const scopes =
        a.scopes === undefined
            ? b.scopes
            : b.scopes === undefined
              ? a.scopes
              : a.scopes.filter((scope) =>
                    b.scopes?.some(
                        (candidate) =>
                            candidate.kind === scope.kind &&
                            (candidate.id === undefined ||
                                candidate.id === scope.id)
                    )
                )
    const maxRisk =
        a.maxRisk === undefined
            ? b.maxRisk
            : b.maxRisk === undefined
              ? a.maxRisk
              : riskRank(a.maxRisk) <= riskRank(b.maxRisk)
                ? a.maxRisk
                : b.maxRisk
    const expiresAt =
        a.expiresAt === undefined
            ? b.expiresAt
            : b.expiresAt === undefined
              ? a.expiresAt
              : a.expiresAt.getTime() <= b.expiresAt.getTime()
                ? a.expiresAt
                : b.expiresAt

    return {
        kind: 'scoped',
        ...(permissions === undefined ? {} : { permissions }),
        ...(scopes === undefined ? {} : { scopes }),
        ...(maxRisk === undefined ? {} : { maxRisk }),
        ...(a.readOnly === true || b.readOnly === true
            ? { readOnly: true }
            : {}),
        ...(expiresAt === undefined ? {} : { expiresAt }),
    }
}

export function withCeiling(
    actor: AuthenticatedActor,
    ceiling: Ceiling
): AuthenticatedActor {
    return { ...actor, ceiling: intersectCeilings(actor.ceiling, ceiling) }
}

/** Whether a scope is inside a ceiling scope: an id-less entry covers every id of that kind. */
function scopeCovers(granted: Scope, requested: Scope): boolean {
    if (granted.kind !== requested.kind) return false
    return granted.id === undefined || granted.id === requested.id
}

/**
 * The credential half of the decision, without grants.
 *
 * Returns null when the ceiling allows the action, or the reason it does not. Authentication still succeeded when this
 * refuses: the caller is known, the credential is just not allowed to do that (`Forbidden`, not `Unauthenticated`).
 */
export function ceilingRefusal(input: {
    readonly ceiling: Ceiling
    readonly permission: Permission
    readonly risk: Risk
    readonly scope: Scope
    readonly now?: Date
}): string | null {
    const { ceiling, permission, risk, scope } = input
    if (ceiling.kind === 'all') return null

    const now = input.now ?? new Date()
    if (ceiling.expiresAt !== undefined && ceiling.expiresAt <= now) {
        return 'credential expired'
    }
    if (ceiling.readOnly === true && risk !== 'read') {
        return 'read-only credential'
    }
    if (
        ceiling.maxRisk !== undefined &&
        riskRank(risk) > riskRank(ceiling.maxRisk)
    ) {
        return `risk above the credential ceiling (${ceiling.maxRisk})`
    }
    if (
        ceiling.permissions !== undefined &&
        !ceiling.permissions.includes(permission)
    ) {
        return 'permission outside the credential ceiling'
    }
    if (
        ceiling.scopes !== undefined &&
        !ceiling.scopes.some((granted) => scopeCovers(granted, scope))
    ) {
        return 'scope outside the credential ceiling'
    }
    return null
}
