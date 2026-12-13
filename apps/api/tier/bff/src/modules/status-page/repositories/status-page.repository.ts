import { and, eq, inArray, isNull, ne, sql } from 'drizzle-orm'
import { Effect } from 'effect'

import { services } from '@deployer/schema/global/project/deployment'
import { groupSettings, groups } from '@deployer/schema/global/project/group'
import {
    DatabasePort,
    storage,
} from '@deployer/shared/core/modules/database/storage'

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
    readonly reserved: boolean
}

type PublishedRootRow = {
    readonly id: string
    readonly ownerId: string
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

/**
 * The published tree, read from the project rows the root settings live on.
 *
 * ── WHY THE READ IS BOUNDED ────────────────────────────────────────────────
 * This is the anonymous page's only path into project tables, so it must not scan
 * every group and every service for each visitor. It first selects only root groups
 * whose `statusPage.slug` equals the requested address, then reads the four
 * `statusPage.*` settings of those candidates, and finally narrows to the published
 * organization's groups and services. The tenant boundary is `organization_id`, not
 * the legacy `owner_id`: a page published in one organization must never list a
 * service, incident or group of another. A disabled page, a missing slug and two roots
 * claiming one slug all answer `null`, which the caller turns into a 404.
 *
 * ── WHY EVERY QUERY IS `storage(...)` ──────────────────────────────────────
 * A Drizzle rejection is a typed `StorageFailure`, not a defect: the anonymous
 * controller can then classify "the store is unavailable" instead of an unhandled 500.
 * The BFF still does not read project tables anywhere else; this is a deliberately
 * narrow read-only port because `group.tree` requires a session.
 */
class StatusPageProjectRepositoryImpl implements StatusPageProjectReads {
    read(slug: string): ReturnType<StatusPageProjectReads['read']> {
        return Effect.gen(function* () {
            const database = yield* DatabasePort
            const requested = slug.trim()
            if (requested === '') return null

            // Only root groups are candidates; the slug comparison stays in the
            // database rather than loading every owner's settings.
            const candidates = yield* storage(database, (db) =>
                db
                    .select({
                        id: groups.id,
                        ownerId: groups.ownerId,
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
                            // The stored value is a JSON string; compare its text after
                            // trimming, the same normalization `textSetting` applied when
                            // the tree was read in memory. A non-string cannot be a slug.
                            sql`jsonb_typeof(${groupSettings.value}) = 'string'`,
                            sql`btrim(${groupSettings.value} #>> '{}') = ${requested}`
                        )
                    )
            )
            if (candidates.length === 0) return null

            const settingsRows = yield* storage(database, (db) =>
                db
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
            )

            const byGroup = new Map<string, Map<string, unknown>>()
            const settingsByGroup = new Map<
                string,
                { updatedAt: Date; key: string; value: unknown }[]
            >()
            for (const row of settingsRows) {
                const own =
                    byGroup.get(row.groupId) ?? new Map<string, unknown>()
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
            // One address, one page. Two roots claiming the same slug is a configuration
            // mistake, not a reason to pick one owner's services at random.
            if (publishedRoots.length !== 1) return null
            const published = publishedRoots[0]
            if (published === undefined) return null

            const ownerGroups = yield* storage(database, (db) =>
                db
                    .select({
                        id: groups.id,
                        parentId: groups.parentId,
                        reserved: groups.reserved,
                    })
                    .from(groups)
                    .where(eq(groups.organizationId, published.organizationId))
            )
            const excluded = subtree(
                ownerGroups,
                ownerGroups
                    .filter((group) => group.reserved)
                    .map((group) => group.id)
            )
            // C09 fix: components are the published root's OWN subtree, never the
            // whole organization. A sibling root's services must not appear on
            // this page (the curated `status_page_components` rows, when present,
            // narrow this further in the canonical path).
            const rootSubtree = subtree(ownerGroups, [published.id])

            const serviceRows = yield* storage(database, (db) =>
                db
                    .select({
                        id: services.id,
                        groupId: services.groupId,
                        name: services.name,
                        isActive: services.isActive,
                    })
                    .from(services)
                    .where(inArray(services.groupId, [...rootSubtree]))
            )

            const settings = byGroup.get(published.id) ?? new Map()
            const view: StatusPageProjectView = {
                rootGroupId: published.id,
                settings: {
                    slug: requested,
                    title:
                        textSetting(settings, 'statusPage.title') ||
                        published.name ||
                        'Status',
                    message: textSetting(settings, 'statusPage.message'),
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
            return view
        })
    }

    slugTaken(
        slug: string,
        excludeRootId: string
    ): ReturnType<StatusPageProjectReads['slugTaken']> {
        return Effect.gen(function* () {
            const database = yield* DatabasePort
            const requested = slug.trim()
            if (requested === '') return false

            const claimants = yield* storage(database, (db) =>
                db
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
                            ne(groups.id, excludeRootId),
                            isNull(groupSettings.envKind),
                            sql`jsonb_typeof(${groupSettings.value}) = 'string'`,
                            sql`btrim(${groupSettings.value} #>> '{}') = ${requested}`
                        )
                    )
                    .limit(16)
            )
            if (claimants.length === 0) return false

            // A slug only reserves the address while it is published. Reading the
            // enabled flag separately keeps the claim query from depending on a
            // second join alias for the same settings table.
            const published = yield* storage(database, (db) =>
                db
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
            )
            return published.length > 0
        })
    }
}

export class StatusPageProjectRepository {
    static readonly live = StatusPageProjectRepositoryImpl
}
