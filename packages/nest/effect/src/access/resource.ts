import { Effect, Option } from 'effect'

import { CurrentActor } from '@n0safe-labs/effect-core'

import {
    isPermission,
    type Permission,
    type ScopeKind,
} from '@deployer/auth/authz'

import { Authorized, mint } from './authorized'
import { type AccessArgs } from './context'
import { evaluate } from './decision'
import { DecisionLedger } from './ledger'
import { AccessPolicy } from './policy'
import { SubjectCapabilities } from './subject'
import {
    EnvironmentScope,
    GroupScope,
    NodeScope,
    ProjectScope,
    ServiceScope,
    type ScopeNotFound,
    type ScopeResolverShape,
    type ScopeServiceOf,
} from './scope'

import type { AccessDenied } from './errors'

/** `service:deploy` -> `service`. The first colon splits, so `cluster:join-token:reveal` is `cluster`. */
export type ResourceOf<P extends string> = P extends `${infer R}:${string}`
    ? R
    : never

/** The resource names the catalog declares. */
export type ResourceName = ResourceOf<Permission>

/** `service` -> `read | create | update | deploy | …`, straight from the catalog. */
export type ActionOf<R extends string> = Permission extends infer P
    ? P extends `${R}:${infer A}`
        ? A
        : never
    : never

/** `params.id` -> `{ params: { id: string } }`: what a resource's default id field demands of the input. */
export type NestedInput<Path extends string> =
    Path extends `${infer Head}.${infer Tail}`
        ? { readonly [K in Head]: NestedInput<Tail> }
        : { readonly [K in Path]: string }

/** What a resource declares about itself. */
export type ResourceDefinition<
    K extends ScopeKind,
    Key extends string | undefined,
    A extends string = string,
> = {
    /** The scope kind its permissions are checked in. `platform` resources have no lineage. */
    readonly scope: K
    /**
     * The input field the resource is normally found under (`serviceId`, or a dotted path such as `params.id`). When it
     * is set, `.on(...)` is optional; when it is not, the controller must say which field. For a `platform` resource
     * the id names the *subject* (the user being acted on), not a scope, and is what `.orSelf()` compares with the caller.
     */
    readonly idKey?: Key
    /**
     * The actions checked on a different scope than the resource's own.
     *
     * `service:create` names a `projectId`, not a service: the grant is held on the parent project, so it must resolve
     * through `ProjectScope`. Without this the middleware would look up a service whose id is a project's.
     */
    readonly actionScopes?: Partial<Record<A, ScopeKind>>
}

/** The default when a resource overrides no action: a shape with no real action key, so `ActionScopeOf` keeps `K`. */
type NoActionScopes = { readonly __actionScopes?: never }

/** The scope one action is checked in: its own override, else the resource's. */
export type ActionScopeOf<
    K extends ScopeKind,
    A extends string,
    Scopes extends Partial<Record<string, ScopeKind>>,
> = A extends keyof Scopes ? Extract<Scopes[A], ScopeKind> : K

/** A requirement as data: everything the middleware needs, nothing it must guess. */
export type RequirementSpec = {
    readonly resource: string
    readonly scope: ScopeKind
    readonly permission: Permission
    /** The resource's default input field (or dotted path) holding the id, or `null` when there is none. */
    readonly key: string | null
    /** The controller mapped the id with `.on(({ input }) => …)`: that function wins over `key`. */
    readonly mapped: boolean
    /** The resource's own id key: what `.orSelf()` falls back to on a platform resource. */
    readonly defaultKey: string | null
    readonly name: string
    readonly orSelf: boolean
    /** The input field holding a list of ids (`.onEach("serviceIds")`): every one must pass. */
    readonly each: string | null
    /** `.notAbove()`: the subject's effective permissions must be a strict subset of the caller's. */
    readonly notAbove: boolean
}

declare const requirementTypes: unique symbol

type UnionToIntersection<U> = (
    U extends unknown ? (x: U) => void : never
) extends (x: infer I) => void
    ? I
    : never

/**
 * The fluent builder `Resource.can(action)` returns. Immutable: every step returns a new one.
 *
 * `P` is the permission, `Input` what the procedure's input must carry for it to be locatable, `N` the name in
 * `context.access`, `K` the scope kind (so the middleware can say which scope plugin it needs), and `DK` the resource's
 * default id key while it is still the one in use (`undefined` once `.on(...)` named another).
 */
