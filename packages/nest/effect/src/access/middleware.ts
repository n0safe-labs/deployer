import { Effect, Option } from 'effect'

import { CurrentActor } from '@n0safe-labs/effect-core'

import type {
    Actor,
    Decision,
    Permission,
    ScopeKind,
} from '@deployer/auth/authz'

import { actorOf } from '../authz'
import { effectMiddleware } from '../effect-middleware/effect-middleware'

import { activeAccessMode } from './access-mode/access-mode'
import { type AccessArgs, type AuthenticatedContext } from './context'
import { evaluate, type LineageOf } from './decision'
import { recordAccessDecision } from './decision-log/decision-log'
import { describe } from './descriptor'
import { AccessDenied, Forbidden, Unauthenticated } from './errors'
import { AccessPolicy } from './policy'
import { RequirementBuilder, resolverService } from './resource'
import { isStrictSubset, SubjectCapabilities } from './subject'

import type { Marked } from '../requirements'
import type {
    AnyRequirement,
    InputOf,
    KindOf,
    NameOf,
    PermissionOfRequirement,
    RequirementSpec,
    ScopeServicesOf,
    SubjectServicesOf,
} from './resource'
import type {
    EnvironmentScope,
    GroupScope,
    NodeScope,
    ProjectScope,
    ScopeRef,
    ServiceScope,
} from './scope'
import type { ErrorMap } from '@orpc/contract'
import type { Middleware } from '@orpc/server'

/**
 * What a passed check leaves in `context.access.<name>`: the proof, typed with what was checked.
 *
 * Only the access middlewares in this file create one, so a handler that holds an entry knows a decision was made (or
 * that the mode was `off`, which is recorded rather than hidden).
 */
export type AccessEntry<P extends Permission, K extends ScopeKind> = {
    readonly permission: P
    /** The scope that was checked; the platform when the requirement was platform-wide. */
    readonly scope: ScopeRef & { readonly kind: K }
    /** The id from the input, when the requirement was located by one. */
    readonly id: string | undefined
    /** `.onEach(...)`: every id the requirement covered, when it named a list. */
    readonly ids?: readonly string[]
    /** `permission` when the catalog decided, `self` for an id that is the caller's, `off` when `AUTHZ_MODE=off`. */
    readonly via: 'permission' | 'self' | 'off'
    readonly decision: Decision | null
}

/** `context.access` for a requirement list: one entry per requirement, keyed by its name. */
export type AccessRecord<Rs extends readonly AnyRequirement[]> = {
    readonly [R in Rs[number] as NameOf<R>]: AccessEntry<
        PermissionOfRequirement<R>,
        KindOf<R>
    >
}

type DuplicateName<
    Rs extends readonly unknown[],
    Seen extends string = never,
> = Rs extends readonly [infer H, ...infer T]
    ? NameOf<H> extends Seen
        ? NameOf<H>
        : DuplicateName<T, Seen | NameOf<H>>
    : never

/** A compile error naming the clash, instead of one entry silently replacing the other. */
type UniqueNames<Rs extends readonly AnyRequirement[]> = [
    DuplicateName<Rs>,
] extends [never]
    ? unknown
    : {
          readonly 'two requirements share a name; give one .as("…")': DuplicateName<Rs>
      }

/** `params.id` read off the validated input; `undefined` when any step is missing. */
function valueAt(input: unknown, path: string): unknown {
    return path
        .split('.')
        .reduce<unknown>(
            (node, key) =>
                node !== null && typeof node === 'object'
                    ? Reflect.get(node, key)
                    : undefined,
            input
        )
}

/** The id a requirement is about: what the controller mapped from the request, else the resource's default input field. */
function idOf(
    requirement: AnyRequirement,
    input: unknown,
    context: AuthenticatedContext
): string | undefined {
    if (requirement.mapping !== null) {
        const mapped = requirement.mapping({ input, context })
        return typeof mapped === 'string' && mapped !== '' ? mapped : undefined
    }
    const { key } = requirement.spec
    if (key === null) return undefined
    const raw = valueAt(input, key)
    return typeof raw === 'string' ? raw : undefined
}

