import { Context, Effect } from 'effect'

import type {
    AccessOverview,
    AccessUserDetail,
    AccessUsers,
} from '@deployer/bff-contracts'

import { IdentityReadsPort } from '@/clients/service-clients.clients.port'

import {
    optional,
    type Section,
} from '../../../shared/screen-read/services/screen-read.service'
import {
    platformRoles,
    roleLabelOf,
    toIso,
    toIsoOrNull,
    toRoleOption,
    toSessionRow,
    toUserRow,
    userFilter,
    viewerOf,
} from '../access.mapper'
import { readRoleCatalogue, unreadSources } from '../access.reads'

/** The people list as the screen asks for it (the URL's state). */
export interface PeopleQuery {
    q?: string | undefined
    role?: string | undefined
    status: 'all' | 'suspended'
    sort: 'name' | 'email' | 'createdAt'
    direction: 'asc' | 'desc'
    limit: number
    offset: number
}

/** How many recorded changes name a person on their page; the audit log has the rest. */
const HISTORY_LIMIT = 10

/**
 * People and the Access overview.
 *
 * ── WHY THE PEOPLE LIST FAILS WHOLE ─────────────────────────────────────────
 * The accounts ARE the list. If they cannot be read there is nothing honest to draw, so the
 * procedure fails and the screen shows a read error. The role labels beside them are a different
 * matter: a dead catalogue degrades to slugs and is named in `notChecked`.
 *
 * ── WHY EVERY COUNT IS ITS OWN `optional` ───────────────────────────────────
 * Counting suspended accounts needs `user:list`; counting invitations needs a different
 * capability. One refused count must not zero the others, and a count that was refused is `null`,
 * never `0`.
 *
 * ── WHY THE MUTATIONS ONLY FORWARD ──────────────────────────────────────────
 * The identity service owns the rank rules, the step-up requirement, the session revocation that
 * follows a role change and the last-admin guard. Re-implementing any of them here would put one
 * policy in two places. A refusal comes back as the service's own typed error.
 */
class AccessDirectoryServiceImpl {
    overview(viewerId: string, roleName: string | null) {
        return Effect.gen(function* () {
            const identity = yield* IdentityReadsPort
            const sections: Section[] = []

            const [
                roles,
                viewerEffective,
                accounts,
                suspended,
                superAdmins,
                admins,
                invitations,
                stepUp,
            ] = yield* Effect.all(
                [
                    optional(sections, 'roles', readRoleCatalogue()),
                    optional(
                        sections,
                        'roles',
                        identity.effect.role.effective({
                            query: { subjectId: viewerId, scope: 'global' },
                        })
                    ),
                    optional(
                        sections,
                        'accounts',
                        identity.effect.user.count({ query: {} })
                    ),
                    optional(
                        sections,
                        'accounts',
                        identity.effect.user.count({
                            query: {
                                filter: {
                                    banned: {
                                        operator: 'eq' as const,
                                        value: true,
                                    },
                                },
                            },
                        })
                    ),
                    optional(
                        sections,
                        'accounts',
                        identity.effect.user.count({
                            query: {
                                filter: {
                                    role: {
                                        operator: 'eq' as const,
                                        value: 'superAdmin',
                                    },
                                },
                            },
                        })
                    ),
                    optional(
                        sections,
                        'accounts',
                        identity.effect.user.count({
                            query: {
                                filter: {
                                    role: {
                                        operator: 'eq' as const,
                                        value: 'admin',
                                    },
                                },
                            },
                        })
                    ),
                    optional(
                        sections,
                        'invitations',
                        identity.effect.invitation.list({
                            query: { status: 'pending' as const },
                        })
                    ),
                    optional(
                        sections,
                        'stepUp',
                        identity.effect.stepUp.status({})
                    ),
                ] as const,
                { concurrency: 'unbounded' }
            )

            const viewer = viewerOf(viewerId, roleName, roles)
            const overview: AccessOverview = {
                viewer: {
                    ...viewer,
                    capabilities:
                        viewerEffective?.permissions ?? viewer.capabilities,
                },
                stepUp:
                    stepUp === null
                        ? null
                        : {
                              steppedUp: stepUp.steppedUp,
                              critical: stepUp.critical,
                              method: stepUp.method,
                              expiresAt: toIsoOrNull(stepUp.expiresAt),
                              windowSeconds: stepUp.windowSeconds,
                          },
                counts: {
                    accounts: accounts?.count ?? null,
                    suspended: suspended?.count ?? null,
                    superAdmins: superAdmins?.count ?? null,
                    admins: admins?.count ?? null,
                    pendingInvitations: invitations?.data.length ?? null,
                    platformRoles:
                        roles === null ? null : platformRoles(roles).length,
                },
                notChecked: unreadSources(sections),
                generatedAt: new Date().toISOString(),
            }
            return overview
        })
    }

