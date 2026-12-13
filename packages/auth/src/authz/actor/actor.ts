import type { Risk } from '../builder/builder'
import type { Permission } from '../definition'
import type { Scope } from '../types'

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

/**
 * The resource an API key was minted for (`AUTH-021`, `AUTH-056`).
 *
 * The identity service records this on the key (metadata + columns). It is a CEILING, not a grant: the role still says
 * which actions are possible, and the scope says where they are possible. A project key may act at its project, an
 * environment key at its environment, and neither at the platform.
 */
export type CredentialScope =
    | { readonly type: 'platform' }
    | { readonly type: 'project'; readonly projectId: string }
    | {
          readonly type: 'environment'
          readonly projectId: string
          readonly environmentId: string
      }

/**
 * The credential's own limit, carried from the key row into every decision (`AUTH-056`, `AUTH-061`).
 *
 * `permissions` is what the key RECORDED at mint time. A key may be narrower than the role it was minted from (a future
 * narrowing edit, a role whose catalogue changed), so the effective set is always the resolved grants INTERSECTED with
 * this list — never the role alone, and never the credentials' list alone. `null` role marks a legacy row, which
 * `cappedApiKeyRole` caps at the default role.
 */
export interface CredentialConstraint {
    readonly role: string | null
    readonly scope: CredentialScope
    /** Absent means "whatever the role grants" — the legacy, pre-ceiling shape. */
    readonly permissions?: readonly Permission[]
}

/** Which second factors an account has ENROLLED (not which one it used for this request). */
export interface MfaMethods {
    readonly totp: boolean
    readonly passkey: boolean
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
    /** The scoped ceiling an API key carries, when this actor authenticated with one. */
    readonly credentialCeiling?: CredentialConstraint
    /** Enrolled second factors, for the organisation MFA policy. Absent means "unknown", never "satisfied". */
    readonly mfa?: MfaMethods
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

/** Whether a credential scope contains a requested scope. The platform covers everything; a resource covers itself. */
export function credentialScopeCovers(
    credential: CredentialScope,
    requested: Scope
): boolean {
    switch (credential.type) {
        case 'platform':
            return true
        case 'project':
            return (
                requested.kind === 'project' &&
                requested.id === credential.projectId
            )
        case 'environment':
            return (
                requested.kind === 'environment' &&
                requested.id === credential.environmentId
            )
    }
}

/**
 * The resolved permissions a request may actually use (`AUTH-061`).
 *
 * Both halves must allow: the scope must be inside the credential's scope, and every permission must be in the set the
 * key recorded. Outside the scope the answer is EMPTY rather than "the role's set", which is what makes a project key
 * unable to act at the platform. A credential with no recorded permissions keeps the resolved set: that is the legacy
 * shape, and the role ceiling still applies to it.
 */
export function effectiveCredentialPermissions(input: {
    readonly permissions: readonly Permission[]
    readonly credential?: CredentialConstraint | undefined
    readonly scope: Scope
}): readonly Permission[] {
    const { credential } = input
    if (credential === undefined) return input.permissions
    if (!credentialScopeCovers(credential.scope, input.scope)) return []
    if (credential.permissions === undefined) return input.permissions
    const recorded = new Set<Permission>(credential.permissions)
    return input.permissions.filter((permission) => recorded.has(permission))
}

// ── Organisational MFA policy (AUTH-064) ─────────────────────────────────────

/** Which factor satisfies the policy. `either` accepts TOTP or a passkey. */
export type MfaPolicyFactor = 'totp' | 'passkey' | 'either'

/**
 * The platform's MFA requirement.
 *
 * `roles` empty means every platform role; `projects` empty means every project. `factor: 'passkey'` is the
 * phishing-resistant option; a TOTP-only account does NOT satisfy it. The policy is data (the identity service owns the
 * row), so this type is the ONE shape every reader agrees on.
 */
export interface MfaPolicy {
    readonly enabled: boolean
    readonly factor: MfaPolicyFactor
    readonly roles: readonly string[]
    readonly projects: readonly string[]
    readonly updatedAt?: Date
    readonly updatedBy?: string | null
}

/** Whether the policy names this role/project. An empty list means "all". */
export function mfaPolicyApplies(
    policy: MfaPolicy,
    input: { readonly role: string; readonly projectId?: string | null }
): boolean {
    if (!policy.enabled) return false
    const roleNamed =
        policy.roles.length === 0 || policy.roles.includes(input.role)
    if (!roleNamed) return false
    if (policy.projects.length === 0) return true
    // A process that cannot name the project (a platform-scope check in a tier that only sees project lineage refs)
    // must not read "unknown" as "outside": that is how a project-scoped requirement gets bypassed.
    if (input.projectId === undefined || input.projectId === null) return true
    return policy.projects.includes(input.projectId)
}

/** Whether the enrolled factors satisfy the named factor. A passkey satisfies TOTP; TOTP never satisfies a passkey. */
export function mfaSatisfies(
    policy: Pick<MfaPolicy, 'factor'>,
    methods: MfaMethods | undefined
): boolean {
    if (methods === undefined) return false
    switch (policy.factor) {
        case 'passkey':
            return methods.passkey
        case 'totp':
            return methods.totp || methods.passkey
        case 'either':
            return methods.totp || methods.passkey
    }
}

/**
 * The policy's refusal for one permission, or null.
 *
 * Reads stay open on purpose: an account that owes a factor must still be able to enrol one, and a read cannot change the
 * organisation. Everything mutating or disclosing is refused until the factor exists.
 */
export function mfaPolicyRefusal(input: {
    readonly policy: MfaPolicy | null
    readonly role: string
    readonly methods: MfaMethods | undefined
    readonly risk: Risk
    readonly projectId?: string | null
}): string | null {
    const { policy } = input
    if (!policy?.enabled) return null
    if (
        !mfaPolicyApplies(policy, {
            role: input.role,
            projectId: input.projectId,
        })
    )
        return null
    if (input.risk === 'read') return null
    if (mfaSatisfies(policy, input.methods)) return null
    return policy.factor === 'passkey'
        ? 'a passkey is required by the organisation policy'
        : 'multi-factor sign-in is required by the organisation policy'
}

export function actorFromSession(input: {
    readonly userId: string
    readonly role: string
    readonly sessionId: string
    readonly assurance?: Assurance
    /** The scoped ceiling an API-key session carries (`AUTH-056`). */
    readonly credential?: CredentialConstraint
    /** Enrolled second factors, for the organisation MFA policy (`AUTH-064`). */
    readonly mfa?: MfaMethods
}): AuthenticatedActor {
    return {
        id: input.userId,
        role: input.role,
        principal: 'user',
        credential: 'session',
        assurance: input.assurance ?? { aal: 1 },
        ceiling: allCeiling(),
        sessionId: input.sessionId,
        ...(input.credential === undefined
            ? {}
            : { credentialCeiling: input.credential }),
        ...(input.mfa === undefined ? {} : { mfa: input.mfa }),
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
    /** The API key's own recorded ceiling, when the actor authenticated with one (`AUTH-056`). */
    readonly credential?: CredentialConstraint | undefined
    readonly now?: Date
}): string | null {
    const { ceiling, permission, risk, scope } = input
    const credential = input.credential
    if (credential !== undefined) {
        if (!credentialScopeCovers(credential.scope, scope)) {
            return 'scope outside the credential scope'
        }
        if (
            credential.permissions !== undefined &&
            !credential.permissions.includes(permission)
        ) {
            return 'permission outside the credential permissions'
        }
    }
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