/** The first name two requirements share, or `undefined` when every name is distinct. */
function duplicateName(specs: readonly RequirementSpec[]): string | undefined {
    const seen = new Set<string>()
    for (const spec of specs) {
        if (seen.has(spec.name)) return spec.name
        seen.add(spec.name)
    }
    return undefined
}

/** A function that returns one requirement or several, however the controller wrote it. */
type Mapped = AnyRequirement | readonly AnyRequirement[]
type Normalized<Ret extends Mapped> = Ret extends readonly AnyRequirement[]
    ? Ret
    : readonly [Ret]
const isMapping = (
    arg: unknown
): arg is (args: AccessArgs<unknown>) => Mapped => typeof arg === 'function'
const isMany = (ret: Mapped): ret is readonly AnyRequirement[] =>
    Array.isArray(ret)
const normalize = (ret: Mapped): readonly AnyRequirement[] =>
    isMany(ret) ? ret : [ret]

/** A value that answers every property, call and conversion with itself: what the audit feeds a mapping function. */
function probe(): unknown {
    return new Proxy(() => undefined, {
        get: (_target, key) =>
            key === Symbol.toPrimitive ? () => 'probe' : probe(),
        apply: () => probe(),
    })
}

/**
 * The requirements of a mapping function, for the boot audit. The function is run once on a stand-in input, which is why a
 * mapping should only read the input (`.on(input.params.id)`); one that does anything else may report fewer requirements,
 * and the audit then still sees the middleware, just not its list.
 */
function specsOfMapping(
    map: (args: AccessArgs<unknown>) => Mapped
): readonly RequirementSpec[] {
    try {
        return normalize(
            map({
                input: probe(),
                context: { auth: { isLoggedIn: true, user: { id: 'probe' } } },
            })
        ).map((requirement) => requirement.spec)
    } catch {
        return []
    }
}

/** Everything the access checks may ask of the request's Effect context; only the kinds a requirement uses are REQUIRED of a module. */
type AccessDeps =
    | AccessPolicy
    | ProjectScope
    | GroupScope
    | EnvironmentScope
    | ServiceScope
    | NodeScope
    | SubjectCapabilities

/**
 * The caller as the decision knows them. No validated actor is a 401: it means `requireAuth()` did not run before this.
 *
 * The credential ceiling and enrolled factors ride on `context.auth.user` (written by the session resolver), because
 * `CurrentActor` is the narrow `{ id, role }` the Effect boundary carries. Without them the capability store cannot
 * enforce an API key's scope or the organisation MFA policy.
 */
function credentialFactsOf(context: unknown): {
    credential?: Actor['credential']
    mfa?: Actor['mfa']
} {
    const user = (
        context as { auth?: { user?: Record<string, unknown> | null } } | null
    )?.auth?.user
    if (user === null || user === undefined) return {}
    const credential = user.credential
    const mfa = user.mfa
    return {
        ...(typeof credential === 'object' && credential !== null
            ? { credential: credential as Actor['credential'] }
            : {}),
        ...(typeof mfa === 'object' && mfa !== null
            ? { mfa: mfa as Actor['mfa'] }
            : {}),
    }
}

const callerOf = (context: unknown) =>
    Effect.gen(function* () {
        const actor = yield* Effect.serviceOption(CurrentActor)
        if (Option.isNone(actor)) return yield* new Unauthenticated({})
        return {
            id: actor.value.id,
            role: actor.value.kind === 'user' ? actor.value.role : 'system',
            ...credentialFactsOf(context),
        }
    })

/**
 * One decision-log line for a middleware that DECLARES the answer instead of computing one.
 *
 * `accessPublic`, `accessSelf`, `accessDelegated` and `accessDeferred` do not read `AccessPolicy` — adding it to their
 * requirements would widen every controller that declares one — so the entry carries the process's last known rollout
 * mode. The permission is `access:<kind>`: these are declarations, not catalog grants, and the log says so instead of
 * inventing a permission the catalog does not have.
 */
