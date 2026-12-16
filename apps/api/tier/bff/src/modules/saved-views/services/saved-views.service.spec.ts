import { Effect } from 'effect'
import { describe, expect, it } from 'vitest'

import { DatabasePort } from '@deployer/shared/core/modules/database/storage'
import { runWithTenant } from '@deployer/shared/core/modules/tenant/tenant-context'

import {
    ResourceShortcutsRepository,
    type ResourceShortcutsRepositoryShape,
} from '../repositories/resource-shortcuts.repository'
import {
    SavedViewsRepository,
    type SavedViewUpsertInput,
    type SavedViewsRepositoryShape,
} from '../repositories/saved-views.repository'
import {
    recentIdsBeyondKeep,
    savedViewUpsertKey,
    type FavouriteResourceRecord,
    type RecentResourceRecord,
    type ResourceShortcutInput,
    type SavedViewRecord,
} from '../saved-views.model'

import {
    SavedViewsService,
    type SavedViewsServiceReads,
} from './saved-views.service'

/**
 * In-memory stand-ins with the same keying as the SQL: the view upsert keys
 * on (scope owner, screen, name) via the model's own `savedViewUpsertKey`,
 * the recent prune keeps the newest 50 via `recentIdsBeyondKeep`, and the
 * favourite toggle is insert-or-delete. That makes "idempotent per name" and
 * "pruned to 50" real properties of the service calls, not assumptions
 * about the fake. No database is involved (the harness needs Docker).
 */

let sequence = 0
const nextId = (): string => {
    sequence += 1
    return `00000000-0000-4000-8000-${String(sequence).padStart(12, '0')}`
}

const stamp = (tick: number): string =>
    new Date(Date.UTC(2026, 11, 13, 0, 0, tick)).toISOString()

const DEFAULT_ORG = '00000000-0000-0000-0000-000000000001'

function makeViewsRepository(
    readable: ReadonlySet<string>,
    options: {
        readonly memberships?: ReadonlySet<string>
        readonly projectOrganizations?: ReadonlyMap<string, string>
    } = {}
) {
    const rows: SavedViewRecord[] = []
    let clock = 0
    const memberships = options.memberships ?? new Set<string>()
    const projectOrganizations =
        options.projectOrganizations ?? new Map<string, string>()
    const projectOrg = (projectId: string): string =>
        projectOrganizations.get(projectId) ?? DEFAULT_ORG
    const canRead = (
        projectId: string,
        userId: string,
        organizationId: string
    ): boolean =>
        readable.has(`${userId}:${projectId}`) &&
        projectOrg(projectId) === organizationId

    const repository: SavedViewsRepositoryShape = {
        listVisible: (input) =>
            Effect.succeed(
                rows.filter(
                    (row) =>
                        (row.scope === 'user'
                            ? row.ownerId === input.ownerId
                            : row.scope === 'project'
                              ? row.projectId !== null &&
                                input.projectIds.includes(row.projectId)
                              : row.organizationId !== null &&
                                input.organizationId !== null &&
                                row.organizationId === input.organizationId) &&
                        (input.screen === undefined ||
                            row.screen === input.screen)
                )
            ),
        findById: (id) =>
            Effect.succeed(rows.find((row) => row.id === id) ?? null),
        listScopeRows: (input) =>
            Effect.succeed(
                rows.filter(
                    (row) =>
                        row.scope === input.scope &&
                        row.screen === input.screen &&
                        (input.scope === 'project'
                            ? row.projectId === input.projectId
                            : input.scope === 'organization'
                              ? row.organizationId === input.organizationId
                              : row.ownerId === input.ownerId)
                )
            ),
        upsertView: (input: SavedViewUpsertInput) => {
            clock += 1
            const key = savedViewUpsertKey(input)
            const existing = rows.find((row) => savedViewUpsertKey(row) === key)
            if (existing !== undefined) {
                const updated: SavedViewRecord = {
                    ...existing,
                    filters: input.filters,
                    updatedAt: stamp(clock),
                }
                rows[rows.indexOf(existing)] = updated
                return Effect.succeed(updated)
            }
            const record: SavedViewRecord = {
                id: nextId(),
                ownerId: input.ownerId,
                projectId: input.projectId,
                organizationId: input.organizationId,
                scope: input.scope,
                screen: input.screen,
                name: input.name,
                filters: input.filters,
                createdAt: stamp(clock),
                updatedAt: stamp(clock),
            }
            rows.push(record)
            return Effect.succeed(record)
        },
        updateView: (id, patch) => {
            const index = rows.findIndex((row) => row.id === id)
            const current = rows[index]
            if (current === undefined) return Effect.succeed(null)
            clock += 1
            const updated: SavedViewRecord = {
                ...current,
                ...(patch.name === undefined ? {} : { name: patch.name }),
                ...(patch.filters === undefined
                    ? {}
                    : { filters: patch.filters }),
                updatedAt: stamp(clock),
            }
            rows[index] = updated
            return Effect.succeed(updated)
        },
        deleteById: (id) => {
            const index = rows.findIndex((row) => row.id === id)
            if (index < 0) return Effect.succeed(false)
            rows.splice(index, 1)
            return Effect.succeed(true)
        },
        canReadProject: (projectId, userId, organizationId) =>
            Effect.succeed(canRead(projectId, userId, organizationId)),
        readableProjectIds: (userId, organizationId) =>
            Effect.succeed(
                [...readable]
                    .filter((entry) => entry.startsWith(`${userId}:`))
                    .map((entry) => entry.slice(userId.length + 1))
                    .filter(
                        (projectId) => projectOrg(projectId) === organizationId
                    )
            ),
        isOrganizationMember: (organizationId, userId) =>
            Effect.succeed(memberships.has(`${organizationId}:${userId}`)),
    }
    return { repository, rows }
}

