import { and, asc, count, eq, inArray, isNull, ne, sql } from 'drizzle-orm'
import { Context, Effect } from 'effect'

import type {
    ProjectPlatformInventoryCountsOutput,
    ProjectServiceLabelsInput,
    ProjectServiceLabelsOutput,
    ProjectStatusPageView,
} from '@deployer/project-contracts/modules/service/internal'
import {
    projects,
    services,
} from '@deployer/schema/global/project/deployment'
import {
    groupSettings,
    groups,
} from '@deployer/schema/global/project/group'
import type { DatabasePort } from '@deployer/shared/core/modules/database/storage'

import type { AttemptFailure } from '@/modules/project/project-effects'

import { projectStorage } from '@project/core/database/project-db'

const STATUS_PAGE_KEYS = [
    'statusPage.enabled',
    'statusPage.slug',
    'statusPage.title',
    'statusPage.message',
] as const

type GroupRow = {
    readonly id: string
    readonly parentId: string | null
    readonly reserved: boolean
}

type PublishedRootRow = {
    readonly id: string
    readonly organizationId: string
    readonly name: string
    readonly updatedAt: Date
}

/** Every group at or below `roots`, including the roots themselves. */
function subtree(
    rows: readonly GroupRow[],
    roots: readonly string[]
): Set<string> {
    const children = new Map<string, string[]>()
    for (const row of rows) {
        if (row.parentId === null) continue
        const siblings = children.get(row.parentId)
        if (siblings === undefined) children.set(row.parentId, [row.id])
        else siblings.push(row.id)
    }
    const found = new Set(roots)
    const queue = [...roots]
    while (queue.length > 0) {
        const id = queue.pop()
        if (id === undefined) break
        for (const child of children.get(id) ?? []) {
            if (found.has(child)) continue
            found.add(child)
            queue.push(child)
        }
    }
    return found
}

function textSetting(
    settings: ReadonlyMap<string, unknown>,
    key: string
): string {
    const value = settings.get(key)
    return typeof value === 'string' ? value.trim() : ''
}

/** The newest timestamp among the root row and its published settings. */
function settingsUpdatedAtOf(
    root: PublishedRootRow,
    settings: readonly { readonly updatedAt: Date }[]
): Date {
    let newest = root.updatedAt
    for (const setting of settings) {
        if (setting.updatedAt > newest) newest = setting.updatedAt
    }
    return newest
}

export type PlatformReadsRepositoryShape = {
    readonly inventoryCounts: () => Effect.Effect<
        ProjectPlatformInventoryCountsOutput,
        AttemptFailure,
        DatabasePort
    >
    readonly serviceLabels: (
        input: ProjectServiceLabelsInput
    ) => Effect.Effect<
        ProjectServiceLabelsOutput,
        AttemptFailure,
        DatabasePort
    >
    readonly readStatusPage: (
        slug: string
    ) => Effect.Effect<
        ProjectStatusPageView | null,
        AttemptFailure,
        DatabasePort
    >
    readonly slugTaken: (
        slug: string,
        excludeRootId: string | null
    ) => Effect.Effect<boolean, AttemptFailure, DatabasePort>
}

export class PlatformReadsRepository extends Context.Service<
    PlatformReadsRepository,
    PlatformReadsRepositoryShape
