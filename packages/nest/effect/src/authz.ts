import { ORPCError } from '@orpc/server'
import { Context, Effect, Layer, Ref } from 'effect'

import { domainError } from '@n0safe-labs/effect-core'

import {
    AuthzDenied,
    SYSTEM_ROLES_TABLE,
    decide,
    isPermission,
    permissionsInRoles,
    type AccessDeclaration,
    type Actor,
    type CapabilitySet,
    type Decision,
    type Facts,
    type Permission,
    type RoleTable,
    type Scope,
} from '@deployer/auth/authz'
import { accessOf } from '@deployer/auth/authz/meta'
import type {
    PermissionCatalogue,
    PermissionStore,
} from '@deployer/auth/permissions'

import { Forbidden, Unauthenticated } from './access/errors'

export type {
    PermissionCatalogue,
    PermissionStore,
} from '@deployer/auth/permissions'

export { Forbidden, Unauthenticated } from './access/errors'

/**
 * The typed refusals of the decision path (`SEC-057`).
 *
 * Each carries a `kind` so the generic transport already answers something sane; `authzErrorResponse` below is the one
 * place that upgrades the two extended codes (`STEP_UP_REQUIRED`, `APPROVAL_REQUIRED`) and the 503, so the handlers stay
 * free of status codes.
 */
export class AuthzUnavailable extends domainError(
    'AuthzUnavailable',
    'dependency_missing'
)<{ readonly reason?: string }>() {
    override publicMessage(): string {
        return this.reason ?? 'Authorization is temporarily unavailable'
    }
}

/** A denial the caller may not tell apart from "does not exist" (`DEC-AUTH-14`). */
export class NotFoundConcealed extends domainError(
    'NotFoundConcealed',
    'not_found'
)<{ readonly scope: Scope }>() {
    override publicMessage(): string {
        return 'Resource not found'
    }
}

export class StepUpRequired extends domainError(
    'StepUpRequired',
    'unauthorized'
)<{
    readonly permission: Permission
}>() {
    override publicMessage(): string {
        return 'A fresh proof of identity is required for this action'
    }
}

export class ApprovalRequired extends domainError(
    'ApprovalRequired',
    'forbidden'
)<{
    readonly permission: Permission
}>() {
    override publicMessage(): string {
        return 'This action needs a second approver'
    }
}

export class QuotaExceeded extends domainError('QuotaExceeded', 'conflict')<{
    readonly limit: number
}>() {
    override publicMessage(): string {
        return `The limit of ${String(this.limit)} was exceeded`
    }
}

export interface AuthzResponse {
    readonly code: string
    readonly status: number
}

/**
 * The authorization error → wire code/status table, in one place.
 *
 * A `Record` keyed by the error tags rather than a chain of `instanceof`: a new refusal added to this file does not
 * compile into an unmapped one by accident, and a spec can pin the whole table. `Forbidden` here is the 403 for a
 * decision, never a disclosure: the body carries no grant details.
 */
const AUTHZ_RESPONSES: Readonly<Record<string, AuthzResponse>> = {
    AuthzDenied: { code: 'FORBIDDEN', status: 403 },
    Forbidden: { code: 'FORBIDDEN', status: 403 },
    Unauthenticated: { code: 'UNAUTHORIZED', status: 401 },
    NotFoundConcealed: { code: 'NOT_FOUND', status: 404 },
    StepUpRequired: { code: 'STEP_UP_REQUIRED', status: 401 },
    ApprovalRequired: { code: 'APPROVAL_REQUIRED', status: 403 },
    QuotaExceeded: { code: 'TOO_MANY_REQUESTS', status: 429 },
    AuthzUnavailable: { code: 'SERVICE_UNAVAILABLE', status: 503 },
    ScopeNotFound: { code: 'NOT_FOUND', status: 404 },
}

/** The wire answer for any authorization failure. An unknown tag refuses (403), never allows. */
export function authzErrorResponse(error: {
    readonly _tag: string
}): AuthzResponse {
    return AUTHZ_RESPONSES[error._tag] ?? { code: 'FORBIDDEN', status: 403 }
}