function makeShortcutsRepository() {
    const recents: RecentResourceRecord[] = []
    const favourites: FavouriteResourceRecord[] = []
    let clock = 0
    const keyOf = (userId: string, input: ResourceShortcutInput): string =>
        `${userId}|${input.kind}|${input.resourceId}`

    const newestFirst = (userId: string): RecentResourceRecord[] =>
        recents
            .filter((row) => row.userId === userId)
            .sort((a, b) =>
                a.lastOpenedAt === b.lastOpenedAt
                    ? b.id.localeCompare(a.id)
                    : b.lastOpenedAt.localeCompare(a.lastOpenedAt)
            )

    const repository: ResourceShortcutsRepositoryShape = {
        listRecents: (userId, limit) =>
            Effect.succeed(newestFirst(userId).slice(0, limit)),
        upsertRecent: (userId, input, keep = 50) => {
            clock += 1
            const key = keyOf(userId, input)
            const existing = recents.find(
                (row) => keyOf(row.userId, row) === key
            )
            let record: RecentResourceRecord
            if (existing !== undefined) {
                record = {
                    ...existing,
                    name: input.name,
                    path: input.path,
                    lastOpenedAt: stamp(clock),
                    openCount: existing.openCount + 1,
                }
                recents[recents.indexOf(existing)] = record
            } else {
                record = {
                    id: nextId(),
                    userId,
                    kind: input.kind,
                    resourceId: input.resourceId,
                    name: input.name,
                    path: input.path,
                    lastOpenedAt: stamp(clock),
                    openCount: 1,
                }
                recents.push(record)
            }
            const beyond = new Set(
                recentIdsBeyondKeep(newestFirst(userId), keep)
            )
            for (let i = recents.length - 1; i >= 0; i -= 1) {
                const row = recents[i]
                if (row === undefined) continue
                if (row.userId === userId && beyond.has(row.id)) {
                    recents.splice(i, 1)
                }
            }
            return Effect.succeed(record)
        },
        deleteOwnRecent: (userId, id) => {
            const index = recents.findIndex(
                (row) => row.id === id && row.userId === userId
            )
            if (index < 0) return Effect.succeed(false)
            recents.splice(index, 1)
            return Effect.succeed(true)
        },
        listFavourites: (userId) =>
            Effect.succeed(
                favourites
                    .filter((row) => row.userId === userId)
                    .sort((a, b) => b.createdAt.localeCompare(a.createdAt))
            ),
        upsertFavourite: (userId, input) => {
            clock += 1
            const key = keyOf(userId, input)
            const existing = favourites.find(
                (row) => keyOf(row.userId, row) === key
            )
            if (existing !== undefined) {
                const updated: FavouriteResourceRecord = {
                    ...existing,
                    name: input.name,
                    path: input.path,
                }
                favourites[favourites.indexOf(existing)] = updated
                return Effect.succeed(updated)
            }
            const record: FavouriteResourceRecord = {
                id: nextId(),
                userId,
                kind: input.kind,
                resourceId: input.resourceId,
                name: input.name,
                path: input.path,
                createdAt: stamp(clock),
            }
            favourites.push(record)
            return Effect.succeed(record)
        },
        deleteOwnFavourite: (userId, id) => {
            const index = favourites.findIndex(
                (row) => row.id === id && row.userId === userId
            )
            if (index < 0) return Effect.succeed(false)
            favourites.splice(index, 1)
            return Effect.succeed(true)
        },
        toggleFavourite: (userId, input) => {
            clock += 1
            const key = keyOf(userId, input)
            const index = favourites.findIndex(
                (row) => keyOf(row.userId, row) === key
            )
            if (index >= 0) {
                favourites.splice(index, 1)
                return Effect.succeed({ favourited: false, favourite: null })
            }
            const record: FavouriteResourceRecord = {
                id: nextId(),
                userId,
                kind: input.kind,
                resourceId: input.resourceId,
                name: input.name,
                path: input.path,
                createdAt: stamp(clock),
            }
            favourites.push(record)
            return Effect.succeed({ favourited: true, favourite: record })
        },
    }
    return { repository, recents, favourites }
}