>()('project/PlatformReadsRepository') {
    static readonly live = class PlatformReadsRepositoryImpl implements PlatformReadsRepositoryShape {
        inventoryCounts(): ReturnType<
            PlatformReadsRepositoryShape['inventoryCounts']
        > {
            return projectStorage((db) =>
                Effect.gen(function* () {
                    const serviceRow = yield* db
                        .select({ value: count() })
                        .from(services)
                    const projectRow = yield* db
                        .select({ value: count() })
                        .from(projects)
                    const groupRow = yield* db
                        .select({ value: count() })
                        .from(groups)
                    return {
                        services: serviceRow[0]?.value ?? 0,
                        projects: projectRow[0]?.value ?? 0,
                        groups: groupRow[0]?.value ?? 0,
                    }
                })
            )
        }

        serviceLabels(
            input: ProjectServiceLabelsInput
        ): ReturnType<PlatformReadsRepositoryShape['serviceLabels']> {
            return projectStorage((db) =>
                Effect.gen(function* () {
                    const select = db
                        .select({ id: services.id, name: services.name })
                        .from(services)
                    if (input.ids !== undefined) {
                        if (input.ids.length === 0) return { services: [] }
                        const rows = yield* select
                            .where(inArray(services.id, [...input.ids]))
                            .orderBy(asc(services.name))
                        return { services: rows }
                    }
                    const rows = yield* select
                        .orderBy(asc(services.name))
                        .limit(input.limit ?? 500)
                    return { services: rows }
                })
            )
        }

        readStatusPage(
            slug: string
        ): ReturnType<PlatformReadsRepositoryShape['readStatusPage']> {
            return projectStorage((db) =>
                Effect.gen(function* () {
                    const requested = slug.trim()
                    if (requested === '') return null

                    const candidates = yield* db
                        .select({
                            id: groups.id,
                            organizationId: groups.organizationId,
                            name: groups.name,
                            updatedAt: groups.updatedAt,
                        })
                        .from(groups)
                        .innerJoin(
                            groupSettings,
                            and(
                                eq(groupSettings.groupId, groups.id),
                                eq(groupSettings.key, 'statusPage.slug')
                            )
                        )
                        .where(
                            and(
                                isNull(groups.parentId),
                                isNull(groupSettings.envKind),
                                sql`jsonb_typeof(${groupSettings.value}) = 'string'`,
                                sql`btrim(${groupSettings.value} #>> '{}') = ${requested}`
                            )
                        )
                    if (candidates.length === 0) return null

                    const settingsRows = yield* db
                        .select({
                            groupId: groupSettings.groupId,
                            key: groupSettings.key,
                            value: groupSettings.value,
                            updatedAt: groupSettings.updatedAt,
                        })
                        .from(groupSettings)
                        .where(
                            and(
                                inArray(
                                    groupSettings.groupId,
                                    candidates.map((candidate) => candidate.id)
                                ),
                                inArray(groupSettings.key, [...STATUS_PAGE_KEYS]),
                                isNull(groupSettings.envKind)
                            )
                        )

                    const byGroup = new Map<string, Map<string, unknown>>()
                    const settingsByGroup = new Map<
                        string,
                        { updatedAt: Date; key: string; value: unknown }[]
                    >()
                    for (const row of settingsRows) {
                        const own =
                            byGroup.get(row.groupId) ??
                            new Map<string, unknown>()
                        own.set(row.key, row.value)
                        byGroup.set(row.groupId, own)
                        const rows = settingsByGroup.get(row.groupId) ?? []
                        rows.push(row)
                        settingsByGroup.set(row.groupId, rows)
                    }

                    const publishedRoots = candidates.filter((candidate) => {
                        const own = byGroup.get(candidate.id)
                        if (own === undefined) return false
                        return own.get('statusPage.enabled') === true
                    })
                    if (publishedRoots.length !== 1) return null
                    const published = publishedRoots[0]
                    if (published === undefined) return null

                    const ownerGroups = yield* db
                        .select({
                            id: groups.id,
                            parentId: groups.parentId,
                            reserved: groups.reserved,
                        })
                        .from(groups)
                        .where(
                            eq(groups.organizationId, published.organizationId)
                        )
                    const excluded = subtree(
                        ownerGroups,
                        ownerGroups
                            .filter((group) => group.reserved)
                            .map((group) => group.id)
                    )
                    const rootSubtree = subtree(ownerGroups, [published.id])

                    const serviceRows = yield* db
                        .select({
                            id: services.id,
                            groupId: services.groupId,
                            name: services.name,
                            isActive: services.isActive,
                        })
                        .from(services)
                        .where(inArray(services.groupId, [...rootSubtree]))

                    const settings = byGroup.get(published.id) ?? new Map()
                    return {
                        rootGroupId: published.id,
                        settings: {
                            slug: requested,
                            title:
                                textSetting(settings, 'statusPage.title') ||
                                published.name ||
                                'Status',
                            message: textSetting(
                                settings,
                                'statusPage.message'
                            ),
                        },
                        settingsUpdatedAt: settingsUpdatedAtOf(
                            published,
                            settingsByGroup.get(published.id) ?? []
                        ),
                        services: serviceRows
                            .filter(
                                (service) =>
                                    service.groupId !== null &&
                                    !excluded.has(service.groupId)
                            )
                            .map((service) => ({
                                id: service.id,
                                name: service.name,
                                active: service.isActive,
                            }))
                            .sort((a, b) => a.name.localeCompare(b.name)),
                    }
                })
            )
        }

        slugTaken(
            slug: string,
            excludeRootId: string | null
        ): ReturnType<PlatformReadsRepositoryShape['slugTaken']> {
            return projectStorage((db) =>
                Effect.gen(function* () {
                    const requested = slug.trim()
                    if (requested === '') return false

                    const claimants = yield* db
                        .select({ id: groups.id })
                        .from(groups)
                        .innerJoin(
                            groupSettings,
                            and(
                                eq(groupSettings.groupId, groups.id),
                                eq(groupSettings.key, 'statusPage.slug')
                            )
                        )
                        .where(
                            and(
                                isNull(groups.parentId),
                                ...(excludeRootId === null
                                    ? []
                                    : [ne(groups.id, excludeRootId)]),
                                isNull(groupSettings.envKind),
                                sql`jsonb_typeof(${groupSettings.value}) = 'string'`,
                                sql`btrim(${groupSettings.value} #>> '{}') = ${requested}`
                            )
                        )
                        .limit(16)
                    if (claimants.length === 0) return false

                    const published = yield* db
                        .select({ groupId: groupSettings.groupId })
                        .from(groupSettings)
                        .where(
                            and(
                                inArray(
                                    groupSettings.groupId,
                                    claimants.map((claimant) => claimant.id)
                                ),
                                eq(groupSettings.key, 'statusPage.enabled'),
                                isNull(groupSettings.envKind),
                                sql`${groupSettings.value} = 'true'::jsonb`
                            )
                        )
                        .limit(1)
                    return published.length > 0
                })
            )
        }
    }
}