/** Every failure the decision path can produce. */
export type AuthzFailure =
    | AuthzDenied
    | Forbidden
    | Unauthenticated
    | NotFoundConcealed
    | StepUpRequired
    | ApprovalRequired
    | QuotaExceeded
    | AuthzUnavailable

/** An access middleware (`accessRequired`, …) already ran: it left its proof under `context.access`. */
function hasAccessProof(context: unknown): boolean {
    return (
        context !== null &&
        typeof context === 'object' &&
        Reflect.get(context, 'access') !== undefined
    )
}

/**
 * Authorization, as an Effect service plus one oRPC middleware.
 *
 * The split is deliberate:
 *
 * - `Authz` is the service a handler yields, so a check runs inside the same fiber and trace as the work it guards and a
 *   spec swaps the store with a `Layer`;
 * - `authzGate` is the transport edge: it reads the declaration attached to the *contract* (`access()` from
 *   `@deployer/auth/authz`), resolves the caller, asks the store, and refuses with `FORBIDDEN`.
 *
 * Nothing here knows about Nest: the host (an oRPC router inside a Nest app) calls `configureAuthz` once, and the
 * `procedure()` builder appends the gate to every Effect handler. That is what makes the rule uniform — a new procedure
 * cannot forget it — and why a procedure with no declaration is a loud event instead of a silent allow.
 */

/**
 * The declaration and its reader live in `@deployer/auth/authz/meta`: a contract WRITES it and this gate READS it, so two
 * definitions would be two chances to agree by accident. Re-exported here because a controller imports the gate from this
 * package and should not have to know where the metadata lives.
 */

export { access, accessOf } from '@deployer/auth/authz/meta'

export type AuthzMode = 'off' | 'shadow' | 'enforce'

export type AuthzOptions = {
    readonly store: PermissionStore
    readonly mode: AuthzMode
    /**
     * The rollout mode for one permission's AREA (`authz.mode.<area>`), when they differ from `mode` (`AUTHZ-020`).
     *
     * A kill switch to shadow is the same mechanism: the resolver returns `shadow` for every area, so a flip back never
     * becomes `off` and the gate keeps logging.
     */
    readonly modeFor?: (permission: Permission) => AuthzMode
    /** Every decision, for the log and the shadow-mode report. */
    readonly onDecision?: (event: DecisionEvent) => void
}

/** The mode one permission is decided in: its area's, else the process default. */
export function modeOf(
    options: Pick<AuthzOptions, 'mode' | 'modeFor'>,
    permission: Permission
): AuthzMode {
    return options.modeFor?.(permission) ?? options.mode
}

export type DecisionEvent = {
    readonly decision: Decision
    readonly actor: Actor | null
    readonly mode: AuthzMode
    readonly enforced: boolean
    /** Set when the procedure declared nothing: the gate allowed it only because the mode is not `enforce`. */
    readonly undeclared: boolean
    /**
     * The status this decision would answer with (`200` allow, `403` deny), so a shadow-mode consumer can record the
     * would-be refusal without re-deriving it. Optional: an existing producer keeps compiling, and a consumer that needs
     * it derives it from `decision.allowed`.
     */
    readonly wouldStatus?: 200 | 403
}

export type AuthzQuery = {
    readonly actor: Actor
    readonly permission: Permission
    readonly scope: Scope
    readonly facts?: Partial<Omit<Facts, 'actorId' | 'now'>>
}

export type AuthzShape = {
    /** The decision. "Not allowed" is an answer; an unreachable store is not, and fails. */
    readonly check: (
        query: AuthzQuery
    ) => Effect.Effect<Decision, AuthzUnavailable>
    /** A refusal as a typed failure, for a handler that must stop. Conceals as 404 when read is not held. */
    readonly require: (
        query: AuthzQuery
    ) => Effect.Effect<void, AuthzDenied | NotFoundConcealed | AuthzUnavailable>
    /** The full picture: capabilities, their sources and the decision. */
    readonly explain: (
        query: AuthzQuery
    ) => Effect.Effect<
        Decision & { readonly capabilities: CapabilitySet },
        AuthzUnavailable
    >
}

class AuthzImpl implements AuthzShape {
    // One memo per instance. A request-scoped layer gives one per request; a process-wide one would need the
    // `authz_epoch` key, which is a later optimisation rather than a correctness dependency.
    private readonly memo: Ref.Ref<Map<string, CapabilitySet>>