function makeService(
    readable: ReadonlySet<string> = new Set(),
    options: {
        readonly memberships?: ReadonlySet<string>
        readonly projectOrganizations?: ReadonlyMap<string, string>
    } = {}
) {
    const views = makeViewsRepository(readable, options)
    const shortcuts = makeShortcutsRepository()
    const service = new SavedViewsService.live()
    const run = <A, E>(
        effect: Effect.Effect<A, E, SavedViewsServiceReads>
    ): Promise<A> =>
        Effect.runPromise(
            effect.pipe(
                Effect.provideService(
                    SavedViewsRepository,
                    views.repository as never
                ),
                Effect.provideService(
                    ResourceShortcutsRepository,
                    shortcuts.repository as never
                ),
                Effect.provideService(DatabasePort, { db: {} } as never)
            )
        )
    const runIn = <A, E>(
        organizationId: string,
        effect: Effect.Effect<A, E, SavedViewsServiceReads>
    ): Promise<A> => runWithTenant(organizationId, () => run(effect))
    return { service, run, runIn, views, shortcuts }
}

const serviceEffect = <A, E>(
    effect: Effect.Effect<A, E, SavedViewsServiceReads>
): Effect.Effect<A, E, SavedViewsServiceReads> => effect

describe('SavedViewsService.createView', () => {
    it('is idempotent per name: a second POST updates the same row', async () => {
        const { service, run, views } = makeService()

        const first = await run(
            serviceEffect(
                service.createView('user-1', {
                    name: 'Mine',
                    scope: 'user',
                    screen: 'services',
                    filters: { q: 'api' },
                })
            )
        )
        const second = await run(
            serviceEffect(
                service.createView('user-1', {
                    name: '  Mine  ',
                    scope: 'user',
                    screen: 'services',
                    filters: { q: 'web', status: 'active' },
                })
            )
        )

        expect(second.id).toBe(first.id)
        expect(second.name).toBe('Mine')
        expect(second.filters).toEqual({ q: 'web', status: 'active' })
        expect(views.rows).toHaveLength(1)
    })

    it('reports stale keys instead of dropping them', async () => {
        const { service, run } = makeService()

        const view = await run(
            serviceEffect(
                service.createView('user-1', {
                    name: 'Legacy',
                    scope: 'user',
                    screen: 'services',
                    filters: { q: 'api', bogus: 'x' },
                })
            )
        )

        expect(view.stale).toBe(true)
        expect(view.staleKeys).toEqual(['bogus'])
        expect(view.filters).toEqual({ q: 'api', bogus: 'x' })
    })

    it('stores logs and audit views with their own URL filter keys', async () => {
        const { service, run } = makeService()

        const logs = await run(
            serviceEffect(
                service.createView('user-1', {
                    name: 'Production errors',
                    scope: 'user',
                    screen: 'logs',
                    filters: {
                        project: 'proj-1',
                        service: 'svc-1',
                        environment: 'production',
                        deployment: 'dep-1',
                        level: 'error',
                        stream: 'stderr',
                        q: 'level:error -timeout',
                        range: '1h',
                    },
                })
            )
        )
        expect(logs.stale).toBe(false)
        expect(logs.staleKeys).toEqual([])

        const audit = await run(
            serviceEffect(
                service.createView('user-1', {
                    name: 'Deploys this week',
                    scope: 'user',
                    screen: 'audit',
                    filters: {
                        q: 'deploy',
                        action: 'service.create',
                        actor: 'user-1',
                        resource: 'service',
                        project: 'proj-1',
                        service: 'svc-1',
                        from: '2026-12-01',
                        to: '2026-12-09',
                    },
                })
            )
        )
        expect(audit.stale).toBe(false)
        expect(audit.staleKeys).toEqual([])

        const logsWithAuditKey = await run(
            serviceEffect(
                service.createView('user-1', {
                    name: 'Logs with a stale key',
                    scope: 'user',
                    screen: 'logs',
                    filters: { q: 'boom', range: '24h', from: '2026-12-01' },
                })
            )
        )
        expect(logsWithAuditKey.stale).toBe(true)
        expect(logsWithAuditKey.staleKeys).toEqual(['from'])

        const listed = await run(
            serviceEffect(service.listViews('user-1', { screen: 'logs' }))
        )
        expect(listed.items.map((view) => view.name).sort()).toEqual([
            'Logs with a stale key',
            'Production errors',
        ])
    })

    it('refuses a project view for a project the caller cannot read', async () => {
        const { service, run, views } = makeService(new Set())

        await expect(
            run(
                serviceEffect(
                    service.createView('user-1', {
                        name: 'Team',
                        scope: 'project',
                        projectId: '11111111-1111-4111-8111-111111111111',
                        screen: 'releases',
                        filters: {},
                    })
                )
            )
        ).rejects.toMatchObject({ _tag: 'SavedViewProjectNotFoundError' })
        expect(views.rows).toHaveLength(0)
    })

    it('shares a project view with every reader of the project', async () => {
        const projectId = '11111111-1111-4111-8111-111111111111'
        const { service, run } = makeService(
            new Set([`user-1:${projectId}`, `user-2:${projectId}`])
        )

        await run(
            serviceEffect(
                service.createView('user-1', {
                    name: 'Team',
                    scope: 'project',
                    projectId,
                    screen: 'releases',
                    filters: { status: 'failed' },
                })
            )
        )
        const mine = await run(serviceEffect(service.listViews('user-2', {})))
        const stranger = await run(
            serviceEffect(service.listViews('user-3', {}))
        )

        expect(mine.items.map((view) => view.name)).toEqual(['Team'])
        expect(stranger.items).toEqual([])
    })
})