function recordDeclaration(args: {
    readonly kind: 'self' | 'public' | 'delegated' | 'deferred'
    readonly reason: string
    readonly actor: Actor | null
    readonly scope?: ScopeRef
}): void {
    recordAccessDecision({
        actor: args.actor,
        permission: `access:${args.kind}`,
        scope: args.scope ?? { kind: 'platform' },
        allowed: true,
        reason: args.reason,
        mode: activeAccessMode(),
    })
}

function middlewareOf<const Rs extends readonly AnyRequirement[], In>(
    resolve: (args: AccessArgs<unknown>) => readonly AnyRequirement[]
): Middleware<
    AuthenticatedContext,
    { readonly access: AccessRecord<Rs> } & Marked<
        AccessPolicy | ScopeServicesOf<Rs> | SubjectServicesOf<Rs>
    >,
    In,
    unknown,
    ErrorMap
> {
    // The middleware yields every plugin kind at runtime, by the scope each requirement names; the requirement it advertises is
    // the narrower set its `Rs` implies (`ScopeServicesOf`). They agree by construction, and a downcast is what says so.
    return effectMiddleware<
        AccessDeps,
        { readonly access: AccessRecord<Rs> },
        In,
        AuthenticatedContext
    >(function* ({ context, next }, input) {
        const caller = yield* callerOf(context)
        const requirements = resolve({ input, context })
        const duplicate = duplicateName(
            requirements.map((requirement) => requirement.spec)
        )
        if (duplicate !== undefined) {
            return yield* Effect.die(
                new Error(
                    `two requirements share the name "${duplicate}"; give one .as("…")`
                )
            )
        }
        const entries: [string, AccessEntry<Permission, ScopeKind>][] = []
        for (const requirement of requirements) {
            const { spec } = requirement
            const lineage: LineageOf<AccessDeps> = (scopeId) =>
                spec.scope === 'platform'
                    ? Effect.succeed([])
                    : Effect.flatMap(resolverService(spec.scope), (resolver) =>
                          resolver.lineage(scopeId)
                      )

            // `.onEach("serviceIds")`: every id must pass; the refusal names the ones that did not.
            if (spec.each !== null) {
                const raw = valueAt(input, spec.each)
                if (
                    !Array.isArray(raw) ||
                    raw.some((value) => typeof value !== 'string')
                ) {
                    return yield* Effect.die(
                        new Error(
                            `access ${spec.permission}: .onEach("${spec.each}") needs an array of ids`
                        )
                    )
                }
                const refusals: string[] = []
                let first: AccessEntry<Permission, ScopeKind> | undefined
                for (const one of raw as readonly string[]) {
                    const result = yield* Effect.result(
                        evaluate(spec, one, caller, lineage)
                    )
                    if (result._tag === 'Failure') {
                        if (result.failure instanceof AccessDenied) {
                            refusals.push(one)
                            continue
                        }
                        return yield* result.failure
                    }
                    first ??= result.success
                }
                if (refusals.length > 0) {
                    return yield* new AccessDenied({
                        permission: spec.permission,
                        scope: { kind: spec.scope, id: refusals[0] },
                        reason: `no access to ${refusals.join(', ')}`,
                    })
                }
                entries.push([
                    spec.name,
                    {
                        ...(first ?? {
                            permission: spec.permission,
                            scope: { kind: spec.scope },
                            via: 'permission' as const,
                            decision: null,
                        }),
                        id: undefined,
                        ids: raw as readonly string[],
                    },
                ])
                continue
            }

            const id = idOf(requirement, input, context)
            if ((spec.mapped || spec.key !== null) && id === undefined) {
                // The contract's schema validated the input before any middleware ran; a missing id is a wiring mistake.
                return yield* Effect.die(
                    new Error(
                        `access ${spec.permission}: the request has no id to locate this by`
                    )
                )
            }
            const entry = yield* evaluate(spec, id, caller, lineage)

            // The subset rule: a subject may never hold as much as, or more than, the caller.
            if (spec.notAbove) {
                if (id === undefined) {
                    return yield* Effect.die(
                        new Error(
                            `access ${spec.permission}: .notAbove() needs the subject's id`
                        )
                    )
                }
                const subjects = yield* SubjectCapabilities
                const policy = yield* AccessPolicy
                const target = yield* subjects.capabilities(id)
                const mine = yield* policy.store
                    .capabilities(caller, { kind: 'platform' })
                    .pipe(Effect.orDie)
                if (!isStrictSubset(target.permissions, mine.permissions)) {
                    return yield* new Forbidden({
                        reason: 'You may act only on an account with strictly fewer permissions than your own',
                    })
                }
            }
            entries.push([spec.name, entry])
        }
        // The proofs are keyed by names only the types know. This is the one place the dynamic record meets its mapped type.
        const access = Object.fromEntries(entries) as AccessRecord<Rs>
        return yield* next({ context: { access } })
    }) as Middleware<
        AuthenticatedContext,
        { readonly access: AccessRecord<Rs> } & Marked<
            AccessPolicy | ScopeServicesOf<Rs> | SubjectServicesOf<Rs>
        >,
        In,
        unknown,
        ErrorMap
    >
}