    constructor(private readonly store: PermissionStore) {
        this.memo = Ref.makeUnsafe(new Map<string, CapabilitySet>())
    }

    private capabilitiesFor(
        actor: Actor,
        scope: Scope
    ): Effect.Effect<CapabilitySet, AuthzUnavailable> {
        return Effect.gen({ self: this }, function* () {
            // The role is part of the key: a user's capabilities change when their grants change, and the legacy store
            // derives them from the role.
            const key = `${actor.id}\u0000${actor.role}\u0000${scope.kind}\u0000${scope.id ?? ''}`
            const hit = (yield* Ref.get(this.memo)).get(key)
            if (hit !== undefined) return hit
            const resolved = yield* Effect.tryPromise({
                try: () => this.store.capabilities(actor, scope),
                // Fail closed: a store that cannot answer is `AuthzUnavailable`, never an empty set that reads as a
                // policy denial and hides the outage (`SEC-055`, `SEC-098`).
                catch: (cause) =>
                    new AuthzUnavailable({
                        reason: 'the permission store could not answer',
                        cause,
                    }),
            })
            yield* Ref.update(this.memo, (current) =>
                new Map(current).set(key, resolved)
            )
            return resolved
        })
    }

    private decisionOf(
        query: AuthzQuery,
        capabilities: CapabilitySet
    ): Decision {
        return decide({
            permission: query.permission,
            scope: query.scope,
            capabilities,
            facts: {
                actorId: query.actor.id,
                ownerId: query.facts?.ownerId ?? null,
                environmentKind: query.facts?.environmentKind ?? null,
                now: Date.now(),
            },
        })
    }

    check(query: AuthzQuery): ReturnType<AuthzShape['check']> {
        return Effect.map(
            this.capabilitiesFor(query.actor, query.scope),
            (capabilities) => this.decisionOf(query, capabilities)
        )
    }

    require(query: AuthzQuery): ReturnType<AuthzShape['require']> {
        return Effect.gen({ self: this }, function* () {
            const capabilities = yield* this.capabilitiesFor(
                query.actor,
                query.scope
            )
            const decision = this.decisionOf(query, capabilities)
            if (decision.allowed) return

            // `DEC-AUTH-14`: a caller who cannot read the resource may not learn that it exists. 403 only when read is
            // held and the ACTION is what is missing.
            const colon = query.permission.indexOf(':')
            const read = `${query.permission.slice(0, colon)}:read`
            if (
                colon !== -1 &&
                query.permission !== read &&
                isPermission(read) &&
                !capabilities.permissions.includes(read)
            ) {
                return yield* new NotFoundConcealed({ scope: query.scope })
            }

            return yield* Effect.fail(
                new AuthzDenied(query.permission, query.scope, decision.reason)
            )
        })
    }

    explain(query: AuthzQuery): ReturnType<AuthzShape['explain']> {
        return Effect.map(
            this.capabilitiesFor(query.actor, query.scope),
            (capabilities) => ({
                ...this.decisionOf(query, capabilities),
                capabilities,
            })
        )
    }
}

export class Authz extends Context.Service<Authz, AuthzShape>()('authz/Authz') {
    static readonly live = AuthzImpl
}

/** `authzLive(store)` for a host that keeps one process-wide layer; the store is the only thing a deployment swaps. */
export const authzLive = (store: PermissionStore) =>
    Layer.succeed(Authz, new Authz.live(store))

/**
 * The capabilities a role holds, read from a role TABLE rather than a constant.
 *
 * A role is data: a name, a scope, a rank and the permissions it grants. The shipped table is
 * `SYSTEM_ROLES_TABLE`; the `roles` row set replaces the argument and nothing else changes, which is why every call site
 * asks for permissions and never for a role name.
 *
 * A project-scoped check still resolves to an empty set: membership belongs to the project service, not to this store.
 */
