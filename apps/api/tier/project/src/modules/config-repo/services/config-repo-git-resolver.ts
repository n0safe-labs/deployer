import { Context, Effect } from 'effect'

import type { ConfigRepoConnectionProvider } from '@deployer/schema/global/project/config-repo-connection'
import type { EnvService } from '@deployer/shared/config/env/env.module'
import {
    DatabasePort,
    type DatabaseShape,
    type StorageFailure,
} from '@deployer/shared/core/modules/database/storage'
import { currentOrganizationId } from '@deployer/shared/core/modules/tenant/tenant-context'

import { ConfigRepoUnavailable } from '../domain/config-repo.errors'
import { type ConfigRepoConnectionStoreShape } from '../repositories/config-repo-connection.repository'

import { ConfigRepoGit, type ConfigRepoGitShape } from './config-repo-git'

/** What a git instance needs to be built for one resolved repository. */
export type ConfigRepoGitSpec = {
    readonly root: string
    readonly remoteUrl: string | null
    readonly branch: string
    readonly accessToken?: string | null
    readonly provider?: string | null
    readonly connectionId?: string | null
}

/** Constructs a git shape; injectable so connection tests never touch a real remote. */
export class ConfigRepoGitFactory extends Context.Service<
    ConfigRepoGitFactory,
    { readonly create: (spec: ConfigRepoGitSpec) => ConfigRepoGitShape }
>()('project/ConfigRepoGitFactory') {
    static readonly live = class ConfigRepoGitFactoryImpl {
        create(spec: ConfigRepoGitSpec): ConfigRepoGitShape {
            return new ConfigRepoGit.live(
                spec.root,
                spec.remoteUrl,
                spec.branch,
                spec.accessToken ?? null,
                spec.provider ?? null,
                spec.connectionId ?? null
            )
        }
    }
}

/**
 * Put a connection's write-only token into an in-memory clone URL for git.
 * The URL is never persisted or returned; git diagnostics are redacted by
 * `ConfigRepoGit` before a caller sees them. SCP-style remotes cannot carry an
 * HTTPS token, so they are used as written (SSH agent/key is the manual path)
 * while the token still drives provider PR creation.
 */
export function authenticatedConnectionRemoteUrl(
    remoteUrl: string,
    provider: ConfigRepoConnectionProvider,
    token: string | null
): string {
    if (token === null || token.trim() === '') return remoteUrl
    const trimmed = remoteUrl.trim()
    if (/^[^/@\s]+@[^:/\s]+:.+/.test(trimmed) && !trimmed.includes('://')) {
        return trimmed
    }
    try {
        const parsed = new URL(trimmed)
        if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
            return trimmed
        }
        const username =
            provider === 'gitlab'
                ? 'oauth2'
                : provider === 'bitbucket'
                  ? 'x-token-auth'
                  : 'x-access-token'
        parsed.username = username
        parsed.password = token
        return parsed.toString()
    } catch {
        return trimmed
    }
}

function connectionRoot(base: string, connectionId: string): string {
    return `${base.replace(/\/+$/, '')}/connections/${connectionId}`
}

export type ResolvedConfigRepoGit = {
    readonly git: ConfigRepoGitShape
    /** Null when the environment-configured single repository is used. */
    readonly connectionId: string | null
    readonly provider: ConfigRepoConnectionProvider | null
    readonly source: 'connection' | 'environment'
}

export type ConfigRepoGitResolverShape = {
    readonly resolve: () => Effect.Effect<
        ConfigRepoGitShape,
        ConfigRepoUnavailable
    >
    /** Same resolution with the provenance the status/screen can name. */
    readonly describe: () => Effect.Effect<
        ResolvedConfigRepoGit,
        ConfigRepoUnavailable
    >
}

export class ConfigRepoGitResolver extends Context.Service<
    ConfigRepoGitResolver,
    ConfigRepoGitResolverShape
>()('project/ConfigRepoGitResolver') {
    static readonly live = class ConfigRepoGitResolverImpl implements ConfigRepoGitResolverShape {
        constructor(
            private readonly env: EnvService,
            private readonly store: ConfigRepoConnectionStoreShape,
            private readonly database: DatabaseShape,
            private readonly factory: {
                readonly create: (spec: ConfigRepoGitSpec) => ConfigRepoGitShape
            } = new ConfigRepoGitFactory.live()
        ) {}

        describe(): ReturnType<ConfigRepoGitResolverShape['describe']> {
            return Effect.gen({ self: this }, function* () {
                const organizationId = currentOrganizationId()
                const row = yield* this.store
                    .findActiveByOrganization(organizationId)
                    .pipe(
                        Effect.provideService(DatabasePort, this.database),
                        Effect.mapError(
                            (failure: StorageFailure) =>
                                new ConfigRepoUnavailable({
                                    reason: `The config repository connection could not be read: ${failure.publicMessage()}`,
                                })
                        )
                    )
                const base = this.env.get('CONFIG_REPO_PATH')
                if (row !== null) {
                    const git = this.factory.create({
                        root: connectionRoot(base, row.id),
                        remoteUrl: authenticatedConnectionRemoteUrl(
                            row.remoteUrl,
                            row.provider,
                            row.accessToken
                        ),
                        branch: row.branch,
                        accessToken: row.accessToken,
                        provider: row.provider,
                        connectionId: row.id,
                    })
                    return {
                        git,
                        connectionId: row.id,
                        provider: row.provider,
                        source: 'connection' as const,
                    }
                }
                const git = this.factory.create({
                    root: base,
                    remoteUrl: this.env.get('CONFIG_REPO_REMOTE_URL') ?? null,
                    branch: this.env.get('CONFIG_REPO_BRANCH'),
                })
                return {
                    git,
                    connectionId: null,
                    provider: null,
                    source: 'environment' as const,
                }
            })
        }

        resolve(): ReturnType<ConfigRepoGitResolverShape['resolve']> {
            return Effect.map(this.describe(), (resolved) => resolved.git)
        }
    }
}
