import { Context, Effect } from 'effect'

import type {
    OrganizationServiceAccount,
    OrganizationServiceAccountIssuedToken,
    OrganizationServiceAccountRotatedToken,
    OrganizationServiceAccounts,
} from '@deployer/bff-contracts'

import { BffClient } from '../../../client/bff-client'

import type { CredentialStore } from '../../../client/credential-store'
import type { CommandError } from '../../../runtime/command/effect-command'
import type { CommandResult } from '../../../runtime/output-errors/cli-output'

export type ServiceAccountsListOptions = {
    readonly organizationId: string
}

export type ServiceAccountsShowOptions = {
    readonly organizationId: string
    readonly accountId: string
}

export type ServiceAccountsCreateOptions = {
    readonly organizationId: string
    readonly name: string
    readonly role: string
    readonly description?: string
    readonly expiresInDays?: number
}

export type ServiceAccountsRevokeOptions = {
    readonly organizationId: string
    readonly accountId: string
}

export type ServiceAccountsMintTokenOptions = {
    readonly organizationId: string
    readonly accountId: string
    readonly name?: string
    readonly expiresInDays?: number
}

export type ServiceAccountsRotateTokenOptions = {
    readonly organizationId: string
    readonly accountId: string
    readonly tokenId: string
    readonly expiresInDays?: number
    readonly overlapHours?: number
}

export type ServiceAccountsRevokeTokenOptions = {
    readonly organizationId: string
    readonly accountId: string
    readonly tokenId: string
}

export type ServiceAccountsCommandServiceShape = {
    readonly list: (
        options: ServiceAccountsListOptions
    ) => Effect.Effect<
        CommandResult<OrganizationServiceAccounts>,
        CommandError,
        BffClient | CredentialStore
    >
    readonly show: (
        options: ServiceAccountsShowOptions
    ) => Effect.Effect<
        CommandResult<OrganizationServiceAccount>,
        CommandError,
        BffClient | CredentialStore
    >
    readonly create: (
        options: ServiceAccountsCreateOptions
    ) => Effect.Effect<
        CommandResult<OrganizationServiceAccount>,
        CommandError,
        BffClient | CredentialStore
    >
    readonly revoke: (
        options: ServiceAccountsRevokeOptions
    ) => Effect.Effect<
        CommandResult<{ readonly revoked: true }>,
        CommandError,
        BffClient | CredentialStore
    >
    readonly mintToken: (
        options: ServiceAccountsMintTokenOptions
    ) => Effect.Effect<
        CommandResult<OrganizationServiceAccountIssuedToken>,
        CommandError,
        BffClient | CredentialStore
    >
    readonly rotateToken: (
        options: ServiceAccountsRotateTokenOptions
    ) => Effect.Effect<
        CommandResult<OrganizationServiceAccountRotatedToken>,
        CommandError,
        BffClient | CredentialStore
    >
    readonly revokeToken: (
        options: ServiceAccountsRevokeTokenOptions
    ) => Effect.Effect<
        CommandResult<{ readonly revoked: true }>,
        CommandError,
        BffClient | CredentialStore
    >
}

class ServiceAccountsCommandServiceImpl implements ServiceAccountsCommandServiceShape {
    list(
        options: ServiceAccountsListOptions
    ): ReturnType<ServiceAccountsCommandServiceShape['list']> {
        return Effect.gen(function* () {
            const bff = yield* BffClient
            const { client } = yield* bff.connect()
            const page = yield* client.organizations.serviceAccounts.list({
                params: { organizationId: options.organizationId },
            })
            return {
                data: page,
                human: renderServiceAccounts(page),
            }
        }).pipe(Effect.withSpan('cli.service-accounts.list'))
    }