export class RequirementBuilder<
    P extends Permission,
    Input extends object,
    N extends string,
    K extends ScopeKind,
    DK extends string | undefined = undefined,
    NB extends boolean = false,
> {
    /**
     * `input` is a function parameter on purpose: a requirement that needs LESS of the input is usable where more is
     * given, so `Builder<object>` is assignable to `Builder<{ serviceId: string }>` and not the other way round.
     */
    declare readonly [requirementTypes]?: {
        permission: P
        input: (input: Input) => void
        name: N
        kind: K
    }
    readonly spec: RequirementSpec
    /** The mapping from the request to the id, when the controller wrote one. */
    readonly mapping: ((args: AccessArgs<unknown>) => string) | null

    constructor(
        spec: RequirementSpec,
        mapping: ((args: AccessArgs<unknown>) => string) | null = null
    ) {
        this.spec = spec
        this.mapping = mapping
    }

    /**
     * The id this requirement is about, mapped from the request:
     * `User.can('get').on<ContractInput<typeof userContract.findById>>(({ input, context }) => input.params.id)`.
     *
     * `input` is typed by the type argument (or an annotation), `ContractInput<typeof contract.procedure>`; `.use(...)` then
     * refuses a procedure whose input is not that shape, and a field that does not exist is a compile error. On a
     * platform resource the id is the *subject* (the user acted on), not a scope: it is only used by `.orSelf()` and by
     * rules that compare it with the caller. It replaces the resource's default id field.
     */
    on(value: string): RequirementBuilder<P, object, N, K, undefined, NB>
    on<I extends object>(
        mapping: (args: AccessArgs<I>) => string
    ): RequirementBuilder<P, I, N, K, undefined, NB>
    on(
        source: string | ((args: AccessArgs<never>) => string)
    ): RequirementBuilder<P, never, N, K, undefined, NB> {
        // A value is what the inferred form hands over (`accessRequired(({ input }) => X.can('get').on(input.params.id))`: the
        // function around the requirement already ran on this request). A function is the explicit form, evaluated per request.
        // The request's input IS the mapping's `I` by the time it runs (the contract validated it); the builder stores the
        // function type-erased because one builder serves any procedure: a narrowing of the parameter, never of the result.
        const mapping =
            typeof source === 'string'
                ? () => source
                : (source as (args: AccessArgs<unknown>) => string)
        return new RequirementBuilder({ ...this.spec, mapped: true }, mapping)
    }

    /** The name the proof takes in `context.access`; required when two requirements share a resource. */
    as<const Name extends string>(
        name: Name
    ): RequirementBuilder<P, Input, Name, K, DK, NB> {
        return new RequirementBuilder({ ...this.spec, name }, this.mapping)
    }

    /**
     * `.onEach("serviceIds")`: one requirement over a LIST of ids; every one must pass.
     *
     * The refusal names the ids that failed, so a bulk operation says which element it refused instead of only that one
     * of them did. An empty list passes vacuously: nothing was asked of a scope.
     */
    onEach<const Key extends string>(
        key: Key
    ): RequirementBuilder<
        P,
        Readonly<Record<Key, readonly string[]>>,
        N,
        K,
        DK,
        NB
    > {
        if (this.spec.scope === 'platform') {
            throw new Error(
                `${this.spec.permission}: .onEach() needs a scope per id; a platform requirement has none`
            )
        }
        return new RequirementBuilder(
            {
                ...this.spec,
                key: null,
                mapped: false,
                each: key,
            },
            null
        )
    }

    /**
     * The subset rule (design §6.3): the subject this requirement names must hold strictly fewer permissions than the
     * caller, so an account can never act on a peer or a superior.
     *
     * The subject's capabilities come from the `SubjectCapabilities` plugin (identity provides it); the caller's from the
     * same snapshot `AccessPolicy` decides with.
     */
    notAbove(): RequirementBuilder<P, Input, N, K, DK, true> {
        // The subject's id: what `.on(...)` mapped, else the resource's default field (`userId` for a user).
        const key = this.spec.mapped
            ? this.spec.key
            : (this.spec.key ?? this.spec.defaultKey)
        return new RequirementBuilder(
            { ...this.spec, key, notAbove: true },
            this.mapping
        )
    }

    /** Pass when the id in the input is the caller's own, with no permission needed. */
    orSelf(): RequirementBuilder<
        P,
        Input & (DK extends string ? NestedInput<DK> : object),
        N,
        K,
        DK,
        NB
    > {
        const key = this.spec.mapped
            ? 'mapped'
            : (this.spec.key ?? this.spec.defaultKey)
        if (key === null) {
            throw new Error(
                `${this.spec.permission}: .orSelf() needs an id to compare with the caller; map it with .on(({ input }) => input.…)`
            )
        }
        return new RequirementBuilder(
            {
                ...this.spec,
                key: this.spec.mapped ? this.spec.key : key,
                orSelf: true,
            },
            this.mapping
        )
    }
}

