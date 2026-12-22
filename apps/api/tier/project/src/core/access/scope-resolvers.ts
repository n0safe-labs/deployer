import { Effect } from 'effect'

import {
    ScopeNotFound,
    type ScopeFacts,
    type ScopeRef,
    type ScopeResolverShape,
} from '@deployer/nest-effect'
import {
    DatabasePort,
    type DatabaseShape,
} from '@deployer/shared/core/modules/database/storage'

import { ProjectStore } from '@project/modules/project/repositories/project.repository'
import { ServiceStore } from '@project/modules/service/repositories/service.repository'

/**
 * The `live` scope resolvers: where a project, environment or service sits, read from this service's own tables.
 *
 * The access middleware only needs a lineage (to collect grants) and a few facts (for data conditions). Resolving them
 * here, in the owner, is what lets a project-scoped declaration work without a network round-trip (`AUTHZ-017`).
 *
 * The store is a constructor argument because the resolvers need it at call time, not as an Effect requirement: the
 * shape is `Effect<…>`-only, and the module provides the existing `ProjectScope`/`EnvironmentScope`/`ServiceScope`
 * tags with `useFactory: (db) => new XLive(db)`.
 *
 * A store failure is a defect (a database outage is not "not found"); only a genuinely absent row is `ScopeNotFound`,
 * which the boundary answers as a concealed 404.
 */
abstract class StoreScope implements ScopeResolverShape {
    abstract readonly kind: ScopeResolverShape['kind']

    constructor(protected readonly database: DatabaseShape) {}

    protected withDb<A, E>(effect: Effect.Effect<A, E, DatabasePort>) {
        return Effect.provideService(effect, DatabasePort, this.database)
    }

    protected notFound(kind: ScopeRef['kind'], id: string) {
        return Effect.fail(new ScopeNotFound({ scopeKind: kind, id }))
    }

    /** `service -> project` and `environment -> project` both need the project's owner for the `owner` condition. */
    protected projectOwner(projectId: string) {
        return this.withDb(ProjectStore.live.findById(projectId)).pipe(
            Effect.orDie,
            Effect.map((project) => project?.ownerId ?? null)
        )
    }

    abstract lineage(
        id: string
    ): Effect.Effect<readonly ScopeRef[], ScopeNotFound>
    abstract facts(id: string): Effect.Effect<ScopeFacts, ScopeNotFound>
}

export class ProjectScopeLive extends StoreScope {
    readonly kind = 'project' as const

    private load(id: string) {
        return this.withDb(ProjectStore.live.findById(id)).pipe(Effect.orDie)
    }

    lineage(id: string) {
        return Effect.gen({ self: this }, function* () {
            const project = yield* this.load(id)
            return project
                ? [{ kind: 'project', id } as const]
                : yield* this.notFound('project', id)
        })
    }

    facts(id: string) {
        return Effect.gen({ self: this }, function* () {
            const project = yield* this.load(id)
            return project
                ? ({ ownerId: project.ownerId } satisfies ScopeFacts)
                : yield* this.notFound('project', id)
        })
    }
}

export class EnvironmentScopeLive extends StoreScope {
    readonly kind = 'environment' as const

    private load(id: string) {
        return this.withDb(ProjectStore.live.findEnvironmentById(id)).pipe(
            Effect.orDie
        )
    }

    lineage(id: string) {
        return Effect.gen({ self: this }, function* () {
            const environment = yield* this.load(id)
            return environment
                ? ([
                      { kind: 'environment', id },
                      { kind: 'project', id: environment.projectId },
                  ] as const)
                : yield* this.notFound('environment', id)
        })
    }

    facts(id: string) {
        return Effect.gen({ self: this }, function* () {
            const environment = yield* this.load(id)
            if (!environment) return yield* this.notFound('environment', id)
            return {
                ownerId: yield* this.projectOwner(environment.projectId),
                // The catalog's condition vocabulary says `dev`; the environment rows carry `development`.
                environmentKind:
                    environment.type === 'development'
                        ? ('dev' as const)
                        : environment.type,
            } satisfies ScopeFacts
        })
    }
}

export class ServiceScopeLive extends StoreScope {
    readonly kind = 'service' as const

    private load(id: string) {
        return this.withDb(ServiceStore.live.findById(id)).pipe(Effect.orDie)
    }

    lineage(id: string) {
        return Effect.gen({ self: this }, function* () {
            const service = yield* this.load(id)
            return service
                ? ([
                      { kind: 'service', id },
                      { kind: 'project', id: service.projectId },
                  ] as const)
                : yield* this.notFound('service', id)
        })
    }

    facts(id: string) {
        return Effect.gen({ self: this }, function* () {
            const service = yield* this.load(id)
            if (!service) return yield* this.notFound('service', id)
            return {
                ownerId: yield* this.projectOwner(service.projectId),
            } satisfies ScopeFacts
        })
    }
}