describe('SavedViewsService organization scope', () => {
    const ORG_A = 'org-a'
    const ORG_B = 'org-b'

    it('creates an organization view for a member and derives the tenant from the active organization', async () => {
        const { service, runIn, views } = makeService(new Set(), {
            memberships: new Set([`${ORG_A}:user-1`]),
        })

        const created = await runIn(
            ORG_A,
            serviceEffect(
                service.createView('user-1', {
                    name: 'Org databases',
                    scope: 'organization',
                    // A spoofed body tenant must be ignored; the active tenant wins.
                    organizationId: ORG_B,
                    screen: 'databases',
                    filters: { engine: 'postgres' },
                })
            )
        )
        expect(created).toMatchObject({
            scope: 'organization',
            organizationId: ORG_A,
            projectId: null,
            screen: 'databases',
        })
        expect(created.stale).toBe(false)
        expect(views.rows).toHaveLength(1)
    })

    it('refuses an organization view to a non-member with a typed forbidden error', async () => {
        const { service, runIn, views } = makeService(new Set(), {
            memberships: new Set([`${ORG_A}:user-1`]),
        })

        await expect(
            runIn(
                ORG_A,
                serviceEffect(
                    service.createView('user-2', {
                        name: 'Org databases',
                        scope: 'organization',
                        screen: 'databases',
                        filters: {},
                    })
                )
            )
        ).rejects.toMatchObject({ _tag: 'SavedViewOrganizationForbiddenError' })
        expect(views.rows).toHaveLength(0)
    })

    it('upserts per organization + screen + name and keeps another organization separate', async () => {
        const { service, runIn, views } = makeService(new Set(), {
            memberships: new Set([`${ORG_A}:user-1`, `${ORG_B}:user-1`]),
        })

        const first = await runIn(
            ORG_A,
            serviceEffect(
                service.createView('user-1', {
                    name: 'Org view',
                    scope: 'organization',
                    screen: 'requests',
                    filters: { range: '15m' },
                })
            )
        )
        const second = await runIn(
            ORG_A,
            serviceEffect(
                service.createView('user-1', {
                    name: ' Org view ',
                    scope: 'organization',
                    screen: 'requests',
                    filters: { range: '24h' },
                })
            )
        )
        const otherOrg = await runIn(
            ORG_B,
            serviceEffect(
                service.createView('user-1', {
                    name: 'Org view',
                    scope: 'organization',
                    screen: 'requests',
                    filters: { range: '1h' },
                })
            )
        )
        expect(second.id).toBe(first.id)
        expect(second.filters).toEqual({ range: '24h' })
        expect(otherOrg.id).not.toBe(first.id)
        expect(otherOrg.organizationId).toBe(ORG_B)
        expect(views.rows).toHaveLength(2)

        await runIn(
            ORG_A,
            serviceEffect(
                service.createView('user-1', {
                    name: 'Sibling',
                    scope: 'organization',
                    screen: 'requests',
                    filters: {},
                })
            )
        )
        await expect(
            runIn(
                ORG_A,
                serviceEffect(
                    service.updateView('user-1', first.id, { name: 'Sibling' })
                )
            )
        ).rejects.toMatchObject({ _tag: 'SavedViewNameTakenError' })
    })

    it('isolates organization views across tenants and requires membership to list, patch or delete', async () => {
        const { service, runIn } = makeService(new Set(), {
            memberships: new Set([
                `${ORG_A}:user-1`,
                `${ORG_A}:user-3`,
                `${ORG_B}:user-1`,
            ]),
        })

        const view = await runIn(
            ORG_A,
            serviceEffect(
                service.createView('user-1', {
                    name: 'Shared org view',
                    scope: 'organization',
                    screen: 'inbox',
                    filters: { state: 'open' },
                })
            )
        )

        const memberA = await runIn(
            ORG_A,
            serviceEffect(service.listViews('user-3', {}))
        )
        expect(memberA.items.map((item) => item.id)).toEqual([view.id])

        const nonMemberA = await runIn(
            ORG_A,
            serviceEffect(service.listViews('user-2', {}))
        )
        expect(nonMemberA.items).toEqual([])

        const sameUserOtherTenant = await runIn(
            ORG_B,
            serviceEffect(service.listViews('user-1', {}))
        )
        expect(sameUserOtherTenant.items).toEqual([])

        // Cross-tenant and non-member patch/delete answer the missing-id not-found.
        await expect(
            runIn(
                ORG_B,
                serviceEffect(
                    service.updateView('user-1', view.id, { name: 'Hijack' })
                )
            )
        ).rejects.toMatchObject({ _tag: 'SavedViewNotFoundError' })
        await expect(
            runIn(ORG_B, serviceEffect(service.removeView('user-1', view.id)))
        ).rejects.toMatchObject({ _tag: 'SavedViewNotFoundError' })
        await expect(
            runIn(
                ORG_A,
                serviceEffect(service.updateView('user-2', view.id, {}))
            )
        ).rejects.toMatchObject({ _tag: 'SavedViewNotFoundError' })

        const renamed = await runIn(
            ORG_A,
            serviceEffect(
                service.updateView('user-3', view.id, { name: 'Renamed' })
            )
        )
        expect(renamed.name).toBe('Renamed')
    })

    it('tenant-filters project reads and writes to the active organization', async () => {
        const projectId = '22222222-2222-4222-8222-222222222222'
        const projectOrganizations = new Map([[projectId, ORG_A]])
        const { service, runIn } = makeService(
            new Set([`user-1:${projectId}`]),
            {
                memberships: new Set([`${ORG_A}:user-1`, `${ORG_B}:user-1`]),
                projectOrganizations,
            }
        )

        const view = await runIn(
            ORG_A,
            serviceEffect(
                service.createView('user-1', {
                    name: 'Project team',
                    scope: 'project',
                    projectId,
                    screen: 'previews',
                    filters: { status: 'ready' },
                })
            )
        )
        expect(view.projectId).toBe(projectId)

        const filteredOut = await runIn(
            ORG_B,
            serviceEffect(service.listViews('user-1', {}))
        )
        expect(filteredOut.items).toEqual([])
        await expect(
            runIn(
                ORG_B,
                serviceEffect(
                    service.createView('user-1', {
                        name: 'Wrong tenant',
                        scope: 'project',
                        projectId,
                        screen: 'previews',
                        filters: {},
                    })
                )
            )
        ).rejects.toMatchObject({ _tag: 'SavedViewProjectNotFoundError' })
    })
})