/**
 * The requirement of a procedure, in the controller: what permission, on what, found where.
 *
 * ```ts
 * procedure(contract.setRole)
 *   .use(requireAuth())                                                              // required first
 *   .use(accessRequired(Service.can('deploy')))                                      // the id is the resource's default field
 *   .use(accessRequired(                                                              // or mapped from the request
 *       User.can('get').on<ContractInput<typeof contract.get>>(({ input }) => input.params.id)
 *   ))
 * ```
 *
 * A mapping's `input` is typed by the type argument (`ContractInput<…>`), and the middleware then demands that shape of the
 * procedure it is used on, so a field that does not exist is a compile error and a mismatched procedure is refused. Several requirements are
 * ONE call (`accessRequired(a, b)`): all must pass, and the proofs are keyed by name. The middleware adds the scope plugins
 * it reads to the procedure's `R`.
 */
export function accessRequired<const Rs extends readonly AnyRequirement[]>(
    ...requirements: Rs & UniqueNames<Rs>
): ReturnType<typeof middlewareOf<Rs, InputOf<Rs> | undefined>>
export function accessRequired<I extends object, const Ret extends Mapped>(
    map: (args: AccessArgs<I>) => Ret
): ReturnType<
    typeof middlewareOf<Extract<Normalized<Ret>, readonly AnyRequirement[]>, I>
>
export function accessRequired(...args: readonly unknown[]): unknown {
    const [first] = args
    if (isMapping(first)) {
        return describe(
            middlewareOf<readonly AnyRequirement[], unknown>((a) =>
                normalize(first(a))
            ),
            { kind: 'required', requirements: specsOfMapping(first) }
        )
    }
    const requirements = args.filter(
        (arg): arg is AnyRequirement => arg instanceof RequirementBuilder
    )
    return describe(
        middlewareOf<readonly AnyRequirement[], unknown>(() => requirements),
        {
            kind: 'required',
            requirements: requirements.map((requirement) => requirement.spec),
        }
    )
}

/**
 * Either requirement: the first that passes decides, and `context.access.matched` names it.
 *
 * ```ts
 * .use(anyOf(Service.can('deploy').as('deployer'), Service.can('update').as('editor')))
 * ```
 *
 * Each alternative is decided on its own permission and scope. A denial (or a scope that does not exist) moves to the next
 * one; when every alternative refuses, the first failure is what the caller sees. `access.entry` carries the winning proof,
 * so a handler can read its permission and scope without guessing which alternative matched.
 */
