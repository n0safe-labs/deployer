import { Context, Effect } from 'effect'

import type {
    AccessApiKeys,
    AccessAuditPage,
    AccessInvitations,
    AccessOverview,
    AccessRoles,
    AccessUserDetail,
    AccessUsers,
} from '@deployer/bff-contracts'

import { BffClient } from '../../../client/bff-client'

import type { CredentialStore } from '../../../client/credential-store'
import type { CommandResult } from '../../../runtime/output-errors/cli-output'
import type { CommandError } from '../../../runtime/command/effect-command'

export type AccessUsersOptions = {
    readonly search?: string
    readonly limit: number
    readonly offset: number
}

export type AccessAuditOptions = {
    readonly action?: string
    readonly limit: number
    readonly beforeId?: number
}

export type AccessCommandServiceShape = {
    readonly overview: () => Effect.Effect<
        CommandResult<AccessOverview>,
        CommandError,
        BffClient | CredentialStore
    >
    readonly users: (
        options: AccessUsersOptions
    ) => Effect.Effect<
        CommandResult<AccessUsers>,
        CommandError,
        BffClient | CredentialStore
    >
    readonly user: (
        userId: string
    ) => Effect.Effect<
        CommandResult<AccessUserDetail>,
        CommandError,
        BffClient | CredentialStore
    >
    readonly roles: () => Effect.Effect<
        CommandResult<AccessRoles>,
        CommandError,
        BffClient | CredentialStore
    >
    readonly keys: () => Effect.Effect<
        CommandResult<AccessApiKeys>,
        CommandError,
        BffClient | CredentialStore
    >
    readonly invitations: () => Effect.Effect<
        CommandResult<AccessInvitations>,
        CommandError,
        BffClient | CredentialStore
    >
    readonly audit: (
        options: AccessAuditOptions
    ) => Effect.Effect<
        CommandResult<AccessAuditPage>,
        CommandError,
        BffClient | CredentialStore
    >
}

class AccessCommandServiceImpl implements AccessCommandServiceShape {
    overview(): ReturnType<AccessCommandServiceShape['overview']> {
        return Effect.gen(function* () {
            const bff = yield* BffClient
            const { client } = yield* bff.connect()
            const overview = yield* client.access.overview({})
            return {
                data: overview,
                human: renderOverview(overview),
            }
        }).pipe(Effect.withSpan('cli.access.overview'))
    }

    users(
        options: AccessUsersOptions
    ): ReturnType<AccessCommandServiceShape['users']> {
        return Effect.gen(function* () {
            const bff = yield* BffClient
            const { client } = yield* bff.connect()
            const users = yield* client.access.users.list({
                query: {
                    limit: options.limit,
                    offset: options.offset,
                    ...(options.search === undefined
                        ? {}
                        : { q: options.search }),
                },
            })
            return {
                data: users,
                human: renderUsers(users),
            }
        }).pipe(Effect.withSpan('cli.access.users'))
    }

    user(userId: string): ReturnType<AccessCommandServiceShape['user']> {
        return Effect.gen(function* () {
            const bff = yield* BffClient
            const { client } = yield* bff.connect()
            const user = yield* client.access.users.get({
                params: { id: userId },
            })
            return {
                data: user,
                human: renderUser(user),
            }
        }).pipe(Effect.withSpan('cli.access.user'))
    }

    roles(): ReturnType<AccessCommandServiceShape['roles']> {
        return Effect.gen(function* () {
            const bff = yield* BffClient
            const { client } = yield* bff.connect()
            const roles = yield* client.access.roles.list({})
            return {
                data: roles,
                human: renderRoles(roles),
            }
        }).pipe(Effect.withSpan('cli.access.roles'))
    }

    keys(): ReturnType<AccessCommandServiceShape['keys']> {
        return Effect.gen(function* () {
            const bff = yield* BffClient
            const { client } = yield* bff.connect()
            const keys = yield* client.access.keys.list({})
            return {
                data: keys,
                human: renderKeys(keys),
            }
        }).pipe(Effect.withSpan('cli.access.keys'))
    }

    invitations(): ReturnType<AccessCommandServiceShape['invitations']> {
        return Effect.gen(function* () {
            const bff = yield* BffClient
            const { client } = yield* bff.connect()
            const invitations = yield* client.access.invitations.list({})
            return {
                data: invitations,
                human: renderInvitations(invitations),
            }
        }).pipe(Effect.withSpan('cli.access.invitations'))
    }