describe('SavedViewsService.updateView / removeView', () => {
    it('refuses a rename onto a sibling name with a conflict', async () => {
        const { service, run } = makeService()
        const alpha = await run(
            serviceEffect(
                service.createView('user-1', {
                    name: 'Alpha',
                    scope: 'user',
                    screen: 'services',
                    filters: {},
                })
            )
        )
        await run(
            serviceEffect(
                service.createView('user-1', {
                    name: 'Beta',
                    scope: 'user',
                    screen: 'services',
                    filters: {},
                })
            )
        )

        await expect(
            run(
                serviceEffect(
                    service.updateView('user-1', alpha.id, { name: 'Beta' })
                )
            )
        ).rejects.toMatchObject({ _tag: 'SavedViewNameTakenError' })

        const renamed = await run(
            serviceEffect(
                service.updateView('user-1', alpha.id, {
                    name: 'Gamma',
                    filters: { kind: 'web' },
                })
            )
        )
        expect(renamed.name).toBe('Gamma')
        expect(renamed.filters).toEqual({ kind: 'web' })
    })

    it('answers another person’s view with the same not-found as a missing id', async () => {
        const { service, run } = makeService()
        const view = await run(
            serviceEffect(
                service.createView('user-1', {
                    name: 'Mine',
                    scope: 'user',
                    screen: 'incidents',
                    filters: {},
                })
            )
        )

        await expect(
            run(serviceEffect(service.updateView('user-2', view.id, {})))
        ).rejects.toMatchObject({ _tag: 'SavedViewNotFoundError' })
        await expect(
            run(serviceEffect(service.removeView('user-2', view.id)))
        ).rejects.toMatchObject({ _tag: 'SavedViewNotFoundError' })
        await expect(
            run(
                serviceEffect(
                    service.removeView(
                        'user-1',
                        '99999999-9999-4999-8999-999999999999'
                    )
                )
            )
        ).rejects.toMatchObject({ _tag: 'SavedViewNotFoundError' })

        const removed = await run(
            serviceEffect(service.removeView('user-1', view.id))
        )
        expect(removed).toEqual({ deleted: true })
    })
})

