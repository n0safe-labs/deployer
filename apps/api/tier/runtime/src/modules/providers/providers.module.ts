import {
    createModuleContext,
    effectHostProvider,
    serviceLifecycle,
} from '@deployer/nest-effect'
import { GitHubModule } from '@deployer/shared/core/modules/git/github/github.module'
import { GitModule, GitService } from '@deployer/shared/core/modules/git/index'

import { RuntimeDatabaseModule } from '../../core/database/database.module'
import { RuntimeDb } from '../../core/database/runtime-db'

import { BITBUCKET_PROVIDERS } from './code/bitbucket/bitbucket.wiring'
import { BitbucketCredentials } from './code/bitbucket/services/bitbucket-credentials.service'
import { CustomSourceProvider } from './code/custom/services/custom-source-provider.service'
import { GiteaCredentials } from './code/gitea/services/gitea-credentials.service'
import { GiteaSourceProvider } from './code/gitea/services/gitea-source-provider.service'
import { GithubCredentials } from './code/github/services/github-credentials.service'
import { GithubSourceProvider } from './code/github/services/github-source-provider.service'
import { GitlabCredentials } from './code/gitlab/services/gitlab-credentials.service'
import { GitlabSourceProvider } from './code/gitlab/services/gitlab-source-provider.service'
import { CodeProviderRegistry } from './code/shared/code-provider-registry.service'
import { UploadBundleRegistry } from './code/upload/services/upload-bundle-registry.service'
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
 * ── WHY A REGISTRY OVER TAGS ────────────────────────────────────────────────────
 * The registry dispatches by `sourceType`, and each provider yields its collaborators when
 * a method runs. `REGISTERED_PROVIDERS` is the one place that names them, so a fifth
 * provider is one more entry there — no collection token, no `useFactory`.
 */
export class ProviderDomainsModule extends createModuleContext({
    imports: [GitModule, GitHubModule, RuntimeDatabaseModule],
    providers: [
        effectHostProvider(),
        { provide: SourceGitPort, useExisting: GitService },
        // The Effect view of the global database: yielded by the credential services when a
        // method runs. `RuntimeDatabasePort` itself is global (`RuntimeDatabaseModule`).
        { provide: RuntimeDb, useValue: RuntimeDb.live },
        { provide: GitlabCredentials, useClass: GitlabCredentials.live },
        { provide: GiteaCredentials, useClass: GiteaCredentials.live },
        { provide: GithubCredentials, useClass: GithubCredentials.live },
        ...BITBUCKET_PROVIDERS,
        { provide: GithubSourceProvider, useClass: GithubSourceProvider.live },
        { provide: GitlabSourceProvider, useClass: GitlabSourceProvider.live },
        { provide: GiteaSourceProvider, useClass: GiteaSourceProvider.live },
        { provide: UploadBundleRegistry, useClass: UploadBundleRegistry.live },
        { provide: UploadSourceProvider, useClass: UploadSourceProvider.live },
        { provide: CustomSourceProvider, useClass: CustomSourceProvider.live },
        { provide: CodeProviderRegistry, useClass: CodeProviderRegistry.live },
        // The registry declares its start (it logs what it registered); one generic runner binds it.
        serviceLifecycle(CodeProviderRegistry),
    ],
    exports: [
        // The deployment workers require `GitHubService` at run time; the module that
        // provides it is re-exported so the tag is visible to this module's consumers.
        GitHubModule,
        CodeProviderRegistry,
        UploadBundleRegistry,
        BitbucketCredentials,
        GitlabCredentials,
        GiteaCredentials,
        GithubCredentials,
    ],
}) {}