export function platformRoleStore(
    table: RoleTable = SYSTEM_ROLES_TABLE
): PermissionStore {
    return {
        capabilities: (actor: Actor, scope: Scope): Promise<CapabilitySet> =>
            Promise.resolve({
                // The table is seeded from the authz model, so these ARE catalog permissions; the projection widens them to
                // strings because a `roles` row can only carry strings.
                permissions: permissionsInRoles(
                    table,
                    actor.role,
                    scope.kind
                ) as readonly Permission[],
                sources:
                    scope.kind === 'platform' ? [`role ${actor.role}`] : [],
            }),
        // A process that never installed a database snapshot answers with the declaration the seed is written from.
        snapshot: (): Promise<PermissionCatalogue> =>
            Promise.resolve({
                epoch: 0,
                roles: Object.values(table).map((role) => ({
                    name: role.name,
                    permissions: [...role.permissions],
                })),
            }),
    }
}

/** The caller, from the oRPC context the auth middleware already populated. */
export function actorOf(context: unknown): Actor | null {
    const user = (
        context as {
            auth?: {
                user?: {
                    id?: unknown
                    role?: unknown
                    credential?: unknown
                    mfa?: unknown
                } | null
            }
        } | null
    )?.auth?.user
    if (user === null || user === undefined || typeof user.id !== 'string')
        return null
    return {
        id: user.id,
        role: typeof user.role === 'string' ? user.role : 'member',
        // Written by the session resolver: the key's scoped ceiling (`AUTH-056`) and the account's enrolled factors
        // (`AUTH-064`). A malformed value is ignored, which only narrows what the store may enforce.
        ...(typeof user.credential === 'object' && user.credential !== null
            ? { credential: user.credential as Actor['credential'] }
            : {}),
        ...(typeof user.mfa === 'object' && user.mfa !== null
            ? { mfa: user.mfa as Actor['mfa'] }
            : {}),
    }
}

/** Resolve the declaration's scope, including `{ by: "input", path: "serviceId" }`. */
export function resolveScope(
    declaration: AccessDeclaration,
    input: unknown,
    context: unknown
): Scope {
    // Neither a caller acting on their own record nor an open route has a scope to resolve.
    if ('self' in declaration) return { kind: 'platform' }
    if (declaration.public === true) return { kind: 'platform' }
    const scope = declaration.scope
    if (scope === undefined) return { kind: 'platform' }
    if (!('by' in scope)) return scope

    const source = scope.by === 'input' ? input : context
    const value = scope.path
        .split('.')
        .reduce<unknown>(
            (current, key) =>
                (current as Record<string, unknown> | null | undefined)?.[key],
            source
        )

    const kind = (value as { kind?: unknown } | null | undefined)?.kind
    const id = (value as { id?: unknown } | null | undefined)?.id
    if (typeof kind === 'string' && typeof id === 'string')
        return { kind: kind as Scope['kind'], id }

    // A path that names a bare id (`serviceId`) is the common case: the kind comes from the declaration, not the value.
    const kindFromPath = scope.kind ?? scope.path.replace(/Id$/, '')
    const known: ReadonlySet<string> = new Set([
        'project',
        'group',
        'environment',
        'service',
        'node',
    ])
    if (typeof value === 'string' && known.has(kindFromPath))
        return { kind: kindFromPath as Scope['kind'], id: value }
    return { kind: 'platform' }
}

/** Set once by the host (`createOrpcModule`); `procedure()` appends the gate to every Effect handler from then on. */
let active: AuthzOptions | null = null

export function configureAuthz(options: AuthzOptions | null): void {
    active = options
}

export function authzConfigured(): AuthzOptions | null {
    return active
}

/**
 * The oRPC middleware `procedure()` appends last.
 *
 * Order matters: it must run after the middlewares that populate `context.auth` (auth, actor) and before the handler, so
 * `procedure()` applies it around the user's chain rather than at the front.
 */
