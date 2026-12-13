import { mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import { Effect } from 'effect'
import { describe, it, expect, vi, beforeEach } from 'vitest'

import type { DeploymentTriggerInput } from '@deployer/runtime-contracts/modules/deployment/crud'
import { GlobalDatabaseService } from '@deployer/shared/core/modules/database/services/global-database.service'
import type { GitCredential } from '@deployer/shared/core/modules/git/git/services/git-credential/git-credential'
import {
    GitService,
    type GitServiceShape,
} from '@deployer/shared/core/modules/git/git/services/git.service'
import { GitHubService } from '@deployer/shared/core/modules/git/github/services/github.service'

import {
    RuntimeDatabasePort,
    RuntimeDb,
} from '../../../../../core/database/runtime-db'
import { RuntimeInvalid } from '../../../../../core/runtime.errors'
import { SourceGitPort } from '../../../providers.ports'
import { BitbucketCredentials } from '../../bitbucket/services/bitbucket-credentials.service'
import { GiteaCredentials } from '../../gitea/services/gitea-credentials.service'
import { GitlabCredentials } from '../../gitlab/services/gitlab-credentials.service'
import { UploadBundleRegistry } from '../../upload/services/upload-bundle-registry.service'

import {
    GithubCredentials,
    type GithubCredentialsShape,
} from './github-credentials.service'
import {
    GithubSourceProvider,
    type GithubSourceProviderImpl,
} from './github-source-provider.service'

type Provider = GithubSourceProviderImpl

/** The database this provider never reads: an uninitialised handle, so an accidental read throws. */
const neverUsedDatabase = new GlobalDatabaseService.live()

const SERVICE_ID = '00000000-0000-4000-8000-000000000001'

const trigger = (
    source: DeploymentTriggerInput['source']
): DeploymentTriggerInput => ({
    serviceId: SERVICE_ID,
    environment: 'production',
    source,
})

describe('GithubSourceProvider', () => {
    let git: GitServiceShape
    let credentials: GithubCredentialsShape
    let forServiceMock: ReturnType<typeof vi.fn>
    let service: Provider

    beforeEach(() => {
        const workspace = mkdtempSync(join(tmpdir(), 'github-source-provider-'))
        const realGit = new GitService.live(workspace)
        vi.spyOn(realGit, 'resolveDefaultBranch').mockReturnValue(
            Effect.succeed('main')
        )
        git = realGit

        forServiceMock = vi.fn(() => Effect.succeed<GitCredential | null>(null))
        credentials = {
            forService: forServiceMock,
        } as unknown as GithubCredentialsShape
        service = new GithubSourceProvider.live()
    })

    /** The whole requirement union: a provider may read any of these, this branch reads two. */
    const provide = (effect: ReturnType<Provider['resolveSourceCheckout']>) =>
        effect.pipe(
            Effect.provideService(SourceGitPort, git),
            Effect.provideService(GithubCredentials, credentials),
            Effect.provideService(GitlabCredentials, {
                forRepository: () => Effect.succeed(null),
            }),
            Effect.provideService(GiteaCredentials, {
                forRepository: () => Effect.succeed(null),
            }),
            Effect.provideService(BitbucketCredentials, {
                forRepository: () => Effect.succeed(null),
            }),
            Effect.provideService(GitHubService, new GitHubService.live()),
            Effect.provideService(RuntimeDb, RuntimeDb.live),
            Effect.provideService(RuntimeDatabasePort, neverUsedDatabase),
            Effect.provideService(
                UploadBundleRegistry,
                new UploadBundleRegistry.live(
                    mkdtempSync(join(tmpdir(), 'provider-uploads-'))
                )
            )
        )

    const run = (p: Provider, input: DeploymentTriggerInput) =>
        Effect.runPromise(provide(p.resolveSourceCheckout(input)))
    const runFail = (p: Provider, input: DeploymentTriggerInput) =>
        Effect.runPromise(Effect.flip(provide(p.resolveSourceCheckout(input))))

    it('returns null for non-github source type', async () => {
        const result = await run(
            service,
            trigger({
                sourceType: 'upload',
                uploadId: 'upload-1',
            })
        )

        expect(result).toBeNull()
        expect(git.resolveDefaultBranch).not.toHaveBeenCalled()
    })

    it('fails with RuntimeInvalid when repositoryUrl is missing', async () => {
        await expect(
            runFail(
                service,
                trigger({
                    sourceType: 'github',
                    // A blank URL is type-valid (the field is a string) but rejected by the guard.
                    repositoryUrl: '',
                    branch: 'main',
                })
            )
        ).resolves.toBeInstanceOf(RuntimeInvalid)
    })

    it('uses refs/pull/N/head from pullRequestNumber when branch is omitted', async () => {
        const result = await run(
            service,
            trigger({
                sourceType: 'github',
                repositoryUrl: 'https://github.com/acme/repo',
                pullRequestNumber: 42,
            })
        )

        expect(result).toEqual({
            provider: 'github',
            repositoryUrl: 'https://github.com/acme/repo',
            branch: 'refs/pull/42/head',
            pullRequestNumber: 42,
        })
    })

    it('prefers explicit branch over pullRequestNumber fallback', async () => {
        const result = await run(
            service,
            trigger({
                sourceType: 'github',
                repositoryUrl: 'https://github.com/acme/repo',
                branch: 'feature/x',
                pullRequestNumber: 42,
            })
        )

        expect(result).toEqual({
            provider: 'github',
            repositoryUrl: 'https://github.com/acme/repo',
            branch: 'feature/x',
            pullRequestNumber: 42,
        })
    })

    it('detects the default branch instead of assuming main', async () => {
        vi.spyOn(git, 'resolveDefaultBranch').mockReturnValue(
            Effect.succeed('trunk')
        )

        const result = await run(
            service,
            trigger({
                sourceType: 'github',
                repositoryUrl: 'https://github.com/acme/repo',
            })
        )

        expect(result).toMatchObject({ branch: 'trunk' })
        expect(git.resolveDefaultBranch).toHaveBeenCalledWith(
            'https://github.com/acme/repo',
            undefined
        )
    })

    it('probes the repository with the service credential', async () => {
        const credential: GitCredential = {
            kind: 'token',
            token: 'ghs_x',
        }
        forServiceMock.mockReturnValue(
            Effect.succeed<GitCredential | null>(credential)
        )

        await run(
            service,
            trigger({
                sourceType: 'github',
                repositoryUrl: 'https://github.com/acme/private',
            })
        )

        expect(forServiceMock).toHaveBeenCalledWith(SERVICE_ID)
        expect(git.resolveDefaultBranch).toHaveBeenCalledWith(
            'https://github.com/acme/private',
            credential
        )
    })

    it('fails with RuntimeInvalid when repository is not accessible', async () => {
        vi.spyOn(git, 'resolveDefaultBranch').mockReturnValue(
            Effect.succeed(null)
        )

        await expect(
            runFail(
                service,
                trigger({
                    sourceType: 'github',
                    repositoryUrl: 'https://github.com/acme/private',
                })
            )
        ).resolves.toBeInstanceOf(RuntimeInvalid)
    })
})