    show(
        options: ServiceAccountsShowOptions
    ): ReturnType<ServiceAccountsCommandServiceShape['show']> {
        return Effect.gen(function* () {
            const bff = yield* BffClient
            const { client } = yield* bff.connect()
            const account = yield* client.organizations.serviceAccounts.get({
                params: {
                    organizationId: options.organizationId,
                    accountId: options.accountId,
                },
            })
            return {
                data: account,
                human: renderServiceAccount(account),
            }
        }).pipe(Effect.withSpan('cli.service-accounts.show'))
    }

    create(
        options: ServiceAccountsCreateOptions
    ): ReturnType<ServiceAccountsCommandServiceShape['create']> {
        return Effect.gen(function* () {
            const bff = yield* BffClient
            const { client } = yield* bff.connect()
            const account = yield* client.organizations.serviceAccounts.create({
                params: { organizationId: options.organizationId },
                body: {
                    name: options.name,
                    role: options.role,
                    ...(options.description === undefined
                        ? {}
                        : { description: options.description }),
                    ...(options.expiresInDays === undefined
                        ? {}
                        : { expiresInDays: options.expiresInDays }),
                },
            })
            return {
                data: account,
                human: renderCreatedServiceAccount(account),
            }
        }).pipe(Effect.withSpan('cli.service-accounts.create'))
    }

    revoke(
        options: ServiceAccountsRevokeOptions
    ): ReturnType<ServiceAccountsCommandServiceShape['revoke']> {
        return Effect.gen(function* () {
            const bff = yield* BffClient
            const { client } = yield* bff.connect()
            const revoked = yield* client.organizations.serviceAccounts.revoke({
                params: {
                    organizationId: options.organizationId,
                    accountId: options.accountId,
                },
            })
            return {
                data: revoked,
                human: `Revoked service account ${options.accountId}.`,
            }
        }).pipe(Effect.withSpan('cli.service-accounts.revoke'))
    }

    mintToken(
        options: ServiceAccountsMintTokenOptions
    ): ReturnType<ServiceAccountsCommandServiceShape['mintToken']> {
        return Effect.gen(function* () {
            const bff = yield* BffClient
            const { client } = yield* bff.connect()
            const issued =
                yield* client.organizations.serviceAccounts.mintToken({
                    params: {
                        organizationId: options.organizationId,
                        accountId: options.accountId,
                    },
                    body: {
                        ...(options.name === undefined
                            ? {}
                            : { name: options.name }),
                        ...(options.expiresInDays === undefined
                            ? {}
                            : { expiresInDays: options.expiresInDays }),
                    },
                })
            return {
                data: issued,
                human: renderIssuedToken(issued, options.accountId),
            }
        }).pipe(Effect.withSpan('cli.service-accounts.mint-token'))
    }

    rotateToken(
        options: ServiceAccountsRotateTokenOptions
    ): ReturnType<ServiceAccountsCommandServiceShape['rotateToken']> {
        return Effect.gen(function* () {
            const bff = yield* BffClient
            const { client } = yield* bff.connect()
            const rotated =
                yield* client.organizations.serviceAccounts.rotateToken({
                    params: {
                        organizationId: options.organizationId,
                        accountId: options.accountId,
                        tokenId: options.tokenId,
                    },
                    body: {
                        ...(options.expiresInDays === undefined
                            ? {}
                            : { expiresInDays: options.expiresInDays }),
                        ...(options.overlapHours === undefined
                            ? {}
                            : { overlapHours: options.overlapHours }),
                    },
                })
            return {
                data: rotated,
                human: renderRotatedToken(rotated, options.accountId),
            }
        }).pipe(Effect.withSpan('cli.service-accounts.rotate-token'))
    }

    revokeToken(
        options: ServiceAccountsRevokeTokenOptions
    ): ReturnType<ServiceAccountsCommandServiceShape['revokeToken']> {
        return Effect.gen(function* () {
            const bff = yield* BffClient
            const { client } = yield* bff.connect()
            const revoked =
                yield* client.organizations.serviceAccounts.revokeToken({
                    params: {
                        organizationId: options.organizationId,
                        accountId: options.accountId,
                        tokenId: options.tokenId,
                    },
                })
            return {
                data: revoked,
                human: `Revoked token ${options.tokenId} for service account ${options.accountId}.`,
            }
        }).pipe(Effect.withSpan('cli.service-accounts.revoke-token'))
    }
}