describe('SavedViewsService recents', () => {
    it('bumps the count and refreshes the snapshot on a re-open', async () => {
        const { service, run } = makeService()
        const shortcut = {
            kind: 'service',
            resourceId: 'svc-1',
            name: 'API',
            path: '/services/svc-1',
        }

        const first = await run(
            serviceEffect(service.recordRecent('user-1', shortcut))
        )
        const second = await run(
            serviceEffect(
                service.recordRecent('user-1', {
                    ...shortcut,
                    name: 'API renamed',
                })
            )
        )

        expect(second.id).toBe(first.id)
        expect(second.openCount).toBe(2)
        expect(second.name).toBe('API renamed')
    })

    it('prunes to the newest 50 per user in the same write', async () => {
        const { service, run, shortcuts } = makeService()
        for (let index = 0; index < 55; index += 1) {
            await run(
                serviceEffect(
                    service.recordRecent('user-1', {
                        kind: 'service',
                        resourceId: `svc-${String(index)}`,
                        name: `Service ${String(index)}`,
                        path: `/services/svc-${String(index)}`,
                    })
                )
            )
        }

        const mine = shortcuts.recents.filter((row) => row.userId === 'user-1')
        expect(mine).toHaveLength(50)
        expect(mine.some((row) => row.resourceId === 'svc-0')).toBe(false)
        expect(mine.some((row) => row.resourceId === 'svc-54')).toBe(true)

        const listed = await run(
            serviceEffect(service.listRecents('user-1', undefined))
        )
        expect(listed.items).toHaveLength(10)
        expect(listed.items[0]?.resourceId).toBe('svc-54')
    })

    it('refuses an out-of-bounds shortcut write', async () => {
        const { service, run } = makeService()
        await expect(
            run(
                serviceEffect(
                    service.recordRecent('user-1', {
                        kind: 'service',
                        resourceId: 'svc-1',
                        name: 'API',
                        path: 'x'.repeat(501),
                    })
                )
            )
        ).rejects.toMatchObject({ _tag: 'ResourceShortcutInvalidError' })
    })
})

