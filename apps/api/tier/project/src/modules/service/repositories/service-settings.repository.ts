import { and, eq, inArray, isNull, or } from 'drizzle-orm'
import { Context, Effect } from 'effect'

import {
    projectCollaborators,
    projects,
    services,
} from '@deployer/nest-schema/global/project/deployment'
import {
    groupBlueprints,
    groupSettingAllows,
    groupSettings,
    groups,
} from '@deployer/nest-schema/global/project/group'
import { serviceSettings } from '@deployer/nest-schema/global/project/service-settings'

import { attempt } from '@/modules/project/project-effects'

import { DatabasePort } from '@project/core/database/database.port'

/** One stored service value, as the resolver needs it. */
export type ServiceSettingValueRow = {
    readonly key: string
    readonly envKind: string | null
    readonly value: unknown
    readonly version: number
}

export type GroupSettingValueRow = {
    readonly key: string
    readonly value: unknown
    readonly enforced: boolean
    readonly envKind: string | null
    readonly groupId: string
    readonly groupName: string
    /** 0 is the root group (the project), higher is closer to the service. */
    readonly depth: number
}

export type GroupSettingAllowRow = {
    readonly key: string
    readonly allow: unknown
    readonly envKind: string | null
    readonly depth: number
}

export type ServiceSettingsContext = {
    readonly service: {
        readonly id: string
        readonly builderId: string
        readonly providerId: string
        readonly type: string
        readonly groupId: string | null
        readonly projectId: string
    } | null
    readonly blueprint: {
        readonly stack: string | null
        readonly primitive: string | null
        readonly runnerKind: string | null
    } | null
    readonly groupSettings: readonly GroupSettingValueRow[]
    readonly allows: readonly GroupSettingAllowRow[]
    readonly values: readonly ServiceSettingValueRow[]
    /** The highest row version; the read model's etag includes it and the row count. */
    readonly maxVersion: number
}

export type ServiceSettingsPatch = {
    readonly set: Readonly<Record<string, unknown>>
    readonly unset: readonly string[]
}

export type ServiceSettingsRepositoryShape = {
    readonly read: (
        serviceId: string,
        envKind: string | null
    ) => Effect.Effect<ServiceSettingsContext, unknown, DatabasePort>
    /**
     * The caller's project role: the owner column wins, a collaborator row answers next,
     * and no membership is `null` (not a guess and not a platform role).
     */
    readonly roleOf: (
        projectId: string,
        userId: string
    ) => Effect.Effect<string | null, unknown, DatabasePort>
    readonly apply: (
        serviceId: string,
        envKind: string | null,
        patch: ServiceSettingsPatch
    ) => Effect.Effect<void, unknown, DatabasePort>
}

const byEnv =
    <T extends { envKind: string | null }>(envKind: string | null) =>
    (row: T): boolean =>
        row.envKind === null || row.envKind === envKind

export class ServiceSettingsRepository extends Context.Service<
    ServiceSettingsRepository,
    ServiceSettingsRepositoryShape
