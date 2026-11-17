import {
    createModuleContext,
    effectHostProvider,
    serviceLifecycle,
} from '@deployer/nest-effect'
import type { GitServiceShape } from '@deployer/shared/core/modules/git/git/services/git.service'
import { GitModule, GitService } from '@deployer/shared/core/modules/git/index'

import { CustomSourceProvider } from './code/custom/services/custom-source-provider.service'
import { GithubSourceProvider } from './code/github/services/github-source-provider.service'
import { GitlabSourceProvider } from './code/gitlab/services/gitlab-source-provider.service'
import { CodeProviderRegistry } from './code/shared/code-provider-registry.service'
import {
    CODE_PROVIDERS,
    type CodeProviderShape,
} from './code/shared/code-provider.interface'
import {
    UploadBundleRegistry,
    type UploadBundleRegistryShape,
} from './code/upload/services/upload-bundle-registry.service'
import { UploadSourceProvider } from './code/upload/services/upload-source-provider.service'
import { SourceGitPort } from './providers.ports'

/**
 * The runtime's SOURCE providers.
 *
 * ── WHY THIS LIVES IN RUNTIME AND NOT IN FLEET ──────────────────────────────
 * These four providers answer one question — "given a deployment trigger, what do I
 * check out?" — and their vocabulary is the RUNTIME contract's (`DeploymentTriggerInput`,
 * `DeploymentSourceCheckoutContext`). Their only in-process caller is this service's
 * `DeploymentService`, mid-build. Nothing in fleet reads them: fleet's own GitHub stack
 * (`preview-provisioning`) resolves DNS and preview rows, not source checkouts.
 *
 * Keeping them in fleet made the deployment workflow reach ACROSS a service boundary on
 * every deploy, which is the coupling the split exists to remove. Fleet keeps the GitHub
 * *app* (installations, OAuth, webhooks) because that is fleet state; runtime keeps the
 * *source resolution* because that is build machinery.
 *
 * ── WHY STILL A COLLECTION UNDER ONE TOKEN ──────────────────────────────────────
 * The registry dispatches by `sourceType`, so the providers must reach it as a
 * COLLECTION. Collecting them under `CODE_PROVIDERS` is what lets a fifth
 * provider be added by listing it here, with no change to the registry or its callers.
 */
export class ProviderDomainsModule extends createModuleContext({
    imports: [GitModule],
    providers: [
        effectHostProvider(),
        { provide: SourceGitPort, useExisting: GitService },
        {
            provide: GithubSourceProvider,
            useFactory: (git: GitServiceShape) =>
                new GithubSourceProvider.live(git),
            inject: [SourceGitPort],
        },
        {
            provide: GitlabSourceProvider,
            useFactory: (git: GitServiceShape) =>
                new GitlabSourceProvider.live(git),
            inject: [SourceGitPort],
        },
        {
            provide: UploadBundleRegistry,
            useClass: UploadBundleRegistry.live,
        },
        {
            provide: UploadSourceProvider,
            useFactory: (bundles: UploadBundleRegistryShape) =>
                new UploadSourceProvider.live(bundles),
            inject: [UploadBundleRegistry],
        },
        { provide: CustomSourceProvider, useClass: CustomSourceProvider.live },
        {
            provide: CODE_PROVIDERS,
            useFactory: (
                github: CodeProviderShape,
                gitlab: CodeProviderShape,
                upload: CodeProviderShape,
                custom: CodeProviderShape
            ): readonly CodeProviderShape[] => [github, gitlab, upload, custom],
            inject: [
                GithubSourceProvider,
                GitlabSourceProvider,
                UploadSourceProvider,
                CustomSourceProvider,
            ],
        },
        {
            provide: CodeProviderRegistry,
            useFactory: (providers: readonly CodeProviderShape[]) =>
                new CodeProviderRegistry.live(providers),
            inject: [CODE_PROVIDERS],
        },
        // The registry declares its start (it logs what it registered); one generic runner binds it.
        serviceLifecycle(CodeProviderRegistry),
    ],
    exports: [CodeProviderRegistry, UploadBundleRegistry],
}) {}