/** Any builder, whatever it demands. */
export type AnyRequirement = RequirementBuilder<
    Permission,
    never,
    string,
    ScopeKind,
    string | undefined,
    boolean
>

/** The input a list of requirements needs: every requirement's input, together. */
export type InputOf<Rs extends readonly AnyRequirement[]> = UnionToIntersection<
    Rs[number] extends infer R
        ? R extends RequirementBuilder<
              Permission,
              infer I,
              string,
              ScopeKind,
              string | undefined,
              boolean
          >
            ? I
            : never
        : never
>

export type NameOf<R> =
    R extends RequirementBuilder<
        Permission,
        never,
        infer N,
        ScopeKind,
        string | undefined,
        boolean
    >
        ? N
        : never
export type PermissionOfRequirement<R> =
    R extends RequirementBuilder<
        infer P,
        never,
        string,
        ScopeKind,
        string | undefined,
        boolean
    >
        ? P
        : never
export type KindOf<R> =
    R extends RequirementBuilder<
        Permission,
        never,
        string,
        infer K,
        string | undefined,
        boolean
    >
        ? K
        : never

/** The requirement list uses `.notAbove()`: the subject-capabilities plugin joins the procedure's `R`. */
export type NotAboveOf<Rs extends readonly AnyRequirement[]> =
    Rs[number] extends infer R
        ? R extends RequirementBuilder<
              Permission,
              never,
              string,
              ScopeKind,
              string | undefined,
              infer B
          >
            ? B extends true
                ? true
                : never
            : never
        : never

/** The scope plugins a requirement list needs from the Effect context: the `R` the middleware adds to a procedure. */
export type ScopeServicesOf<Rs extends readonly AnyRequirement[]> =
    ScopeServiceOf<KindOf<Rs[number]>>

/** `.notAbove()` in the list adds the subject-capabilities plugin to the procedure's `R`. */
export type SubjectServicesOf<Rs extends readonly AnyRequirement[]> = [
    NotAboveOf<Rs>,
] extends [never]
    ? never
    : SubjectCapabilities

/** The input a requirement on `K` found under `Key` demands. A platform resource has no id until `.on(...)`. */
type DefaultInput<
    K extends ScopeKind,
    Key extends string | undefined,
> = K extends 'platform'
    ? object
    : Key extends string
      ? NestedInput<Key>
      : object

/** The plugin a scope kind resolves through, as an Effect: the plugin is an ordinary service in the request's context. */
export function resolverService(
    kind: Exclude<ScopeKind, 'platform'>
): Effect.Effect<
    ScopeResolverShape,
    never,
    | ProjectScope
    | GroupScope
    | EnvironmentScope
    | ServiceScope
    | NodeScope
> {
    switch (kind) {
        case 'project':
            return Effect.gen(function* () {
                return yield* ProjectScope
            })
        case 'group':
            return Effect.gen(function* () {
                return yield* GroupScope
            })
        case 'environment':
            return Effect.gen(function* () {
                return yield* EnvironmentScope
            })
        case 'service':
            return Effect.gen(function* () {
                return yield* ServiceScope
            })
        case 'node':
            return Effect.gen(function* () {
                return yield* NodeScope
            })
    }
}

/** A scoped resource is decided on an id; a platform one on none, or on the subject's. */
type RequireIds<K extends ScopeKind> = K extends 'platform'
    ? [subject?: string]
    : [id: string]

/** A resource: the vocabulary a service exports for the things it owns. */
export type Resource<
    R extends string,
    K extends ScopeKind,
    Key extends string | undefined,
    Scopes extends Partial<Record<string, ScopeKind>> = NoActionScopes,
