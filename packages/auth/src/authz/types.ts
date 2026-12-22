import type { CredentialConstraint, MfaMethods } from './actor/actor'
import type { Permission, ScopeKind } from './definition'

/** A place a permission is checked in: the platform, or one project and everything under it. */
export interface Scope {
    readonly kind: ScopeKind
    readonly id?: string
}

export const PLATFORM_SCOPE: Scope = { kind: 'platform' }

/**
 * What a procedure declares about itself.
 *
 * `public` is the only way to opt out of the gate, and it carries a reason so a reviewer sees *why* a route is open.
 * Everything else names the permission and the scope the check runs in; `by` says how to read the scope id from the
 * input, so the declaration stays next to the schema instead of being repeated in the handler.
 */
export type AccessDeclaration =
    | { readonly public: true; readonly reason: string }
    | {
          /**
           * The caller acting on their OWN record (`DEC-AUTH-27`).
           *
           * There is no permission for this and there must not be: "list the user's own sessions" is not an admin
           * capability a role can hold. The gate asserts an authenticated actor; the handler is what scopes the work to
           * `actor.id`, and a route that takes someone else's id declares a permission instead.
           */
          readonly self: true
          readonly reason: string
      }
    | {
          readonly public?: false
          readonly permission: Permission
          readonly scope?:
              | Scope
              | {
                    readonly by: 'input' | 'context'
                    readonly path: string
                    /** The scope kind when the path cannot say it (`params.id`, a bare `id`); defaults to the path's `<kind>Id`. */
                    readonly kind?: ScopeKind
                }
      }

export interface AccessRequirement {
    readonly permission: Permission
    readonly scope: Scope
}

/** The caller, as the gate sees it: the authenticated user and their platform role. */
export interface Actor {
    readonly id: string
    readonly role: string
    /**
     * The scoped ceiling an API key carries (`AUTH-056`). Absent for a browser session.
     *
     * The access-policy seam intersects the resolved grants with this before deciding, so a key can never exceed the
     * permissions it recorded or act outside the project/environment it was minted for.
     */
    readonly credential?: CredentialConstraint
    /** Enrolled second factors, for the organisation MFA policy (`AUTH-064`). Absent means unknown. */
    readonly mfa?: MfaMethods
    /**
     * The organisation the request acts in, when the resolver already knows it. Absent falls back to the process's
     * tenant context; an organisation-scoped MFA policy (`AUTH-064`) is merged for the active tenant.
     */
    readonly organizationId?: string | null
}

export type EnvironmentKind = 'production' | 'staging' | 'preview' | 'dev'

/** Facts a condition may read. Kept small on purpose: everything here is already loaded for the decision. */
export interface Facts {
    readonly actorId: string
    readonly ownerId?: string | null
    readonly environmentKind?: EnvironmentKind | null
    /** The client address, when the transport can prove it (`trusted_proxy_client_ip`). */
    readonly ip?: string
    readonly now: number
}

/** Persisted grant-condition kinds (`AUTHZ-002`, `AUTHZ-053`). `unknown` is the fail-closed wrapper. */
export type GrantConditionKind =
    | 'owner'
    | 'environment'
    | 'time'
    | 'ip'
    | 'cidr'
    | 'ip-range'
    | 'weekday'
    | 'unknown'

export type TypedGrantConditionKind = Exclude<GrantConditionKind, 'unknown'>

/** A typed persisted condition, as the evaluator reads it. */
export interface GrantCondition {
    readonly kind: GrantConditionKind
    readonly params: Readonly<Record<string, unknown>>
}

/** Why a condition refused a decision. Pinned by the contract and explain output. */
export type ConditionRefusal =
    | 'missing-request-fact'
    | 'client_ip_unavailable'
    | 'unknown-condition'
    | 'condition-not-met'

export type ConditionVerdict =
    | { readonly ok: true }
    | {
          readonly ok: false
          readonly refusal: ConditionRefusal
          readonly reason: string
      }

export type Condition =
    /** Only the owner of the resource. */
    | { readonly ownerOnly: true }
    /** Anywhere except these environment kinds (e.g. no deploys to production). */
    | {
          readonly notEnvironment?: readonly EnvironmentKind[]
      }
    /** A typed persisted condition (`owner`, `environment`, `time`, `ip`, `cidr`, `ip-range`, `weekday`, `unknown`). */
    | GrantCondition

export type PermissionViolationCode =
    | 'client_ip_unavailable'
    | 'node_selector_unresolved'
    | 'condition_not_met'
    | 'unknown_condition'
    | 'missing_request_fact'

/** A typed fail-closed refusal reported by explain/simulate and live snapshot reads. */
export interface PermissionViolation {
    readonly code: PermissionViolationCode
    readonly permission: string | null
    readonly grantId: string | null
    readonly dependency: string | null
    readonly detail: string
}

export interface Decision {
    readonly allowed: boolean
    /** Why, in one sentence, for the log and the "why?" drawer. Never shown verbatim to an unauthenticated caller. */
    readonly reason: string
    readonly permission: Permission
    readonly scope: Scope
    /** Set when a condition refused the decision. */
    readonly conditionRefusal?: ConditionRefusal | null
}

/** A refusal the gate raises; mapped to `FORBIDDEN` at the transport. */
export class AuthzDenied extends Error {
    readonly _tag = 'AuthzDenied'
    constructor(
        readonly permission: Permission,
        readonly scope: Scope,
        readonly reason: string
    ) {
        super(
            `missing ${permission} on ${scope.kind}${scope.id === undefined ? '' : `:${scope.id}`} (${reason})`
        )
        this.name = 'AuthzDenied'
    }
}

/** The capabilities resolved for one actor in one scope, plus what the resolver considered. */
export interface CapabilitySet {
    readonly permissions: readonly Permission[]
    /** For the explain output: which grants/roles contributed. */
    readonly sources: readonly string[]
}
