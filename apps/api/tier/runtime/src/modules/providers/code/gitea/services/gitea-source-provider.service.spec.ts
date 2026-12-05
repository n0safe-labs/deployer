import { Effect } from 'effect'
import { describe, it, expect, vi, beforeEach } from 'vitest'

import type { GlobalDatabaseServiceShape } from '@deployer/shared/core/modules/database/services/global-database.service'
import { GitHubService } from '@deployer/shared/core/modules/git/github/services/github.service'

import {
    RuntimeDatabasePort,
    RuntimeDb,
} from '../../../../../core/database/runtime-db'
import { RuntimeInvalid } from '../../../../../core/runtime.errors'
import { SourceGitPort } from '../../../providers.ports'
import { BitbucketCredentials } from '../../bitbucket/services/bitbucket-credentials.service'
import { GithubCredentials } from '../../github/services/github-credentials.service'
import { GitlabCredentials } from '../../gitlab/services/gitlab-credentials.service'
import { UploadBundleRegistry } from '../../upload/services/upload-bundle-registry.service'

import {
    GiteaCredentials,
    type GiteaCredentialsShape,
} from './gitea-credentials.service'
import {
    GiteaSourceProvider,
    type GiteaSourceProviderImpl,
} from './gitea-source-provider.service'

type Provider = GiteaSourceProviderImpl

const credential = {
    kind: 'token' as const,
    token: 'gitea-secret',
    username: 'acme',
}

/**
 * `RuntimeDb.use` names the Nest-owned database service. A unit spec has no pool and the Gitea
 * branch never reads it, so this is the tag's shape and nothing else — not `as never`, which would
 * hide a genuinely missing provider behind the cast.
 */
const globalDatabase = {} as unknown as GlobalDatabaseServiceShape

describe('GiteaSourceProvider', () => {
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
        service = new GiteaSourceProvider.live()
        const provide = (
            effect: ReturnType<Provider['resolveSourceCheckout']>
        ) =>
            effect.pipe(
                Effect.provideService(
                    SourceGitPort,
                    gitService as unknown as SourceGitPort['Service']
                ),
                Effect.provideService(GitlabCredentials, {
                    forRepository: () => Effect.succeed(null),
                } as never),
                Effect.provideService(
                    GiteaCredentials,
                    credentials as unknown as GiteaCredentialsShape
                ),
                // The requirement channel is the union of what ANY provider reads; these are
                // never touched by the Gitea branch and are provided so `R` closes at `never`.
                Effect.provideService(GithubCredentials, {
                    forService: () => Effect.succeed(null),
                }),
                Effect.provideService(BitbucketCredentials, {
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

    it('validates a private repository WITH the stored account token', async () => {
        // An anonymous `ls-remote` cannot see a private repository, so the credential is the probe.
        gitService.validateRepository.mockReturnValue(Effect.succeed(false))
        gitService.resolveDefaultBranch.mockReturnValue(Effect.succeed('main'))
        credentials.forRepository.mockReturnValue(Effect.succeed(credential))

        const result = await run(service, {
            source: {
                sourceType: 'gitea',
                repositoryUrl: 'https://gitea.example.com/acme/private',
                branch: 'main',
            },
        } as never)

        expect(result).toMatchObject({
            provider: 'gitea',
            repositoryUrl: 'https://gitea.example.com/acme/private',
            branch: 'main',
        })
        expect(credentials.forRepository).toHaveBeenCalledWith(
            'https://gitea.example.com/acme/private'
        )
        expect(gitService.resolveDefaultBranch).toHaveBeenCalledWith(
            'https://gitea.example.com/acme/private',
            credential
        )
        expect(gitService.validateRepository).not.toHaveBeenCalled()
    })

    it('checks a public repository anonymously when no account covers its host', async () => {
        gitService.validateRepository.mockReturnValue(Effect.succeed(true))

        await run(service, {
            source: {
                sourceType: 'gitea',
                repositoryUrl: 'https://gitea.example.com/acme/public',
            },
        } as never)

        expect(gitService.validateRepository).toHaveBeenCalledWith(
            'https://gitea.example.com/acme/public'
        )
        expect(gitService.resolveDefaultBranch).not.toHaveBeenCalled()
    })

    it('targets the pull request ref', async () => {
        gitService.validateRepository.mockReturnValue(Effect.succeed(true))

        const result = await run(service, {
            source: {
                sourceType: 'gitea',
                repositoryUrl: 'https://gitea.example.com/acme/repo',
                pullRequestNumber: 12,
            },
        } as never)

        expect(result).toMatchObject({
            provider: 'gitea',
            branch: 'refs/pull/12/head',
            pullRequestNumber: 12,
        })
    })

    it('fails with RuntimeInvalid when a private repository rejects the token', async () => {
        credentials.forRepository.mockReturnValue(Effect.succeed(credential))
        gitService.resolveDefaultBranch.mockReturnValue(Effect.succeed(null))

        await expect(
            runFail(service, {
                source: {
                    sourceType: 'gitea',
                    repositoryUrl: 'https://gitea.example.com/acme/private',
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
