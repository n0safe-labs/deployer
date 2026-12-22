import { Context, Effect } from 'effect'

import type {
    AccessApiKey,
    AccessApiKeys,
    AccessAuditPage,
    AccessEffectiveExplain,
    AccessInvitations,
    AccessOverview,
    AccessRoleViolation,
    AccessRoles,
    AccessUserDetail,
    AccessUsers,
} from '@deployer/bff-contracts'

import { BffClient } from '../../../client/bff-client'

import type { CredentialStore } from '../../../client/credential-store'
import type { CommandError } from '../../../runtime/command/effect-command'
import type { CommandResult } from '../../../runtime/output-errors/cli-output'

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

export type AccessKeyScope =
    | { readonly type: 'platform' }
    | { readonly type: 'project'; readonly projectId: string }
    | {
          readonly type: 'environment'
          readonly projectId: string
          readonly environmentId: string
      }

export type AccessKeyMinted = {
    readonly apiKey: AccessApiKey
    readonly key: string
}

export type AccessKeyCreateOptions = {
    readonly name: string
    readonly role: string
    readonly expiresInDays: number
    readonly scope: AccessKeyScope
    readonly ipAllowlist?: readonly string[]
}

export type AccessKeyRotateOptions = {
    readonly id: string
    readonly expiresInDays?: number
    readonly overlapHours?: number
    /** Absent keeps the old allowlist; `[]` clears it on the replacement. */
    readonly ipAllowlist?: readonly string[]
}

export type AccessKeyRevokeOptions = {
    readonly id: string
}