>()('project/ServiceSettingsRepository') {
    static readonly live = class ServiceSettingsRepositoryImpl implements ServiceSettingsRepositoryShape {
        read(
            serviceId: string,
            envKind: string | null
        ): ReturnType<ServiceSettingsRepositoryShape['read']> {
            return Effect.gen(function* () {
                const { db } = yield* DatabasePort
                return yield* attempt(async () => {
                    const [service] = await db
                        .select({
                            id: services.id,
                            builderId: services.builderId,
                            providerId: services.providerId,
                            type: services.type,
                            groupId: services.groupId,
                            projectId: services.projectId,
                        })
                        .from(services)
                        .where(eq(services.id, serviceId))
                        .limit(1)
                    if (service === undefined) {
                        return {
                            service: null,
                            blueprint: null,
                            groupSettings: [],
                            allows: [],
                            values: [],
                            maxVersion: 0,
                        } satisfies ServiceSettingsContext
                    }

                    // Walk up the tree level by level: depth 0 is the project/root group.
                    const lineage: { id: string; name: string }[] = []
                    let current = service.groupId
                    const seen = new Set<string>()
                    while (
                        current !== null &&
                        !seen.has(current) &&
                        lineage.length < 32
                    ) {
                        seen.add(current)
                        const [row] = await db
                            .select({
                                id: groups.id,
                                name: groups.name,
                                parentId: groups.parentId,
                            })
                            .from(groups)
                            .where(eq(groups.id, current))
                            .limit(1)
                        if (row === undefined) break
                        lineage.unshift({ id: row.id, name: row.name })
                        current = row.parentId
                    }
                    // `unshift` leaves the root first: depth 0 is the project, higher is closer.
                    const path = lineage.map((entry, depth) => ({
                        id: entry.id,
                        name: entry.name,
                        depth,
                    }))
                    const groupIds = path.map((entry) => entry.id)
                    const byGroupId = new Map(
                        path.map((entry) => [entry.id, entry])
                    )

                    const settingsRows =
                        groupIds.length === 0
                            ? []
                            : await db
                                  .select({
                                      key: groupSettings.key,
                                      value: groupSettings.value,
                                      enforced: groupSettings.enforced,
                                      envKind: groupSettings.envKind,
                                      groupId: groupSettings.groupId,
                                  })
                                  .from(groupSettings)
                                  .where(
                                      inArray(groupSettings.groupId, groupIds)
                                  )

                    const allowRows =
                        groupIds.length === 0
                            ? []
                            : await db
                                  .select({
                                      key: groupSettingAllows.key,
                                      allow: groupSettingAllows.allow,
                                      envKind: groupSettingAllows.envKind,
                                      groupId: groupSettingAllows.groupId,
                                  })
                                  .from(groupSettingAllows)
                                  .where(
                                      inArray(
                                          groupSettingAllows.groupId,
                                          groupIds
                                      )
                                  )

                    const [blueprint] =
                        service.groupId === null
                            ? []
                            : await db
                                  .select({
                                      stack: groupBlueprints.stack,
                                      primitive: groupBlueprints.primitive,
                                      runnerKind: groupBlueprints.runnerKind,
                                  })
                                  .from(groupBlueprints)
                                  .where(
                                      eq(
                                          groupBlueprints.groupId,
                                          service.groupId
                                      )
                                  )
                                  .limit(1)

                    const valueRows = await db
                        .select({
                            key: serviceSettings.key,
                            envKind: serviceSettings.envKind,
                            value: serviceSettings.value,
                            version: serviceSettings.version,
                        })
                        .from(serviceSettings)
                        .where(
                            and(
                                eq(serviceSettings.serviceId, serviceId),
                                envKind === null
                                    ? isNull(serviceSettings.envKind)
                                    : or(
                                          isNull(serviceSettings.envKind),
                                          eq(serviceSettings.envKind, envKind)
                                      )
                            )
                        )

                    return {
                        service,
                        blueprint: blueprint ?? null,
                        groupSettings: settingsRows
                            .filter(byEnv(envKind))
                            .map((row) => {
                                const group = byGroupId.get(row.groupId)
                                return {
                                    key: row.key,
                                    value: row.value,
                                    enforced: row.enforced,
                                    envKind: row.envKind,
                                    groupId: row.groupId,
                                    groupName: group?.name ?? '',
                                    depth: group?.depth ?? 0,
                                }
                            }),
                        allows: allowRows.filter(byEnv(envKind)).map((row) => ({
                            key: row.key,
                            allow: row.allow,
                            envKind: row.envKind,
                            depth: byGroupId.get(row.groupId)?.depth ?? 0,
                        })),
                        values: valueRows,
                        maxVersion: valueRows.reduce(
                            (highest, row) => Math.max(highest, row.version),
                            0
                        ),
                    } satisfies ServiceSettingsContext
                })
            })
        }

        roleOf(
            projectId: string,
            userId: string
        ): ReturnType<ServiceSettingsRepositoryShape['roleOf']> {
            return Effect.gen(function* () {
                const { db } = yield* DatabasePort
                return yield* attempt(async () => {
                    const [project] = await db
                        .select({ ownerId: projects.ownerId })
                        .from(projects)
                        .where(eq(projects.id, projectId))
                        .limit(1)
                    if (project?.ownerId === userId) {
                        return 'owner'
                    }
                    const [collaborator] = await db
                        .select({ role: projectCollaborators.role })
                        .from(projectCollaborators)
                        .where(
                            and(
                                eq(projectCollaborators.projectId, projectId),
                                eq(projectCollaborators.userId, userId)
                            )
                        )
                        .limit(1)
                    return collaborator === undefined ? null : collaborator.role
                })
            })
        }

        apply(
            serviceId: string,
            envKind: string | null,
            patch: ServiceSettingsPatch
        ): ReturnType<ServiceSettingsRepositoryShape['apply']> {
            return Effect.gen(function* () {
                const { db } = yield* DatabasePort
                yield* attempt(async () => {
                    await db.transaction(async (tx) => {
                        for (const [key, value] of Object.entries(patch.set)) {
                            const [existing] = await tx
                                .select({
                                    id: serviceSettings.id,
                                    version: serviceSettings.version,
                                })
                                .from(serviceSettings)
                                .where(
                                    and(
                                        eq(
                                            serviceSettings.serviceId,
                                            serviceId
                                        ),
                                        eq(serviceSettings.key, key),
                                        envKind === null
                                            ? isNull(serviceSettings.envKind)
                                            : eq(
                                                  serviceSettings.envKind,
                                                  envKind
                                              )
                                    )
                                )
                                .limit(1)
                            if (existing === undefined) {
                                await tx.insert(serviceSettings).values({
                                    serviceId,
                                    key,
                                    envKind,
                                    value,
                                    version: 1,
                                })
                                continue
                            }
                            await tx
                                .update(serviceSettings)
                                .set({
                                    value,
                                    version: existing.version + 1,
                                    updatedAt: new Date(),
                                })
                                .where(eq(serviceSettings.id, existing.id))
                        }
                        for (const key of patch.unset) {
                            await tx
                                .delete(serviceSettings)
                                .where(
                                    and(
                                        eq(
                                            serviceSettings.serviceId,
                                            serviceId
                                        ),
                                        eq(serviceSettings.key, key),
                                        envKind === null
                                            ? isNull(serviceSettings.envKind)
                                            : eq(
                                                  serviceSettings.envKind,
                                                  envKind
                                              )
                                    )
                                )
                        }
                    })
                })
            })
        }
    }
}
