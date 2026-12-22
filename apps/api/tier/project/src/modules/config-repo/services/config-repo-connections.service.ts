import { randomUUID } from 'node:crypto'

import { Context, Effect, Option } from 'effect'

import {
    configRepoConnectionConnectSchema,
    type ConfigRepoConnectionConnect,
    type ConfigRepoConnectionConnectResult,
    type ConfigRepoConnections,
    type ConfigRepoConnectionDisconnect,
    type ConfigRepoConnectionDisconnectResult,
} from '@deployer/project-contracts/modules/config-repo/index'
import type { ConfigRepoConnectionProvider } from '@deployer/schema/global/project/config-repo-connection'
import { ApiEnvironment } from '@deployer/shared/config/env/env.module'
import {
    DatabasePort,
    type StorageFailure,
} from '@deployer/shared/core/modules/database/storage'
import { currentOrganizationId } from '@deployer/shared/core/modules/tenant/tenant-context'
import { isPlatformAdmin } from '@deployer/shared/core/utils/actor.utils'

import {
    configRepoProviderLabel,
    redactConfigRepoRemoteUrl,
    redactSecretText,
    remoteUrlHasEmbeddedCredentials,
} from '../domain/config-repo-connection'
import {
    ConfigRepoConflict,
    ConfigRepoConnectionNotFound,
    ConfigRepoForbidden,
    ConfigRepoInvalid,
    ConfigRepoUnavailable,
} from '../domain/config-repo.errors'
import {
    ConfigRepoConnectionStore,
    configRepoConnectionView,
} from '../repositories/config-repo-connection.repository'

import {
    ConfigRepoGitFactory,
    authenticatedConnectionRemoteUrl,
} from './config-repo-git-resolver'
import { parseRemote } from './config-repo-pull-request'

import type { ConfigRepoActor } from './config-repo.service'

type ValidatedConnection = {
    readonly name: string
    readonly provider: ConfigRepoConnectionProvider
    readonly remoteUrl: string
    readonly branch: string
    readonly accessToken: string | null
}

function isGenericGitUrl(url: string): boolean {
    if (/^[^/@\s]+@[^:/\s]+:.+/.test(url)) return true
    try {
        const parsed = new URL(url)
        if (
            parsed.protocol !== 'http:' &&
            parsed.protocol !== 'https:' &&
            parsed.protocol !== 'ssh:' &&
            parsed.protocol !== 'git:'
        ) {
            return false
        }
        return (
            parsed.hostname !== '' &&
            parsed.pathname.replace(/^\/+|\/+$/g, '') !== ''
        )
    } catch {
        return false
    }
}