export function authzGate(options: AuthzOptions) {
    type MiddlewareOptions = {
        readonly procedure: unknown
        readonly context: unknown
        readonly path: readonly string[]
        /**
         * Continue the chain. NOT `done`: oRPC's third middleware argument terminates the chain early with an output, so
         * "allowed" must call `next()` or the handler never runs and the caller gets `undefined`.
         */
        readonly next: () => unknown
    }

    return async (
        opts: MiddlewareOptions,
        _input: unknown
    ): Promise<unknown> => {
        // The controller declared its access with an access middleware (`accessRequired`, …): that middleware decided.
        if (hasAccessProof(opts.context)) return opts.next()
        const declaration = accessOf(opts.procedure)
        const actor = actorOf(opts.context)
        // `AUTHZ-020`: one area may be enforced while another is still shadowed. A self/public declaration has no
        // permission, so it uses the process default.
        const mode =
            declaration !== undefined && 'permission' in declaration
                ? modeOf(options, declaration.permission)
                : options.mode
        // `off` decides nothing; it is still wired so a later `authz.mode.<area>` flip is honoured.
        if (mode === 'off') return opts.next()

        const refuse = (
            permission: Permission,
            scope: Scope,
            reason: string,
            undeclared: boolean
        ): never => {
            options.onDecision?.({
                decision: { allowed: false, reason, permission, scope },
                actor,
                mode,
                enforced: mode === 'enforce',
                undeclared,
            })
            throw new ORPCError('FORBIDDEN', {
                message: 'You do not have permission for this action',
                data: { permission, scope, reason },
            })
        }

        // No declaration: a bug in the procedure, not in the caller. Default-deny: `enforce` refuses it as a
        // misconfiguration (a 500, so it is fixed rather than mistaken for a missing grant); `shadow` records it and lets
        // the call through, which keeps the migration observable without breaking the app.
        if (declaration === undefined) {
            options.onDecision?.({
                decision: {
                    allowed: false,
                    reason: 'undeclared: the procedure has no access middleware',
                    permission: 'project:read',
                    scope: { kind: 'platform' },
                },
                actor,
                mode,
                enforced: mode === 'enforce',
                undeclared: true,
            })
            if (mode === 'enforce') {
                throw new ORPCError('INTERNAL_SERVER_ERROR', {
                    message: 'This procedure declares no access requirement',
                })
            }
            return opts.next()
        }

        // A caller acting on their own record (`DEC-AUTH-27`): authentication is the whole check. There is no permission
        // to evaluate — the handler is what scopes the work to `actor.id`, and a route that takes someone else's id
        // declares a permission instead.
        if ('self' in declaration) {
            if (actor === null) {
                throw new ORPCError('UNAUTHORIZED', {
                    message: 'Authentication required',
                })
            }
            options.onDecision?.({
                decision: {
                    allowed: true,
                    reason: `self: ${declaration.reason}`,
                    permission: 'user:get',
                    scope: { kind: 'platform' },
                },
                actor,
                mode,
                enforced: mode === 'enforce',
                undeclared: false,
            })
            return opts.next()
        }

        if (declaration.public === true) return opts.next()

        if (actor === null) {
            throw new ORPCError('UNAUTHORIZED', {
                message: 'Authentication required',
            })
        }

        const scope = resolveScope(declaration, _input, opts.context)

        let capabilities: CapabilitySet
        try {
            capabilities = await options.store.capabilities(actor, scope)
        } catch {
            // `SEC-098` P-FAILCLOSED: a resolver that throws is an outage, never an allow. In enforce mode the request
            // stops with 503 (not 500: the caller may retry, the platform is degraded); in shadow it still runs, because
            // shadow must never change the outcome, and the would-deny is recorded like any other.
            options.onDecision?.({
                decision: {
                    allowed: false,
                    reason: 'authorization unavailable',
                    permission: declaration.permission,
                    scope,
                },
                actor,
                mode,
                enforced: mode === 'enforce',
                undeclared: false,
            })
            if (mode === 'enforce') {
                throw new ORPCError('SERVICE_UNAVAILABLE', {
                    message:
                        'Authorization is temporarily unavailable; try again',
                })
            }
            capabilities = { permissions: [], sources: [] }
        }

        const decision = decide({
            permission: declaration.permission,
            scope,
            capabilities,
            facts: { actorId: actor.id, now: Date.now() },
        })

        options.onDecision?.({
            decision,
            actor,
            mode,
            enforced: mode === 'enforce',
            undeclared: false,
        })

        if (!decision.allowed && mode === 'enforce') {
            return refuse(declaration.permission, scope, decision.reason, false)
        }

        return opts.next()
    }
}
