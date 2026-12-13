import { Context, Effect } from 'effect'

import { GitHub } from '@/core/ports/github.port'

import { BitbucketProviderClient } from '../bitbucket-provider.client'
import {
    type GitProviderApiError,
    GitProviderApiError as ApiError,
    type GitProviderBranch,
    type GitProviderConnectionSecrets,
    type GitProviderProbeResult,
    type GitProviderRepository,
    type GitProviderStatusInput,
    type GitProviderStatusResult,
    type GitProviderWebhookRegistration,
} from '../git-provider.types'
import { GiteaProviderClient } from '../gitea-provider.client'
import { GitHubProviderClient } from '../github-provider.client'
import { GitLabProviderClient } from '../gitlab-provider.client'

/**
 * The provider dispatcher. Every method answers for the connection's provider;
 * an unknown one is a typed `unsupported`, never a silent no-op.
 *
 * The requirement channel is spelled once as `GitHub` because the GitHub
 * client mints installation tokens through the shared App port. The other
 * three never yield it, and `never` is assignable to `GitHub`.
 */
export type GitProviderClientRegistryShape = {
    readonly probe: (
        connection: GitProviderConnectionSecrets
    ) => Effect.Effect<GitProviderProbeResult, GitProviderApiError, GitHub>
    readonly listRepositories: (
        connection: GitProviderConnectionSecrets,
        page?: number
    ) => Effect.Effect<
        { repositories: GitProviderRepository[]; truncated: boolean },
        GitProviderApiError,
        GitHub
    >
    readonly listBranches: (
        connection: GitProviderConnectionSecrets,
        owner: string,
        repository: string
    ) => Effect.Effect<GitProviderBranch[], GitProviderApiError, GitHub>
    readonly registerWebhook: (
        connection: GitProviderConnectionSecrets,
        repositoryFullName: string,
        webhookUrl: string
    ) => Effect.Effect<
        GitProviderWebhookRegistration,
        GitProviderApiError,
        GitHub
    >
    readonly removeWebhook: (
        connection: GitProviderConnectionSecrets,
        repositoryFullName: string,
        webhookId: string
    ) => Effect.Effect<void, GitProviderApiError, GitHub>
    readonly postStatus: (
        connection: GitProviderConnectionSecrets,
        input: GitProviderStatusInput
    ) => Effect.Effect<GitProviderStatusResult, GitProviderApiError, GitHub>
}

/**
 * Provider clients keyed by connection provider.
 *
 * `fetchImpl` is a constructor argument with a default so the module wires
 * nothing (`useFactory: () => new …live()`) and a spec passes its own fake.
 */
export class GitProviderClientRegistry extends Context.Service<
    GitProviderClientRegistry,
    GitProviderClientRegistryShape