function renderServiceAccounts(page: OrganizationServiceAccounts): string {
    if (page.items.length === 0) return 'No service accounts.'
    const lines = page.items.map((account) => {
        const prefixes = account.tokens
            .map((token) => token.tokenPrefix)
            .join(', ')
        return `${account.id}  ${account.name}  ${account.role} (${account.roleLabel})  ${account.status}  expires ${account.expiresAt ?? 'never'}  tokens ${String(account.tokens.length)}${prefixes.length === 0 ? '' : `  prefixes ${prefixes}`}`
    })
    lines.push(`Total: ${String(page.total)}`)
    return lines.join('\n')
}

function renderServiceAccount(account: OrganizationServiceAccount): string {
    const lines = [
        `${account.name}  ${account.id}`,
        `Organization: ${account.organizationId}  Role: ${account.role} (${account.roleLabel})  Status: ${account.status}`,
        `Description: ${account.description ?? 'none'}`,
        `Created by: ${account.createdBy ?? 'unknown'}  Created: ${account.createdAt}  Updated: ${account.updatedAt}`,
        `Expires: ${account.expiresAt ?? 'never'}  Revoked: ${account.revokedAt ?? 'no'}`,
        `Tokens: ${String(account.tokens.length)}  Memberships: ${String(account.memberships.length)}`,
    ]
    for (const token of account.tokens) {
        lines.push(
            `  Token ${token.id}  ${token.name ?? '(unnamed)'}  ${token.tokenPrefix}  ${token.role} (${token.roleLabel})  expires ${token.expiresAt}${token.revokedAt === null ? '' : `  revoked ${token.revokedAt}`}${token.lastUsedAt === null ? '' : `  last used ${token.lastUsedAt}`}`
        )
    }
    for (const membership of account.memberships) {
        lines.push(
            `  Membership ${membership.id}  ${membership.scopeType} ${membership.scopeId}  ${membership.role} (${membership.roleLabel})`
        )
    }
    return lines.join('\n')
}

function renderCreatedServiceAccount(
    account: OrganizationServiceAccount
): string {
    return [
        `Created service account ${account.name} (${account.id}) role ${account.role} (${account.roleLabel}) status ${account.status}.`,
        'No token was created with the account; mint one with `deployer service-accounts mint-token`.',
    ].join('\n')
}

function renderIssuedToken(
    issued: OrganizationServiceAccountIssuedToken,
    accountId: string
): string {
    const lines = [
        `Minted token ${issued.tokenId} (${issued.tokenPrefix}) for service account ${accountId}`,
    ]
    if (issued.tokenMetadata.name !== null) {
        lines.push(`Name: ${issued.tokenMetadata.name}`)
    }
    lines.push(
        `Expires: ${issued.tokenMetadata.expiresAt}`,
        `Token: ${issued.token}`,
        'Store this token now: it is shown once and cannot be read back.'
    )
    return lines.join('\n')
}

function renderRotatedToken(
    rotated: OrganizationServiceAccountRotatedToken,
    accountId: string
): string {
    return [
        `Rotated token ${rotated.tokenId} (${rotated.tokenPrefix}) for service account ${accountId}`,
        `Previous token ${rotated.rotated.id} (${rotated.rotated.tokenPrefix}) expires: ${rotated.rotated.expiresAt}`,
        `New token expires: ${rotated.tokenMetadata.expiresAt}`,
        `New token: ${rotated.token}`,
        'Store this new token now: it is shown once and cannot be read back.',
    ].join('\n')
}

export class ServiceAccountsCommandService extends Context.Service<
    ServiceAccountsCommandService,
    ServiceAccountsCommandServiceShape
>()('cli/commands/ServiceAccountsCommandService') {
    static readonly live = ServiceAccountsCommandServiceImpl
}
