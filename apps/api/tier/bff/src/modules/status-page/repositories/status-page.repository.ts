import { and, inArray, isNull } from 'drizzle-orm'
import { Effect } from 'effect'

import { services } from '@deployer/nest-schema/global/project/deployment'
import {
    groupSettings,
    groups,
} from '@deployer/nest-schema/global/project/group'
import { DatabasePort } from '@deployer/shared/core/modules/database/storage'

import {
    type StatusPageProjectReads,
    type StatusPageProjectView,
} from '../status-page.port'

const STATUS_PAGE_KEYS = [
    'statusPage.enabled',
    'statusPage.slug',
    'statusPage.title',
    'statusPage.message',
] as const

type GroupRow = {
    readonly id: string
    readonly parentId: string | null
    readonly ownerId: string
    readonly name: string
    readonly reserved: boolean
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

/**
 * The published tree, read from the project rows the root settings live on.
 *
 * One query for groups, one for the four `statusPage.*` settings, one for the stored
 * services of the matched owner. The port's shape is the whole public projection: a
 * disabled page or a slug that matches nothing answers `null`, and the caller turns that
 * into a 404.
 */
class StatusPageProjectRepositoryImpl implements StatusPageProjectReads {
    read(slug: string): ReturnType<StatusPageProjectReads['read']> {
        return Effect.gen(function* () {
            const { db } = yield* DatabasePort
            const requested = slug.trim()
            if (requested === '') return null

            const groupRows = yield* Effect.promise(() =>
                db
                    .select({
                        id: groups.id,
                        parentId: groups.parentId,
                        ownerId: groups.ownerId,
                        name: groups.name,
                        reserved: groups.reserved,
                    })
                    .from(groups)
            )

            if (groupRows.length === 0) return null

            const rootIds = groupRows
                .filter((group) => group.parentId === null)
                .map((group) => group.id)
            if (rootIds.length === 0) return null

            const settingsRows = yield* Effect.promise(() =>
                db
                    .select({
                        groupId: groupSettings.groupId,
                        key: groupSettings.key,
                        value: groupSettings.value,
                    })
                    .from(groupSettings)
                    .where(
                        and(
                            inArray(groupSettings.groupId, rootIds),
                            inArray(groupSettings.key, [...STATUS_PAGE_KEYS]),
                            isNull(groupSettings.envKind)
                        )
                    )
            )

            const byGroup = new Map<string, Map<string, unknown>>()
            for (const row of settingsRows) {
                const own =
                    byGroup.get(row.groupId) ?? new Map<string, unknown>()
                own.set(row.key, row.value)
                byGroup.set(row.groupId, own)
            }

            const publishedRoots = groupRows.filter((group) => {
                if (group.parentId !== null) return false
                const own = byGroup.get(group.id)
                if (own === undefined) return false
                if (own.get('statusPage.enabled') !== true) return false
                return textSetting(own, 'statusPage.slug') === requested
            })
            // One address, one page. Two roots claiming the same slug is a configuration
            // mistake, not a reason to pick one owner's services at random.
            if (publishedRoots.length !== 1) return null
            const published = publishedRoots[0]
            if (published === undefined) return null

            const settings = byGroup.get(published.id) ?? new Map()
            const ownerGroups = groupRows.filter(
                (group) => group.ownerId === published.ownerId
            )
            const excluded = subtree(
                ownerGroups,
                ownerGroups
                    .filter((group) => group.reserved)
                    .map((group) => group.id)
            )

            const serviceRows = yield* Effect.promise(() =>
                db
                    .select({
                        id: services.id,
                        groupId: services.groupId,
                        name: services.name,
                        isActive: services.isActive,
                    })
                    .from(services)
                    .where(
                        inArray(
                            services.groupId,
                            ownerGroups.map((group) => group.id)
                        )
                    )
            )

            const view: StatusPageProjectView = {
                settings: {
                    slug: requested,
                    title:
                        textSetting(settings, 'statusPage.title') ||
                        published.name ||
                        'Status',
                    message: textSetting(settings, 'statusPage.message'),
                },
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
            return view
        })
    }
}

export class StatusPageProjectRepository {
    static readonly live = StatusPageProjectRepositoryImpl
}