>()('fleet/GitProviderClientRegistry') {
    static readonly live = class GitProviderClientRegistryImpl implements GitProviderClientRegistryShape {
        private readonly clients: {
            readonly github: GitHubProviderClient
            readonly gitlab: GitLabProviderClient
            readonly bitbucket: BitbucketProviderClient
            readonly gitea: GiteaProviderClient
        }

        constructor(fetchImpl: typeof fetch = globalThis.fetch) {
            this.clients = {
                github: new GitHubProviderClient(fetchImpl),
                gitlab: new GitLabProviderClient(fetchImpl),
                bitbucket: new BitbucketProviderClient(fetchImpl),
                gitea: new GiteaProviderClient(fetchImpl),
            }
        }

        probe(
            connection: GitProviderConnectionSecrets
        ): ReturnType<GitProviderClientRegistryShape['probe']> {
            switch (connection.provider) {
                case 'github':
                    return this.clients.github.probe(connection)
                case 'gitlab':
                    return this.clients.gitlab.probe(connection)
                case 'bitbucket':
                    return this.clients.bitbucket.probe(connection)
                case 'gitea':
                    return this.clients.gitea.probe(connection)
                default:
                    return Effect.fail(
                        new ApiError(
                            'unsupported',
                            `unknown git provider '${connection.provider}'`,
                            connection.provider
                        )
                    )
            }
        }

        listRepositories(
            connection: GitProviderConnectionSecrets,
            page?: number
        ): ReturnType<GitProviderClientRegistryShape['listRepositories']> {
            switch (connection.provider) {
                case 'github':
                    return this.clients.github.listRepositories(
                        connection,
                        page
                    )
                case 'gitlab':
                    return this.clients.gitlab.listRepositories(
                        connection,
                        page
                    )
                case 'bitbucket':
                    return this.clients.bitbucket.listRepositories(
                        connection,
                        page
                    )
                case 'gitea':
                    return this.clients.gitea.listRepositories(connection, page)
                default:
                    return Effect.fail(
                        new ApiError(
                            'unsupported',
                            `unknown git provider '${connection.provider}'`,
                            connection.provider
                        )
                    )
            }
        }

        listBranches(
            connection: GitProviderConnectionSecrets,
            owner: string,
            repository: string
        ): ReturnType<GitProviderClientRegistryShape['listBranches']> {
            switch (connection.provider) {
                case 'github':
                    return this.clients.github.listBranches(
                        connection,
                        owner,
                        repository
                    )
                case 'gitlab':
                    return this.clients.gitlab.listBranches(
                        connection,
                        owner,
                        repository
                    )
                case 'bitbucket':
                    return this.clients.bitbucket.listBranches(
                        connection,
                        owner,
                        repository
                    )
                case 'gitea':
                    return this.clients.gitea.listBranches(
                        connection,
                        owner,
                        repository
                    )
                default:
                    return Effect.fail(
                        new ApiError(
                            'unsupported',
                            `unknown git provider '${connection.provider}'`,
                            connection.provider
                        )
                    )
            }
        }

        registerWebhook(
            connection: GitProviderConnectionSecrets,
            repositoryFullName: string,
            webhookUrl: string
        ): ReturnType<GitProviderClientRegistryShape['registerWebhook']> {
            switch (connection.provider) {
                case 'github':
                    return this.clients.github.registerWebhook(
                        connection,
                        repositoryFullName,
                        webhookUrl
                    )
                case 'gitlab':
                    return this.clients.gitlab.registerWebhook(
                        connection,
                        repositoryFullName,
                        webhookUrl
                    )
                case 'bitbucket':
                    return this.clients.bitbucket.registerWebhook(
                        connection,
                        repositoryFullName,
                        webhookUrl
                    )
                case 'gitea':
                    return this.clients.gitea.registerWebhook(
                        connection,
                        repositoryFullName,
                        webhookUrl
                    )
                default:
                    return Effect.fail(
                        new ApiError(
                            'unsupported',
                            `unknown git provider '${connection.provider}'`,
                            connection.provider
                        )
                    )
            }
        }

        removeWebhook(
            connection: GitProviderConnectionSecrets,
            repositoryFullName: string,
            webhookId: string
        ): ReturnType<GitProviderClientRegistryShape['removeWebhook']> {
            switch (connection.provider) {
                case 'github':
                    return this.clients.github.removeWebhook(
                        connection,
                        repositoryFullName,
                        webhookId
                    )
                case 'gitlab':
                    return this.clients.gitlab.removeWebhook(
                        connection,
                        repositoryFullName,
                        webhookId
                    )
                case 'bitbucket':
                    return this.clients.bitbucket.removeWebhook(
                        connection,
                        repositoryFullName,
                        webhookId
                    )
                case 'gitea':
                    return this.clients.gitea.removeWebhook(
                        connection,
                        repositoryFullName,
                        webhookId
                    )
                default:
                    return Effect.fail(
                        new ApiError(
                            'unsupported',
                            `unknown git provider '${connection.provider}'`,
                            connection.provider
                        )
                    )
            }
        }

        postStatus(
            connection: GitProviderConnectionSecrets,
            input: GitProviderStatusInput
        ): ReturnType<GitProviderClientRegistryShape['postStatus']> {
            switch (connection.provider) {
                case 'github':
                    return this.clients.github.postStatus(connection, input)
                case 'gitlab':
                    return this.clients.gitlab.postStatus(connection, input)
                case 'bitbucket':
                    return this.clients.bitbucket.postStatus(connection, input)
                case 'gitea':
                    return this.clients.gitea.postStatus(connection, input)
                default:
                    return Effect.fail(
                        new ApiError(
                            'unsupported',
                            `unknown git provider '${connection.provider}'`,
                            connection.provider
                        )
                    )
            }
        }
    }
}
