import { Context } from 'effect'

import { domainError } from '@n0safe-labs/effect-core'

import type { ScopeKind } from '@deployer/auth/authz'

import type { Effect } from 'effect'

/** A node of a lineage: a scope kind and, except for the platform, the id of the thing. */
export type ScopeRef = { readonly kind: ScopeKind; readonly id?: string }

/** Facts a condition may read about a scope, loaded by its owner. */
export type ScopeFacts = {
    readonly ownerId?: string | null
    readonly environmentKind?:
        'production' | 'staging' | 'preview' | 'dev' | null
}

/** The scope does not exist (or is not visible to this service): concealed as a 404 rather than revealed as a 403. */
export class ScopeNotFound extends domainError('ScopeNotFound', 'not_found')<{
    readonly scopeKind: ScopeKind
    readonly id: string
}>() {
    override publicMessage(): string {
        return `${this.scopeKind} not found`
    }
}

/**
 * What a scope plugin provides: where a thing sits (its lineage up to, but excluding, the platform) and the facts about
 * it. The service that owns the entity provides the `live` Layer over its own tables; every other service provides a
 * `remote` Layer over the owner's client. Same tag, same shape: not a second kind of service.
 */
export type ScopeResolverShape = {
    readonly kind: Exclude<ScopeKind, 'platform'>
    /** The scope itself first, then each ancestor: `service -> project`. The platform is appended by the middleware. */
    readonly lineage: (
        id: string
    ) => Effect.Effect<readonly ScopeRef[], ScopeNotFound>
    readonly facts: (id: string) => Effect.Effect<ScopeFacts, ScopeNotFound>
}

export class ProjectScope extends Context.Service<
    ProjectScope,
    ScopeResolverShape
>()('access/ProjectScope') {}
/** Machinery only: no procedure declares a `group` scope yet; the project service owns the eventual resolver. */
export class GroupScope extends Context.Service<
    GroupScope,
    ScopeResolverShape
>()('access/GroupScope') {}
export class EnvironmentScope extends Context.Service<
    EnvironmentScope,
    ScopeResolverShape
>()('access/EnvironmentScope') {}
export class ServiceScope extends Context.Service<
    ServiceScope,
    ScopeResolverShape
>()('access/ServiceScope') {}
export class NodeScope extends Context.Service<NodeScope, ScopeResolverShape>()(
    'access/NodeScope'
) {}

/** The tag a scope kind resolves through. The platform has none: it is always the root. */
export const scopeTags = {
    project: ProjectScope,
    group: GroupScope,
    environment: EnvironmentScope,
    service: ServiceScope,
    node: NodeScope,
} as const

export type ScopeTagOf<K extends ScopeKind> = K extends 'platform'
    ? never
    : (typeof scopeTags)[Extract<K, keyof typeof scopeTags>]

/** The Effect identifier a kind's plugin registers: the `R` the middleware adds to a procedure. `never` for the platform. */
export type ScopeServiceOf<K extends ScopeKind> = [ScopeTagOf<K>] extends [
    never,
]
    ? never
    : ScopeTagOf<K> extends Context.Service<
            infer Identifier,
            ScopeResolverShape
        >
      ? Identifier
      : never