export type AnyOfAccess<Rs extends readonly AnyRequirement[]> = {
    readonly access: {
        readonly matched: NameOf<Rs[number]>
        readonly entry: AccessEntry<
            PermissionOfRequirement<Rs[number]>,
            KindOf<Rs[number]>
        >
    }
}

export function anyOf<const Rs extends readonly AnyRequirement[]>(
    ...requirements: Rs & UniqueNames<Rs>
): Middleware<
    AuthenticatedContext,
    AnyOfAccess<Rs> &
        Marked<AccessPolicy | ScopeServicesOf<Rs> | SubjectServicesOf<Rs>>,
    InputOf<Rs>,
    unknown,
    ErrorMap
> {
    const middleware = effectMiddleware<
        AccessDeps,
        AnyOfAccess<Rs>,
        InputOf<Rs>,
        AuthenticatedContext
    >(function* ({ context, next }, input) {
        const caller = yield* callerOf(context)
        let firstFailure: unknown
        for (const requirement of requirements as readonly AnyRequirement[]) {
            const { spec } = requirement
            const id = idOf(requirement, input, context)
            if ((spec.mapped || spec.key !== null) && id === undefined) {
                return yield* Effect.die(
                    new Error(
                        `access ${spec.permission}: the request has no id to locate this by`
                    )
                )
            }
            const outcome = yield* Effect.result(
                evaluate(spec, id, caller, (scopeId) =>
                    spec.scope === 'platform'
                        ? Effect.succeed([])
                        : Effect.flatMap(
                              resolverService(spec.scope),
                              (resolver) => resolver.lineage(scopeId)
                          )
                )
            )
            if (outcome._tag === 'Success') {
                // The winning alternative, named: a refusal log alone would not say which of the alternatives was tried
                // first, and that order is the policy. In shadow mode `evaluate` cannot fail, so the alternative that
                // "matched" may still carry a would-deny: the entry reports that decision rather than assuming an allow.
                recordAccessDecision({
                    actor: caller,
                    permission: spec.permission,
                    scope: outcome.success.scope,
                    allowed: outcome.success.decision?.allowed ?? true,
                    reason: `anyOf: alternative "${spec.name}" matched`,
                    mode: activeAccessMode(),
                })
                return yield* next({
                    context: {
                        access: {
                            matched: spec.name,
                            entry: outcome.success,
                        } as AnyOfAccess<Rs>['access'],
                    },
                })
            }
            firstFailure ??= outcome.failure
        }
        if (firstFailure === undefined) {
            return yield* Effect.die(
                new Error('anyOf needs at least one requirement')
            )
        }
        // Every alternative refused: the final refusal names the permission and scope of the first one, which is what the
        // caller sees, plus the reason every alternative is folded into.
        const first = (requirements as readonly AnyRequirement[])[0]
        const refusal =
            firstFailure instanceof AccessDenied ? firstFailure : undefined
        recordAccessDecision({
            actor: caller,
            permission:
                refusal?.permission ?? first?.spec.permission ?? 'access:anyOf',
            scope:
                refusal?.scope ??
                (first === undefined
                    ? { kind: 'platform' }
                    : { kind: first.spec.scope }),
            allowed: false,
            reason: `anyOf: no alternative matched (${refusal?.reason ?? 'refused'})`,
            mode: activeAccessMode(),
        })
        return yield* Effect.fail(firstFailure)
    })
    return describe(middleware, {
        kind: 'required',
        requirements: (requirements as readonly AnyRequirement[]).map(
            (requirement) => requirement.spec
        ),
    }) as never
}

/**
 * The caller acts on their own record. Unlike a permission, this is CHECKED, not assumed:
 *
 * `on` is mandatory and never defaults to the id in the input: the caller states WHICH id must be theirs, so a reader sees what
 * is compared. `accessSelf(reason, ({ input }) => input.params.id)` refuses with 403 unless that id is the caller's;
 * a procedure with no id in its input names the session's own (`({ context }) => context.auth.user.id`), which is the explicit
 * way to say "nothing here can name another record". It does not depend on the rollout mode: whose record it is is an identity
 * fact, not a rollout. The proof carries `context.access.self.id`, the one id the handler may act on.
 */