> = {
    readonly name: R
    readonly scope: K
    readonly idKey: Key | undefined
    /** `Service.can("deploy")`: the requirement for `service:deploy`, typed by the catalog. */
    can<const A extends ActionOf<R>>(
        action: A
    ): RequirementBuilder<
        Extract<`${R}:${A}`, Permission>,
        DefaultInput<ActionScopeOf<K, A, Scopes>, Key>,
        R,
        ActionScopeOf<K, A, Scopes>,
        Key
    >
    /**
     * The same requirement, decided inside a handler: `yield* Service.require('update', svc.id)`. It fails with
     * `AccessDenied` (or `ScopeNotFound`, a 404) and succeeds with an `Authorized` proof that a mutating service method
     * can demand. A platform resource takes no id, or the subject's.
     */
    require<const A extends ActionOf<R>>(
        action: A,
        ...id: RequireIds<ActionScopeOf<K, A, Scopes>>
    ): Effect.Effect<
        Authorized<
            Extract<`${R}:${A}`, Permission>,
            ActionScopeOf<K, A, Scopes>
        >,
        AccessDenied | ScopeNotFound,
        | CurrentActor
        | AccessPolicy
        | ScopeServiceOf<ActionScopeOf<K, A, Scopes>>
    >
}

/** Describe a resource once, where the entity lives. */
export function defineResource<
    const R extends ResourceName,
    const K extends ScopeKind,
    const Key extends string | undefined = undefined,
    const Scopes extends Partial<Record<string, ScopeKind>> = NoActionScopes,
>(
    name: R,
    definition: ResourceDefinition<K, Key, ActionOf<R>> & {
        readonly actionScopes?: Scopes
    }
): Resource<R, K, Key, Scopes> {
    const idKey = definition.idKey
    const scopeKind = definition.scope
    const actionScopes: Partial<Record<string, ScopeKind>> =
        definition.actionScopes ?? {}
    const scopeOfAction = (action: string): ScopeKind =>
        actionScopes[action] ?? scopeKind

    const requireNow = (
        action: string,
        ...ids: readonly (string | undefined)[]
    ) => {
        const permission = `${name}:${action}`
        if (!isPermission(permission)) {
            throw new Error(`${permission} is not in the permission catalog`)
        }
        const actionScope = scopeOfAction(action)
        const spec: RequirementSpec = {
            resource: name,
            scope: actionScope,
            permission,
            key: null,
            mapped: false,
            defaultKey: idKey ?? null,
            name,
            orSelf: false,
            each: null,
            notAbove: false,
        }
        return Effect.gen(function* () {
            const actor = yield* CurrentActor
            const entry = yield* evaluate(
                spec,
                ids[0],
                {
                    id: actor.id,
                    role: actor.kind === 'user' ? actor.role : 'system',
                },
                (scopeId) =>
                    actionScope === 'platform'
                        ? Effect.succeed([])
                        : Effect.flatMap(
                              resolverService(actionScope),
                              (resolver) => resolver.lineage(scopeId)
                          )
            )
            const ledger = yield* Effect.serviceOption(DecisionLedger)
            if (Option.isSome(ledger)) yield* ledger.value.decided()
            return new Authorized(entry, mint)
        })
    }

    return {
        name,
        scope: definition.scope,
        idKey,
        // The implementation yields every plugin kind; the declared type narrows it to this action's own, which
        // `K` fixes but TypeScript cannot relate to a runtime `switch`. This is the one assertion the handler path needs
        // (a narrowing of `R` and of the proof's permission, never a widening).
        require: <const A extends ActionOf<R>>(
            action: A,
            ...id: RequireIds<ActionScopeOf<K, A, Scopes>>
        ) =>
            requireNow(action, ...id) as Effect.Effect<
                Authorized<
                    Extract<`${R}:${A}`, Permission>,
                    ActionScopeOf<K, A, Scopes>
                >,
                AccessDenied | ScopeNotFound,
                | CurrentActor
                | AccessPolicy
                | ScopeServiceOf<ActionScopeOf<K, A, Scopes>>
            >,
        can: <const A extends ActionOf<R>>(action: A) => {
            const permission = `${name}:${action}`
            if (!isPermission(permission)) {
                throw new Error(
                    `${permission} is not in the permission catalog`
                )
            }
            const actionScope = scopeOfAction(action)
            return new RequirementBuilder<
                Extract<`${R}:${A}`, Permission>,
                DefaultInput<ActionScopeOf<K, A, Scopes>, Key>,
                R,
                ActionScopeOf<K, A, Scopes>,
                Key
            >({
                resource: name,
                scope: actionScope,
                permission,
                // A scoped resource is located by its id; a platform one has none unless `.on(...)` names a subject.
                key: actionScope === 'platform' ? null : (idKey ?? null),
                mapped: false,
                defaultKey: idKey ?? null,
                name,
                orSelf: false,
                each: null,
                notAbove: false,
            })
        },
    }
}
