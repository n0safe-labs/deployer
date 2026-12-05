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
import { GiteaCredentials } from '../../gitea/services/gitea-credentials.service'
import { UploadBundleRegistry } from '../../upload/services/upload-bundle-registry.service'

import {
    GitlabCredentials,
    type GitlabCredentialsShape,
} from './gitlab-credentials.service'

import {
    GitlabSourceProvider,
    type GitlabSourceProviderImpl,
} from './gitlab-source-provider.service'

type Provider = GitlabSourceProviderImpl

const token = { kind: 'token' as const, token: 'glpat-secret' }

/**
 * `RuntimeDb.use` names the Nest-owned database service. A unit spec has no pool and the GitLab
 * branch never reads it, so this is the tag's shape and nothing else — not `as never`, which would
 * hide a genuinely missing provider behind the cast.
 */
const globalDatabase = {} as unknown as GlobalDatabaseServiceShape

describe('GitlabSourceProvider (DEPLOY-034)', () => {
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
        service = new GitlabSourceProvider.live()
        const provide = (
            effect: ReturnType<Provider['resolveSourceCheckout']>
        ) =>
            effect.pipe(
                Effect.provideService(
                    SourceGitPort,
                    gitService as unknown as SourceGitPort['Service']
                ),
                Effect.provideService(
                    GitlabCredentials,
                    credentials as unknown as GitlabCredentialsShape
                ),
                // The requirement channel is the union of what ANY provider reads; these three are
                // never touched by the GitLab branch and are provided so `R` closes at `never`.
                Effect.provideService(GithubCredentials, {
                    forService: () => Effect.succeed(null),
                }),
                Effect.provideService(GiteaCredentials, {
                    forRepository: () => Effect.succeed(null),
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
        credentials.forRepository.mockReturnValue(Effect.succeed(token))

        const result = await run(service, {
            source: {
                sourceType: 'gitlab',
                repositoryUrl: 'https://gitlab.com/acme/private',
                branch: 'main',
            },
        } as never)

        expect(result).toMatchObject({
            provider: 'gitlab',
            repositoryUrl: 'https://gitlab.com/acme/private',
            branch: 'main',
        })
        expect(credentials.forRepository).toHaveBeenCalledWith(
            'https://gitlab.com/acme/private'
        )
        expect(gitService.resolveDefaultBranch).toHaveBeenCalledWith(
            'https://gitlab.com/acme/private',
            token
        )
        expect(gitService.validateRepository).not.toHaveBeenCalled()
    })

    it('checks a public repository anonymously when no account covers its host', async () => {
        gitService.validateRepository.mockReturnValue(Effect.succeed(true))

        await run(service, {
            source: {
                sourceType: 'gitlab',
                repositoryUrl: 'https://gitlab.com/acme/public',
            },
        } as never)

        expect(gitService.validateRepository).toHaveBeenCalledWith(
            'https://gitlab.com/acme/public'
        )
        expect(gitService.resolveDefaultBranch).not.toHaveBeenCalled()
    })

    it('targets the merge-request ref', async () => {
        gitService.validateRepository.mockReturnValue(Effect.succeed(true))

        const result = await run(service, {
            source: {
                sourceType: 'gitlab',
                repositoryUrl: 'https://gitlab.com/acme/repo',
                mergeRequestIid: 12,
            },
        } as never)

        expect(result).toMatchObject({
            provider: 'gitlab',
            branch: 'refs/merge-requests/12/head',
            mergeRequestIid: 12,
        })
    })

    it('fails with RuntimeInvalid when a private repository rejects the token', async () => {
        credentials.forRepository.mockReturnValue(Effect.succeed(token))
        gitService.resolveDefaultBranch.mockReturnValue(Effect.succeed(null))

        await expect(
            runFail(service, {
                source: {
                    sourceType: 'gitlab',
                    repositoryUrl: 'https://gitlab.com/acme/private',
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