export type AccessExplainOptions = {
    readonly subjectId: string
    readonly scope: 'global' | 'project' | 'group' | 'environment' | 'node'
    readonly scopeId?: string
    readonly permission?: string
    readonly requestIp?: string
    readonly requestEnvironmentKind?: string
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
    readonly createKey: (
        options: AccessKeyCreateOptions
    ) => Effect.Effect<
        CommandResult<AccessKeyMinted>,
        CommandError,
        BffClient | CredentialStore
    >
    readonly rotateKey: (
        options: AccessKeyRotateOptions
    ) => Effect.Effect<
        CommandResult<AccessKeyMinted>,
        CommandError,
        BffClient | CredentialStore
    >
    readonly revokeKey: (
        options: AccessKeyRevokeOptions
    ) => Effect.Effect<
        CommandResult<{ readonly revoked: true }>,
        CommandError,
        BffClient | CredentialStore
    >
    readonly explain: (
        options: AccessExplainOptions
    ) => Effect.Effect<
        CommandResult<AccessEffectiveExplain>,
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

    createKey(
        options: AccessKeyCreateOptions
    ): ReturnType<AccessCommandServiceShape['createKey']> {
        return Effect.gen(function* () {
            const bff = yield* BffClient
            const { client } = yield* bff.connect()
            const minted = yield* client.access.keys.create({
                name: options.name,
                role: options.role,
                expiresInDays: options.expiresInDays,
                scope: options.scope,
                ...(options.ipAllowlist === undefined
                    ? {}
                    : { ipAllowlist: [...options.ipAllowlist] }),
            })
            return {
                data: minted,
                human: renderMintedKey(minted, 'Created'),
            }
        }).pipe(Effect.withSpan('cli.access.key-create'))
    }

    rotateKey(
        options: AccessKeyRotateOptions
    ): ReturnType<AccessCommandServiceShape['rotateKey']> {
        return Effect.gen(function* () {
            const bff = yield* BffClient
            const { client } = yield* bff.connect()
            const minted = yield* client.access.keys.rotate({
                params: { id: options.id },
                body: {
                    ...(options.expiresInDays === undefined
                        ? {}
                        : { expiresInDays: options.expiresInDays }),
                    ...(options.overlapHours === undefined
                        ? {}
                        : { overlapHours: options.overlapHours }),
                    ...(options.ipAllowlist === undefined
                        ? {}
                        : { ipAllowlist: [...options.ipAllowlist] }),
                },
            })
            return {
                data: minted,
                human: renderRotatedKey(minted),
            }
        }).pipe(Effect.withSpan('cli.access.key-rotate'))
    }

    revokeKey(
        options: AccessKeyRevokeOptions
    ): ReturnType<AccessCommandServiceShape['revokeKey']> {
        return Effect.gen(function* () {
            const bff = yield* BffClient
            const { client } = yield* bff.connect()
            const revoked = yield* client.access.keys.revoke({
                params: { id: options.id },
            })
            return {
                data: revoked,
                human: `Revoked API key ${options.id}.`,
            }
        }).pipe(Effect.withSpan('cli.access.key-revoke'))
    }

    explain(
        options: AccessExplainOptions
    ): ReturnType<AccessCommandServiceShape['explain']> {
        return Effect.gen(function* () {
            const bff = yield* BffClient
            const { client } = yield* bff.connect()
            const explain = yield* client.access.effective({
                query: {
                    subjectId: options.subjectId,
                    scope: options.scope,
                    ...(options.scopeId === undefined
                        ? {}
                        : { scopeId: options.scopeId }),
                    ...(options.permission === undefined
                        ? {}
                        : { permission: options.permission }),
                    ...(options.requestIp === undefined
                        ? {}
                        : { requestIp: options.requestIp }),
                    ...(options.requestEnvironmentKind === undefined
                        ? {}
                        : {
                              requestEnvironmentKind:
                                  options.requestEnvironmentKind,
                          }),
                },
            })
            return {
                data: explain,
                human: renderExplain(explain),
            }
        }).pipe(Effect.withSpan('cli.access.explain'))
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

function allowlistSummary(ipAllowlist: readonly string[]): string {
    return ipAllowlist.length > 0 ? ipAllowlist.join(', ') : 'any source'
}

function keyScopeSummary(scope: AccessApiKey['scope']): string {
    switch (scope.type) {
        case 'platform':
            return 'platform'
        case 'project':
            return `project ${scope.projectId ?? 'unknown'}${scope.projectName === null ? '' : ` (${scope.projectName})`}`
        case 'environment':
            return `environment ${scope.environmentId ?? 'unknown'} in project ${scope.projectId ?? 'unknown'}${scope.projectName === null ? '' : ` (${scope.projectName})`}`
    }
}

function renderKeys(page: AccessApiKeys): string {
    if (page.items.length === 0) return 'No API keys.'
    return page.items
        .map(
            (key) =>
                `${key.id}  ${key.name}  ${key.prefix ?? '(no prefix)'}  ${key.state}  ${key.role}  last used ${key.lastUsedAt ?? 'never'}  allowlist ${allowlistSummary(key.ipAllowlist)}`
        )
        .join('\n')
}

function renderMintedKey(minted: AccessKeyMinted, action: string): string {
    const key = minted.apiKey
    return [
        `${action} API key ${key.name} (${key.id})`,
        `Prefix: ${key.prefix ?? '(no prefix)'}  Role: ${key.role} (${key.roleLabel})  Scope: ${keyScopeSummary(key.scope)}`,
        `Allowlist: ${allowlistSummary(key.ipAllowlist)}`,
        `Expires: ${key.expiresAt ?? 'never'}`,
        `Key: ${minted.key}`,
        'Store this key now: it is shown once and cannot be read back.',
    ].join('\n')
}

function renderRotatedKey(minted: AccessKeyMinted): string {
    const key = minted.apiKey
    return [
        `Rotated API key ${key.name} (${key.id})`,
        `Previous: ${key.rotatedFromId ?? 'unknown'}  Old key valid until: ${key.rotationEndsAt ?? 'unknown'}`,
        `Prefix: ${key.prefix ?? '(no prefix)'}  Role: ${key.role} (${key.roleLabel})  Scope: ${keyScopeSummary(key.scope)}`,
        `Allowlist: ${allowlistSummary(key.ipAllowlist)}`,
        `Expires: ${key.expiresAt ?? 'never'}`,
        `New key: ${minted.key}`,
        'Store this new key now: it is shown once and cannot be read back.',
    ].join('\n')
}

function violationCodeLabel(code: AccessRoleViolation['code']): string {
    switch (code) {
        case 'client_ip_unavailable':
            return 'Client IP unavailable'
        case 'node_selector_unresolved':
            return 'Node selector unresolved'
        case 'condition_not_met':
            return 'Condition not met'
        case 'unknown_condition':
            return 'Unknown condition'
        case 'missing_request_fact':
            return 'Missing request fact'
    }
}

function conditionRefusalLabel(
    refusal: NonNullable<
        AccessEffectiveExplain['decisions'][number]['conditionRefusal']
    >
): string {
    switch (refusal) {
        case 'missing-request-fact':
            return 'Missing request fact'
        case 'client_ip_unavailable':
            return 'Client IP unavailable'
        case 'unknown-condition':
            return 'Unknown condition'
        case 'condition-not-met':
            return 'Condition not met'
    }
}

function renderViolation(violation: AccessRoleViolation): string {
    const parts = [
        `Violation ${violation.code} (${violationCodeLabel(violation.code)}): ${violation.detail}`,
    ]
    if (violation.permission !== null) {
        parts.push(`permission ${violation.permission}`)
    }
    if (violation.grantId !== null) {
        parts.push(`grant ${violation.grantId}`)
    }
    if (violation.dependency !== null) {
        parts.push(`dependency ${violation.dependency}`)
    }
    return parts.join('  ')
}

function renderExplain(explain: AccessEffectiveExplain): string {
    const scope =
        explain.scopeId === null
            ? explain.scope
            : `${explain.scope} ${explain.scopeId}`
    const lines = [
        `Subject: ${explain.subjectId}  Scope: ${scope}`,
        `Permissions: ${String(explain.permissions.length)}  Denied: ${String(explain.denied.length)}`,
    ]
    if (explain.permission !== null) {
        lines.push(
            `Permission ${explain.permission}: ${explain.allowed === true ? 'allowed' : 'denied'}`
        )
    }
    lines.push(
        `Allowed: ${explain.permissions.length === 0 ? 'none' : explain.permissions.join(', ')}`,
        `Denied permissions: ${explain.denied.length === 0 ? 'none' : explain.denied.join(', ')}`
    )
    if (explain.decisions.length === 0) {
        lines.push('Decisions: none')
    } else {
        lines.push('Decisions:')
        for (const decision of explain.decisions) {
            const parts = [
                `${decision.allowed ? 'Allowed' : 'Denied'}  ${decision.permission}  ${decision.reason}`,
            ]
            if (decision.grantId !== null) {
                parts.push(`grant ${decision.grantId}`)
            }
            if (decision.conditions.length > 0) {
                parts.push(`conditions ${decision.conditions.join('; ')}`)
            }
            if (decision.conditionRefusal !== null) {
                parts.push(
                    `condition refusal ${conditionRefusalLabel(decision.conditionRefusal)} (${decision.conditionRefusal})`
                )
            }
            lines.push(`  ${parts.join('  ')}`)
            for (const violation of decision.violations) {
                lines.push(`    ${renderViolation(violation)}`)
            }
        }
    }
    const violations = explain.violations
    if (violations.length === 0) {
        lines.push('Violations: none')
    } else {
        lines.push(`Violations: ${String(violations.length)}`)
        for (const violation of violations) {
            lines.push(`  ${renderViolation(violation)}`)
        }
    }
    if (explain.unattributed.length > 0) {
        lines.push('Unattributed:')
        for (const entry of explain.unattributed) {
            lines.push(
                `  ${entry.source}  ${entry.detail}  ${entry.permissions.join(', ')}`
            )
        }
    }
    return lines.join('\n')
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