describe('SavedViewsService favourites', () => {
    it('is idempotent on (user, kind, resourceId) and keeps the rename-safe id', async () => {
        const { service, run } = makeService()
        const shortcut = {
            kind: 'service',
            resourceId: 'svc-1',
            name: 'API',
            path: '/services/svc-1',
        }

        const first = await run(
            serviceEffect(service.createFavourite('user-1', shortcut))
        )
        const second = await run(
            serviceEffect(
                service.createFavourite('user-1', {
                    ...shortcut,
                    name: 'API renamed',
                })
            )
        )

        expect(second.id).toBe(first.id)
        expect(second.createdAt).toBe(first.createdAt)
        expect(second.name).toBe('API renamed')
    })

    it('toggles pin on and off', async () => {
        const { service, run } = makeService()
        const shortcut = {
            kind: 'release',
            resourceId: 'run-1',
            name: 'Run 1',
            path: '/releases/run-1',
        }

        const on = await run(
            serviceEffect(service.toggleFavourite('user-1', shortcut))
        )
        expect(on.favourited).toBe(true)
        expect(on.favourite?.resourceId).toBe('run-1')

        const off = await run(
            serviceEffect(service.toggleFavourite('user-1', shortcut))
        )
        expect(off).toEqual({ favourited: false, favourite: null })

        const listed = await run(
            serviceEffect(service.listFavourites('user-1'))
        )
        expect(listed.items).toEqual([])
    })

    it('refuses to remove another person’s favourite', async () => {
        const { service, run } = makeService()
        const favourite = await run(
            serviceEffect(
                service.createFavourite('user-1', {
                    kind: 'service',
                    resourceId: 'svc-1',
                    name: 'API',
                    path: '/services/svc-1',
                })
            )
        )

        await expect(
            run(serviceEffect(service.removeFavourite('user-2', favourite.id)))
        ).rejects.toMatchObject({
            _tag: 'FavouriteResourceNotFoundError',
        })
    })
})