    audit(
        options: AccessAuditOptions
    ): ReturnType<AccessCommandServiceShape['audit']> {
        return Effect.gen(function* () {
            const bff = yield* BffClient
            const { client } = yield* bff.connect()
            const page = yield* client.access.audit.list({
                query: {
                    limit: options.limit,
                    ...(options.action === undefined
                        ? {}
                        : { action: options.action }),
                    ...(options.beforeId === undefined
                        ? {}
                        : { beforeId: options.beforeId }),
                },
            })
            return {
                data: page,
                human: renderAudit(page),
            }
        }).pipe(Effect.withSpan('cli.access.audit'))
    }
}

function renderOverview(overview: AccessOverview): string {
    const lines = [
        `Signed in as ${overview.viewer.userId} (${overview.viewer.role ?? 'no role'})`,
        `Accounts: ${String(overview.counts.accounts ?? 'not counted')}  suspended: ${String(overview.counts.suspended ?? 'not counted')}  admins: ${String(overview.counts.admins ?? 'not counted')}`,
        `Pending invitations: ${String(overview.counts.pendingInvitations ?? 'not counted')}`,
    ]
    if (overview.stepUp !== null) {
        lines.push(
            `Step-up: ${overview.stepUp.steppedUp ? 'active' : 'not active'}${overview.stepUp.critical ? ' (critical)' : ''}`
        )
    }
    if (overview.notChecked.length > 0) {
        lines.push(`Not checked: ${overview.notChecked.join(', ')}`)
    }
    return lines.join('\n')
}

function renderUsers(page: AccessUsers): string {
    if (page.items.length === 0) return 'No accounts.'
    const lines = page.items.map(
        (user) =>
            `${user.id}  ${user.name}  ${user.email}  ${user.role ?? 'no role'}${user.suspended ? '  suspended' : ''}`
    )
    lines.push(`Total: ${String(page.total)}`)
    return lines.join('\n')
}

function renderUser(detail: AccessUserDetail): string {
    if (detail.user === null) return 'No such account.'
    const user = detail.user
    return [
        `${user.name}  ${user.email}  ${user.id}`,
        `Role: ${user.role ?? 'none'} (${user.roleLabel ?? 'unknown label'})`,
        `Two-factor: ${user.twoFactorEnabled === null ? 'not checked' : user.twoFactorEnabled ? 'enabled' : 'disabled'}  suspended: ${user.suspended ? 'yes' : 'no'}`,
        `Sessions: ${String(detail.sessions.length)}  history: ${String(detail.history.length)}`,
    ].join('\n')
}

function renderRoles(page: AccessRoles): string {
    if (page.roles.length === 0) return 'No roles.'
    const lines = page.roles.map(
        (role) =>
            `${role.name}  rank ${String(role.rank)}  ${role.scope}  ${String(role.permissions.length)} permission(s)  ${role.isSystem ? 'system' : 'custom'}`
    )
    if (page.assignments.length > 0) {
        lines.push(`Assignments: ${String(page.assignments.length)}`)
    }
    return lines.join('\n')
}

function renderKeys(page: AccessApiKeys): string {
    if (page.items.length === 0) return 'No API keys.'
    return page.items
        .map(
            (key) =>
                `${key.id}  ${key.name}  ${key.prefix ?? '(no prefix)'}  ${key.state}  ${key.role}  last used ${key.lastUsedAt ?? 'never'}`
        )
        .join('\n')
}

function renderInvitations(page: AccessInvitations): string {
    if (page.items.length === 0) return 'No invitations.'
    return page.items
        .map(
            (invitation) =>
                `${invitation.id}  ${invitation.email}  ${invitation.role}  ${invitation.status}  expires ${invitation.expiresAt}`
        )
        .join('\n')
}

function renderAudit(page: AccessAuditPage): string {
    if (page.items.length === 0) return 'No audit entries.'
    const lines = page.items.map(
        (entry) => `${entry.createdAt}  ${entry.result}  ${entry.sentence}`
    )
    if (page.nextBeforeId !== null) {
        lines.push(`More: --before-id ${String(page.nextBeforeId)}`)
    }
    return lines.join('\n')
}

export class AccessCommandService extends Context.Service<
    AccessCommandService,
    AccessCommandServiceShape
>()('cli/commands/AccessCommandService') {
    static readonly live = AccessCommandServiceImpl
}
