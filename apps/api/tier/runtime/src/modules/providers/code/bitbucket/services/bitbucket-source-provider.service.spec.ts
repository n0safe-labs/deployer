import { Effect } from 'effect'
import { beforeEach, describe, expect, it, vi } from 'vitest'

import type { GlobalDatabaseServiceShape } from '@deployer/shared/core/modules/database/services/global-database.service'
import { GitHubService } from '@deployer/shared/core/modules/git/github/services/github.service'

import {
    RuntimeDatabasePort,
    RuntimeDb,
} from '../../../../../core/database/runtime-db'
import { RuntimeInvalid } from '../../../../../core/runtime.errors'
import { SourceGitPort } from '../../../providers.ports'
import { GiteaCredentials } from '../../gitea/services/gitea-credentials.service'
import { GithubCredentials } from '../../github/services/github-credentials.service'
import { GitlabCredentials } from '../../gitlab/services/gitlab-credentials.service'
import { UploadBundleRegistry } from '../../upload/services/upload-bundle-registry.service'

import {
    BitbucketCredentials,
    type BitbucketCredentialsShape,
} from './bitbucket-credentials.service'
import {
    BitbucketSourceProvider,
    type BitbucketSourceProviderImpl,
} from './bitbucket-source-provider.service'

type Provider = BitbucketSourceProviderImpl

const credential = {
    kind: 'token' as const,
    token: 'app-password',
    username: 'deploy-bot',
}

/**
 * `RuntimeDb.use` names the Nest-owned database service. A unit spec has no
 * pool and the Bitbucket branch never reads it, so this is the tag's shape and
 * nothing else — not `as never`, which would hide a genuinely missing provider.
 */
const globalDatabase = {} as unknown as GlobalDatabaseServiceShape

describe('BitbucketSourceProvider', () => {
    const gitService = {
        validateRepository: vi.fn(),
        resolveDefaultBranch: vi.fn(),
    }
    const credentials = {
        forRepository: vi.fn(),
    }

    let service: Provider
    let run: (p: Provider, input: never) => Promise<unknown>
    let runFail: (p: Provider, input: never) => Promise<unknown>

    beforeEach(() => {
        vi.clearAllMocks()
        credentials.forRepository.mockReturnValue(Effect.succeed(null))
        service = new BitbucketSourceProvider.live()
        const provide = (
            effect: ReturnType<Provider['resolveSourceCheckout']>
        ) =>
            effect.pipe(
                Effect.provideService(
                    SourceGitPort,
                    gitService as unknown as SourceGitPort['Service']
                ),
                Effect.provideService(
                    BitbucketCredentials,
                    credentials as unknown as BitbucketCredentialsShape
                ),
                // The requirement channel is the union of what ANY provider reads;
                // these tags are never touched by the Bitbucket branch and are
                // provided so `R` closes at `never`.
                Effect.provideService(GithubCredentials, {
                    forService: () => Effect.succeed(null),
                }),
                Effect.provideService(GitlabCredentials, {
                    forRepository: () => Effect.succeed(null),
                }),
                Effect.provideService(GiteaCredentials, {
                    forRepository: () => Effect.succeed(null),
                }),
                Effect.provideService(GitHubService, new GitHubService.live()),
                Effect.provideService(RuntimeDb, RuntimeDb.live),
                Effect.provideService(RuntimeDatabasePort, globalDatabase),
                Effect.provideService(UploadBundleRegistry, {
                    register: () => Effect.die('not used by this spec'),
                    findByUploadId: () => Effect.succeed(null),
                })
            )
        run = (p, input) =>
            Effect.runPromise(provide(p.resolveSourceCheckout(input)))
        runFail = (p, input) =>
            Effect.runPromise(
                Effect.flip(provide(p.resolveSourceCheckout(input)))
            )
    })

    it('validates a private repository WITH the workspace credential', async () => {
        credentials.forRepository.mockReturnValue(Effect.succeed(credential))
        gitService.resolveDefaultBranch.mockReturnValue(
            Effect.succeed('develop')
        )

        const result = await run(service, {
            source: {
                sourceType: 'bitbucket',
                repositoryUrl: 'https://bitbucket.org/acme/private',
            },
        } as never)

        expect(result).toMatchObject({
            provider: 'bitbucket',
            repositoryUrl: 'https://bitbucket.org/acme/private',
            branch: 'develop',
        })
        expect(credentials.forRepository).toHaveBeenCalledWith(
            'https://bitbucket.org/acme/private'
        )
        expect(gitService.resolveDefaultBranch).toHaveBeenCalledWith(
            'https://bitbucket.org/acme/private',
            credential
        )
        expect(gitService.validateRepository).not.toHaveBeenCalled()
    })

    it('checks a public repository anonymously when no account covers its workspace', async () => {
        gitService.resolveDefaultBranch.mockReturnValue(Effect.succeed('main'))

        const result = await run(service, {
            source: {
                sourceType: 'bitbucket',
                repositoryUrl: 'https://bitbucket.org/acme/public',
            },
        } as never)

        expect(result).toMatchObject({ provider: 'bitbucket', branch: 'main' })
        expect(gitService.resolveDefaultBranch).toHaveBeenCalledWith(
            'https://bitbucket.org/acme/public',
            undefined
        )
    })

    it('targets the pull-request ref and carries the id', async () => {
        gitService.resolveDefaultBranch.mockReturnValue(Effect.succeed('main'))

        const result = await run(service, {
            source: {
                sourceType: 'bitbucket',
                repositoryUrl: 'https://bitbucket.org/acme/repo',
                branch: 'refs/pull-requests/12/from',
            },
        } as never)

        expect(result).toMatchObject({
            provider: 'bitbucket',
            branch: 'refs/pull-requests/12/from',
            pullRequestId: 12,
        })
    })

    it('fails with RuntimeInvalid when a private repository rejects the credential', async () => {
        credentials.forRepository.mockReturnValue(Effect.succeed(credential))
        gitService.resolveDefaultBranch.mockReturnValue(Effect.succeed(null))

        await expect(
            runFail(service, {
                source: {
                    sourceType: 'bitbucket',
                    repositoryUrl: 'https://bitbucket.org/acme/private',
                },
            } as never)
        ).resolves.toBeInstanceOf(RuntimeInvalid)
    })

    it('returns null for a source type it does not own', async () => {
        const result = await run(service, {
            source: { sourceType: 'github' },
        } as never)

        expect(result).toBeNull()
        expect(credentials.forRepository).not.toHaveBeenCalled()
    })
})
