import { Context, Effect } from 'effect'

import {
    resolveEffectiveDependencies,
    type EffectiveDependenciesInput,
} from './group-dependency-resolution'

import {
    GroupDependenciesRepository,
    type EffectiveDependencyView,
    type GroupDependencyView,
} from '../repositories/group-dependencies.repository'

import type { DatabasePort } from '@project/core/database/database.port'

export type GroupDependenciesShape = {
    readonly list: (
        ownerId: string,
        groupId: string
    ) => Effect.Effect<
        GroupDependencyView[],
        unknown,
        DatabasePort | GroupDependenciesRepository
    >
    readonly add: (
        ownerId: string,
        groupId: string,
        target: {
            readonly dependsOnGroupId: string | null
            readonly dependsOnServiceId: string | null
            readonly isRequired: boolean
        }
    ) => Effect.Effect<
        GroupDependencyView,
        unknown,
        DatabasePort | GroupDependenciesRepository
    >
    readonly remove: (
        ownerId: string,
        groupId: string,
        id: string
    ) => Effect.Effect<
        boolean,
        unknown,
        DatabasePort | GroupDependenciesRepository
    >
    readonly effective: (
        ownerId: string,
        serviceId: string
    ) => Effect.Effect<
        {
            readonly serviceId: string
            readonly edges: EffectiveDependencyView[]
            readonly requiredServiceIds: string[]
            readonly optionalServiceIds: string[]
        } | null,
        unknown,
        DatabasePort | GroupDependenciesRepository
    >
}

export class GroupDependenciesService extends Context.Service<
    GroupDependenciesService,
    GroupDependenciesShape
>()('project/GroupDependenciesService') {
    static readonly live = class GroupDependenciesServiceImpl implements GroupDependenciesShape {
        list(
            ownerId: string,
            groupId: string
        ): ReturnType<GroupDependenciesShape['list']> {
            return Effect.gen(function* () {
                const repository = yield* GroupDependenciesRepository
                return yield* repository.list(ownerId, groupId)
            })
        }

        add(
            ownerId: string,
            groupId: string,
            target: {
                readonly dependsOnGroupId: string | null
                readonly dependsOnServiceId: string | null
                readonly isRequired: boolean
            }
        ): ReturnType<GroupDependenciesShape['add']> {
            return Effect.gen(function* () {
                const repository = yield* GroupDependenciesRepository
                return yield* repository.add(ownerId, groupId, target)
            })
        }

        remove(
            ownerId: string,
            groupId: string,
            id: string
        ): ReturnType<GroupDependenciesShape['remove']> {
            return Effect.gen(function* () {
                const repository = yield* GroupDependenciesRepository
                return yield* repository.remove(ownerId, groupId, id)
            })
        }

        effective(
            ownerId: string,
            serviceId: string
        ): ReturnType<GroupDependenciesShape['effective']> {
            return Effect.gen(function* () {
                const repository = yield* GroupDependenciesRepository
                const data = yield* repository.resolve(ownerId, serviceId)
                if (data === null) return null
                const resolved = resolveEffectiveDependencies(
                    data as EffectiveDependenciesInput
                )
                return {
                    serviceId,
                    edges: resolved.edges.map((edge) => ({
                        ...edge,
                        dependsOnName:
                            data.names[edge.dependsOnServiceId] ?? null,
                    })),
                    requiredServiceIds: [...resolved.requiredServiceIds],
                    optionalServiceIds: [...resolved.optionalServiceIds],
                }
            })
        }
    }
}