export function accessSelf<I extends object = object>(
    reason: string,
    on: (args: AccessArgs<I>) => string
) {
    const middleware = effectMiddleware<
        never,
        {
            readonly access: {
                readonly self: { readonly reason: string; readonly id: string }
            }
        },
        I | undefined,
        AuthenticatedContext
    >(function* ({ context, next }, input) {
        const caller = yield* callerOf(context)
        // An API key scoped to a project or environment is a resource credential (`AUTH-056`). Account-level routes —
        // sessions, API keys, step-up, self-export — are outside that scope, so a scoped key is refused rather than
        // silently acting with its owner's account.
        if (
            caller.credential !== undefined &&
            caller.credential.scope.type !== 'platform'
        ) {
            return yield* new Forbidden({
                reason: 'a project- or environment-scoped key cannot act on the account itself',
            })
        }
        if (on({ input: input as I, context }) !== caller.id) {
            return yield* new Forbidden({
                reason: 'You can only act on your own record',
            })
        }
        recordDeclaration({ kind: 'self', reason, actor: caller })
        return yield* next({
            context: { access: { self: { reason, id: caller.id } } },
        })
    })
    return describe(middleware, { kind: 'self', reason })
}

/** The only anonymous form. The reason is mandatory and appears in the generated public surface. */
export function accessPublic(reason: string) {
    if (reason.trim() === '') {
        throw new Error('accessPublic needs a reason: why is this route open?')
    }
    const middleware = effectMiddleware<
        never,
        { readonly access: { readonly public: { readonly reason: string } } }
    >(function* ({ context, next }) {
        recordDeclaration({
            kind: 'public',
            reason,
            actor: actorOf(context),
        })
        return yield* next({ context: { access: { public: { reason } } } })
    })
    return describe(middleware, { kind: 'public', reason })
}

/**
 * The decision belongs to another service: this procedure is a typed CLIENT call (the BFF's delegation surface and its
 * composition screens), and the callee enforces on the leg it receives.
 *
 * It is a declaration, not an omission: the route is listed in the audit's `delegated` surface with the reason, and it is
 * deliberately NOT in the public surface — the callee still decides, and an anonymous caller reaches a public callee route
 * only because that callee declared it public. No actor is required here for the same reason (health probes and setup
 * procedures are legitimately anonymous at the callee).
 */
export function accessDelegated(reason: string) {
    if (reason.trim() === '') {
        throw new Error(
            'accessDelegated needs a reason: which service decides, and why is it not decided here?'
        )
    }
    const middleware = effectMiddleware<
        never,
        {
            readonly access: {
                readonly delegated: { readonly reason: string }
            }
        }
    >(function* ({ context, next }) {
        recordDeclaration({
            kind: 'delegated',
            reason,
            actor: actorOf(context),
        })
        return yield* next({
            context: { access: { delegated: { reason } } },
        })
    })
    return describe(middleware, { kind: 'delegated', reason })
}

/** The decision is made in the handler (`Resource.require(...)`); this states that on purpose and satisfies the type. */
export function accessDeferred(reason: string) {
    if (reason.trim() === '') {
        throw new Error(
            'accessDeferred needs a reason: why is it not known here?'
        )
    }
    const middleware = effectMiddleware<
        never,
        { readonly access: { readonly deferred: { readonly reason: string } } },
        unknown,
        AuthenticatedContext
    >(function* ({ context, next }) {
        const caller = yield* callerOf(context)
        recordDeclaration({ kind: 'deferred', reason, actor: caller })
        return yield* next({ context: { access: { deferred: { reason } } } })
    })
    return describe(middleware, { kind: 'deferred', reason })
}
