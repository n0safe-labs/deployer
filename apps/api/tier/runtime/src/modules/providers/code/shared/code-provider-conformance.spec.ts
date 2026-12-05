import { mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import { Effect } from 'effect'
import { describe, it, expect, vi } from 'vitest'

import type { DeploymentTriggerInput } from '@deployer/runtime-contracts/modules/deployment/crud'
import { GlobalDatabaseService } from '@deployer/shared/core/modules/database/services/global-database.service'
import {
    GitService,
    type GitServiceShape,
} from '@deployer/shared/core/modules/git/git/services/git.service'
import { GitHubService } from '@deployer/shared/core/modules/git/github/services/github.service'

import {
    RuntimeDatabasePort,
    RuntimeDb,
} from '../../../../core/database/runtime-db'
import { SourceGitPort } from '../../providers.ports'
import { BitbucketCredentials } from '../bitbucket/services/bitbucket-credentials.service'
import { CustomSourceProvider } from '../custom/services/custom-source-provider.service'
import {
    GithubCredentials,
    type GithubCredentialsShape,
} from '../github/services/github-credentials.service'
import { GithubSourceProvider } from '../github/services/github-source-provider.service'
import { GiteaCredentials } from '../gitea/services/gitea-credentials.service'
import { GitlabCredentials } from '../gitlab/services/gitlab-credentials.service'
import {
    UploadBundleRegistry,
    type UploadBundleRecord,
    type UploadBundleRegistryShape,
} from '../upload/services/upload-bundle-registry.service'
import { UploadSourceProvider } from '../upload/services/upload-source-provider.service'

import type { CodeProviderRequirements } from './code-provider.interface'

/** The database these cases never read: an uninitialised handle, so an accidental read throws. */
const neverUsedDatabase = new GlobalDatabaseService.live()

const tempDir = (prefix: string): string => mkdtempSync(join(tmpdir(), prefix))

const SERVICE_ID = '00000000-0000-4000-8000-000000000001'

const trigger = (
    source: DeploymentTriggerInput['source']
): DeploymentTriggerInput => ({
    serviceId: SERVICE_ID,
    environment: 'production',
    source,
})

/**
 * Every provider method carries the union of what any provider may read, so a spec supplies the
 * whole set; a test that needs a real collaborator passes it as an override.
 */
const provideAll = <A, E>(
    effect: Effect.Effect<A, E, CodeProviderRequirements>,
    overrides: {
        sourceGit?: GitServiceShape
        githubCredentials?: GithubCredentialsShape
        uploadBundles?: UploadBundleRegistryShape
    } = {}
) =>
    effect.pipe(
        Effect.provideService(
            SourceGitPort,
            overrides.sourceGit ?? new GitService.live(tempDir('conf-git-'))
        ),
        Effect.provideService(
            GithubCredentials,
            overrides.githubCredentials ?? {
                forService: () => Effect.succeed(null),
            }
        ),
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
            overrides.uploadBundles ??
                new UploadBundleRegistry.live(tempDir('conf-uploads-'))
        )
    )

describe('Source provider conformance', () => {
    it('upload provider emits dockerfile runtime context with image when provided', async () => {
        const record: UploadBundleRecord = {
            uploadId: 'upload-1',
            uploadPath: '/tmp/uploads/upload-1-bundle.zip',
            fileName: 'bundle.zip',
            fileSize: 123,
            mimeType: 'application/zip',
            uploadedAt: '2024-01-01T00:00:00.000Z',
        }
        const bundles: UploadBundleRegistryShape = {
            register: () =>
                Effect.die(new Error('not used by this conformance case')),
            findByUploadId: () =>
                Effect.succeed<UploadBundleRecord | null>(record),
        }
        const upload = new UploadSourceProvider.live()

        const result = await Effect.runPromise(
            provideAll(
                upload.resolveSourceCheckout(
                    trigger({
                        sourceType: 'upload',
                        uploadId: 'upload-1',
                        fileName: 'bundle.zip',
                        fileSize: 123,
                        customData: {
                            uploadId: 'upload-1',
                            runtimeRunner: 'dockerfile',
                            containerImage: 'registry.local/upload:latest',
                            containerName: 'upload-ctr-1',
                        },
                    })
                ),
                { uploadBundles: bundles }
            )
        )

        expect(result).toMatchObject({
            provider: 'upload',
            uploadPath: '/tmp/uploads/upload-1-bundle.zip',
            // DEPLOY-002: the runner is resolved from the saved service, not the payload.
            containerImage: 'registry.local/upload:latest',
            containerName: 'upload-ctr-1',
        })
    })

    it('custom provider emits dockerfile runtime context with required image', async () => {
        const custom = new CustomSourceProvider.live()

        const result = await Effect.runPromise(
            provideAll(
                custom.resolveSourceCheckout(
                    trigger({
                        sourceType: 'custom',
                        customData: {
                            runtimeRunner: 'dockerfile',
                            containerImage: 'registry.local/custom:latest',
                            containerName: 'custom-ctr-1',
                        },
                    })
                )
            )
        )

        expect(result).toMatchObject({
            provider: 'custom',
            runtimeRunner: 'dockerfile',
            containerImage: 'registry.local/custom:latest',
            containerName: 'custom-ctr-1',
        })
    })

    it('github provider supports PR context fallback branch', async () => {
        const gitService = new GitService.live(tempDir('conformance-github-'))
        vi.spyOn(gitService, 'resolveDefaultBranch').mockReturnValue(
            Effect.succeed('main')
        )
        const github = new GithubSourceProvider.live()

        const result = await Effect.runPromise(
            provideAll(
                github.resolveSourceCheckout(
                    trigger({
                        sourceType: 'github',
                        repositoryUrl: 'https://github.com/acme/repo',
                        pullRequestNumber: 7,
                    })
                ),
                {
                    sourceGit: gitService,
                    githubCredentials: {
                        forService: () => Effect.succeed(null),
                    },
                }
            )
        )

        expect(result).toMatchObject({
            provider: 'github',
            repositoryUrl: 'https://github.com/acme/repo',
            branch: 'refs/pull/7/head',
            pullRequestNumber: 7,
        })
    })
})
