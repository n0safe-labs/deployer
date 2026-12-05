import { mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'

import { Effect } from 'effect'
import { describe, expect, it } from 'vitest'

import { GitHubService } from '@deployer/shared/core/modules/git/github/services/github.service'

import {
    RuntimeDatabasePort,
    RuntimeDb,
} from '../../../../core/database/runtime-db'
import { SourceGitPort } from '../../providers.ports'
import { BitbucketCredentials } from '../bitbucket/services/bitbucket-credentials.service'
import { BitbucketSourceProvider } from '../bitbucket/services/bitbucket-source-provider.service'
import { CustomSourceProvider } from '../custom/services/custom-source-provider.service'
import { GiteaCredentials } from '../gitea/services/gitea-credentials.service'
import { GiteaSourceProvider } from '../gitea/services/gitea-source-provider.service'
import { GithubCredentials } from '../github/services/github-credentials.service'
import { GithubSourceProvider } from '../github/services/github-source-provider.service'
import { GitlabCredentials } from '../gitlab/services/gitlab-credentials.service'
import { GitlabSourceProvider } from '../gitlab/services/gitlab-source-provider.service'
import { UploadBundleRegistry } from '../upload/services/upload-bundle-registry.service'
import { UploadSourceProvider } from '../upload/services/upload-source-provider.service'

import {
    CodeProviderRegistry,
    type CodeProviderRegistryRequirements,
} from './code-provider-registry.service'

describe('CodeProviderRegistry', () => {
    const registry = new CodeProviderRegistry.live()

    // A provider is yielded at dispatch time; every tag the union names is present so a spec does
    // not have to know which branch it exercises.
    const run = <A, E>(
        effect: Effect.Effect<A, E, CodeProviderRegistryRequirements>
    ) =>
        Effect.runPromise(
            effect.pipe(
                Effect.provideService(
                    GithubSourceProvider,
                    new GithubSourceProvider.live()
                ),
                Effect.provideService(
                    GitlabSourceProvider,
                    new GitlabSourceProvider.live()
                ),
                Effect.provideService(
                    GiteaSourceProvider,
                    new GiteaSourceProvider.live()
                ),
                Effect.provideService(
                    BitbucketSourceProvider,
                    new BitbucketSourceProvider.live()
                ),
                Effect.provideService(
                    UploadSourceProvider,
                    new UploadSourceProvider.live()
                ),
                Effect.provideService(
                    CustomSourceProvider,
                    new CustomSourceProvider.live()
                ),
                Effect.provideService(SourceGitPort, {} as never),
                Effect.provideService(BitbucketCredentials, {} as never),
                Effect.provideService(GithubCredentials, {} as never),
                Effect.provideService(GitlabCredentials, {} as never),
                Effect.provideService(GiteaCredentials, {} as never),
                Effect.provideService(GitHubService, {} as never),
                Effect.provideService(RuntimeDb, {} as never),
                Effect.provideService(RuntimeDatabasePort, {} as never),
                Effect.provideService(UploadBundleRegistry, {} as never)
            )
        )

    it('lists the registered types in dispatch order', async () => {
        expect(await Effect.runPromise(registry.listProviderTypes())).toEqual([
            'github',
            'gitlab',
            'gitea',
            'bitbucket',
            'upload',
            'custom',
        ])
    })

    it('resolves null for an unsupported source type', async () => {
        const result = await run(
            registry.resolveSourceCheckout({
                source: { sourceType: 'svn' },
            } as never)
        )
        expect(result).toBeNull()
    })

    it('dispatches to the provider of the source type', async () => {
        const result = await run(
            registry.resolveSourceCheckout({
                source: {
                    sourceType: 'custom',
                    customData: { containerImage: 'img:1' },
                },
            } as never)
        )
        expect(result).toMatchObject({
            provider: 'custom',
            containerImage: 'img:1',
        })
    })
})

describe('UploadBundleRegistry', () => {
    it('registers a record and finds it by id', async () => {
        const bundles = new UploadBundleRegistry.live(
            mkdtempSync(path.join(tmpdir(), 'deployer-registry-'))
        )
        const record = await Effect.runPromise(
            bundles.register({
                uploadId: 'u1',
                uploadPath: '/p',
                fileName: 'f.zip',
                fileSize: 1,
                mimeType: 'application/zip',
            })
        )
        expect(record.uploadedAt).toBeTypeOf('string')
        expect(await Effect.runPromise(bundles.findByUploadId('u1'))).toEqual(
            record
        )
        expect(await Effect.runPromise(bundles.findByUploadId('u2'))).toBeNull()
    })
})