function refusalDetail(
    provider: ConfigRepoConnectionProvider,
    detail: string,
    token: string | null
): string {
    const label = configRepoProviderLabel(provider)
    const cleaned = redactSecretText(detail, token)
        .replace(/(https?:\/\/)[^\s/@'"]+@/gi, '$1')
        .trim()
    return `${label} repository could not be reached or authenticated${
        cleaned === '' ? '' : `: ${cleaned}`
    }. Provide a write-only access token for this connection, or configure git credentials manually on the server (SSH deploy key or git credential helper), then retry.`
}

/**
 * Tenant-scoped configuration repository connections (H07 feature 1).
 *
 * `connect` validates the URL/provider and proves the remote with a real git
 * clone/fetch before writing the row — an unreachable or unauthenticated remote
 * is a typed `ConfigRepoUnavailable` refusal naming the provider and the manual
 * path, never a fake connected row. The token is stored sealed (`encryptedText`)
 * and never appears in a view or a refusal reason.
 */
class ConfigRepoConnectionsServiceImpl {
    private validate(
        input: ConfigRepoConnectionConnect
    ): Effect.Effect<ValidatedConnection, ConfigRepoInvalid> {
        const parsed = configRepoConnectionConnectSchema.safeParse(input)
        if (!parsed.success) {
            return Effect.fail(
                new ConfigRepoInvalid({
                    reason:
                        parsed.error.issues[0]?.message ??
                        'The config repository connection is invalid.',
                })
            )
        }
        const raw = parsed.data
        const remoteUrl = raw.remoteUrl.trim()
        const requested = raw.provider
        if (remoteUrlHasEmbeddedCredentials(remoteUrl)) {
            const label = configRepoProviderLabel(requested ?? 'unknown')
            return Effect.fail(
                new ConfigRepoInvalid({
                    reason: `${label} remote URL embeds credentials; remove them and pass a write-only accessToken or configure git credentials manually on the server.`,
                })
            )
        }
        const remote = parseRemote(remoteUrl)
        let provider: ConfigRepoConnectionProvider
        if (requested === 'generic') {
            if (remote === null && !isGenericGitUrl(remoteUrl)) {
                return Effect.fail(
                    new ConfigRepoInvalid({
                        reason: 'The generic remote URL is not a usable git URL. Supply an http(s), ssh or scp-style repository URL, or configure git credentials manually on the server.',
                    })
                )
            }
            provider = 'generic'
        } else if (requested !== undefined) {
            if (remote === null) {
                return Effect.fail(
                    new ConfigRepoInvalid({
                        reason: `The ${configRepoProviderLabel(requested)} remote URL is not a supported repository URL. Supply a full repository URL and token, or configure git credentials manually on the server.`,
                    })
                )
            }
            if (remote.provider !== requested) {
                return Effect.fail(
                    new ConfigRepoInvalid({
                        reason: `The remote URL is a ${configRepoProviderLabel(remote.provider)} repository, not ${configRepoProviderLabel(requested)}. Choose the matching provider and retry.`,
                    })
                )
            }
            provider = requested
        } else if (remote !== null) {
            provider = remote.provider
        } else if (isGenericGitUrl(remoteUrl)) {
            provider = 'generic'
        } else {
            return Effect.fail(
                new ConfigRepoInvalid({
                    reason: 'The config repository remote URL is not a supported git URL. Choose a supported provider or generic, supply a token or configure git credentials manually on the server.',
                })
            )
        }
        return Effect.succeed({
            name: raw.name.trim(),
            provider,
            remoteUrl: redactConfigRepoRemoteUrl(remoteUrl) ?? remoteUrl,
            branch: raw.branch.trim(),
            accessToken:
                raw.accessToken === undefined || raw.accessToken === ''
                    ? null
                    : raw.accessToken,
        })
    }

    list(): Effect.Effect<
        ConfigRepoConnections,
        StorageFailure,
        ConfigRepoConnectionStore | DatabasePort
    > {
        return Effect.gen({ self: this }, function* () {
            const store = yield* ConfigRepoConnectionStore
            const organizationId = currentOrganizationId()
            const rows = yield* store.listActive(organizationId)
            return { connections: rows.map(configRepoConnectionView) }
        })
    }

    connect(
        input: ConfigRepoConnectionConnect,
        actor: ConfigRepoActor
    ): Effect.Effect<
        ConfigRepoConnectionConnectResult,
        | ConfigRepoInvalid
        | ConfigRepoConflict
        | ConfigRepoForbidden
        | ConfigRepoUnavailable
        | StorageFailure,
        ConfigRepoConnectionStore | ApiEnvironment | DatabasePort
    > {
        return Effect.gen({ self: this }, function* () {
            if (!isPlatformAdmin(actor.role)) {
                return yield* Effect.fail(
                    new ConfigRepoForbidden({
                        reason: 'Only a platform operator may connect a configuration repository',
                    })
                )
            }
            const validated = yield* this.validate(input)
            const organizationId = currentOrganizationId()
            const store = yield* ConfigRepoConnectionStore
            const existing = yield* store.findActiveByName(
                organizationId,
                validated.name
            )
            if (existing !== null) {
                return yield* Effect.fail(
                    new ConfigRepoConflict({
                        reason: `A config repository connection named "${validated.name}" already exists in this organization; disconnect it before replacing it.`,
                    })
                )
            }
            const env = yield* ApiEnvironment
            const base = env.get('CONFIG_REPO_PATH')
            const id = randomUUID()
            const factoryOption =
                yield* Effect.serviceOption(ConfigRepoGitFactory)
            const factory = Option.isSome(factoryOption)
                ? factoryOption.value
                : new ConfigRepoGitFactory.live()
            const git = factory.create({
                root: `${base.replace(/\/+$/, '')}/connections/${id}`,
                remoteUrl: authenticatedConnectionRemoteUrl(
                    validated.remoteUrl,
                    validated.provider,
                    validated.accessToken
                ),
                branch: validated.branch,
                accessToken: validated.accessToken,
                provider: validated.provider,
                connectionId: id,
            })
            const prove = <A>(
                program: Effect.Effect<A, ConfigRepoUnavailable>
            ) =>
                program.pipe(
                    Effect.mapError(
                        (error) =>
                            new ConfigRepoUnavailable({
                                reason: refusalDetail(
                                    validated.provider,
                                    error.reason,
                                    validated.accessToken
                                ),
                            })
                    )
                )

            // Real git proof before persistence: clone/ensure, read HEAD, fetch branch.
            yield* prove(git.ensure())
            yield* prove(git.head())
            yield* prove(git.fetch(validated.branch))

            const row = yield* store.insert({
                id,
                organizationId,
                name: validated.name,
                provider: validated.provider,
                remoteUrl: validated.remoteUrl,
                branch: validated.branch,
                accessToken: validated.accessToken,
                createdBy: actor.userId,
            })
            return { connection: configRepoConnectionView(row) }
        })
    }

    disconnect(
        input: ConfigRepoConnectionDisconnect,
        actor: ConfigRepoActor
    ): Effect.Effect<
        ConfigRepoConnectionDisconnectResult,
        ConfigRepoForbidden | ConfigRepoConnectionNotFound | StorageFailure,
        ConfigRepoConnectionStore | DatabasePort
    > {
        return Effect.gen({ self: this }, function* () {
            if (!isPlatformAdmin(actor.role)) {
                return yield* Effect.fail(
                    new ConfigRepoForbidden({
                        reason: 'Only a platform operator may disconnect a configuration repository',
                    })
                )
            }
            const store = yield* ConfigRepoConnectionStore
            const deleted = yield* store.deleteActive(
                currentOrganizationId(),
                input.connectionId
            )
            if (deleted === null) {
                return yield* Effect.fail(
                    new ConfigRepoConnectionNotFound({
                        connectionId: input.connectionId,
                    })
                )
            }
            return {
                disconnected: true as const,
                connectionId: input.connectionId,
            }
        })
    }
}

export type ConfigRepoConnectionsServiceShape = ConfigRepoConnectionsServiceImpl

export class ConfigRepoConnectionsService extends Context.Service<
    ConfigRepoConnectionsService,
    ConfigRepoConnectionsServiceShape
>()('project/ConfigRepoConnectionsService') {
    static readonly live: ConfigRepoConnectionsServiceShape =
        new ConfigRepoConnectionsServiceImpl()
}