    users(viewerId: string, query: PeopleQuery) {
        return Effect.gen(function* () {
            const identity = yield* IdentityReadsPort
            const sections: Section[] = []
            const filter = userFilter(query)

            const [page, roles] = yield* Effect.all(
                [
                    identity.effect.user.list({
                        query: {
                            limit: query.limit,
                            offset: query.offset,
                            sortBy: query.sort,
                            sortDirection: query.direction,
                            ...(filter === undefined ? {} : { filter }),
                        },
                    }),
                    optional(sections, 'roles', readRoleCatalogue()),
                ] as const,
                { concurrency: 'unbounded' }
            )

            // The security facts are per listed id, so this read depends on the page above. An
            // empty page has nothing to look up and reports no missing source.
            const security =
                page.data.length === 0
                    ? null
                    : yield* optional(
                          sections,
                          'security',
                          identity.effect.user.security({
                              userIds: page.data.map((entry) => entry.id),
                          })
                      )

            const catalogue = roles ?? []
            const securityById = new Map(
                (security?.data ?? []).map((entry) => [entry.userId, entry])
            )
            const users: AccessUsers = {
                items: page.data.map((user) =>
                    toUserRow(
                        user,
                        catalogue,
                        viewerId,
                        securityById.get(user.id) ?? null
                    )
                ),
                total: page.meta.total,
                limit: page.meta.limit,
                offset: page.meta.offset,
                roles: platformRoles(catalogue).map(toRoleOption),
                notChecked: unreadSources(sections),
            }
            return users
        })
    }

    user(viewerId: string, currentSessionId: string, id: string) {
        return Effect.gen(function* () {
            const identity = yield* IdentityReadsPort
            const sections: Section[] = []

            const person = yield* identity.effect.user.findById({
                params: { id },
            })
            if (person === null) {
                const missing: AccessUserDetail = {
                    user: null,
                    role: null,
                    sessions: [],
                    history: [],
                    notChecked: [],
                }
                return missing
            }

            const [roles, sessions, history] = yield* Effect.all(
                [
                    optional(sections, 'roles', readRoleCatalogue()),
                    optional(
                        sections,
                        'sessions',
                        identity.effect.user.listSessions({ params: { id } })
                    ),
                    optional(
                        sections,
                        'history',
                        identity.effect.audit.list({
                            query: { targetId: id, limit: HISTORY_LIMIT },
                        })
                    ),
                ] as const,
                { concurrency: 'unbounded' }
            )

            const catalogue = roles ?? []
            const row = catalogue.find((entry) => entry.name === person.role)
            const mine = id === viewerId ? currentSessionId : null

            const detail: AccessUserDetail = {
                user: toUserRow(person, catalogue, viewerId),
                role:
                    row === undefined
                        ? null
                        : {
                              name: row.name,
                              label:
                                  roleLabelOf(catalogue, row.name) ?? row.name,
                              description: row.description,
                              rank: row.rank,
                              permissions: [...row.permissions],
                          },
                sessions: (sessions?.data ?? []).map((session) =>
                    toSessionRow(session, mine)
                ),
                history: (history?.data ?? []).map((entry) => ({
                    id: entry.id,
                    action: entry.action,
                    createdAt: toIso(entry.createdAt),
                })),
                notChecked: unreadSources(sections),
            }
            return detail
        })
    }

    setRole(id: string, role: string) {
        return Effect.gen(function* () {
            const identity = yield* IdentityReadsPort
            const updated = yield* identity.effect.user.setRole({
                params: { id },
                body: { role },
            })
            return { id, role: updated.role ?? role }
        })
    }

    setSuspension(id: string, suspended: boolean) {
        return Effect.gen(function* () {
            const identity = yield* IdentityReadsPort
            yield* identity.effect.user.setBanned({
                params: { id },
                body: { banned: suspended },
            })
            return { id, suspended }
        })
    }

    setPassword(id: string, password: string) {
        return Effect.gen(function* () {
            const identity = yield* IdentityReadsPort
            yield* identity.effect.user.setPassword({
                params: { id },
                body: { password },
            })
            return { updated: true as const }
        })
    }

    revokeSession(id: string, sessionId: string) {
        return Effect.gen(function* () {
            const identity = yield* IdentityReadsPort
            yield* identity.effect.user.revokeSession({
                params: { id, sessionId },
            })
            return { revoked: true as const }
        })
    }

    revokeAllSessions(id: string) {
        return Effect.gen(function* () {
            const identity = yield* IdentityReadsPort
            yield* identity.effect.user.revokeSessions({
                params: { id },
            })
            return { revoked: true as const }
        })
    }

    remove(id: string) {
        return Effect.gen(function* () {
            const identity = yield* IdentityReadsPort
            yield* identity.effect.user.delete({ params: { id } })
            return { deleted: true as const }
        })
    }
}

export type AccessDirectoryServiceShape = AccessDirectoryServiceImpl

/** A `Context.Service`, so a procedure `yield*`s it instead of taking it in a constructor. */
export class AccessDirectoryService extends Context.Service<
    AccessDirectoryService,
    AccessDirectoryServiceShape
>()('bff/AccessDirectoryService') {
    static readonly live = AccessDirectoryServiceImpl
}
