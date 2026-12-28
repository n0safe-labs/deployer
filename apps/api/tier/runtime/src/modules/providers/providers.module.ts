import {
    createModuleContext,
    effectHostProvider,
    serviceLifecycle,
} from '@deployer/nest-effect'
import {
    PlatformSecret,
    type PlatformSecretShape,
} from '@deployer/shared/core/modules/auth/orpc/secrets'
import { DatabaseModule } from '@deployer/shared/core/modules/database/database.module'
import { DatabasePort } from '@deployer/shared/core/modules/database/storage'
import { GitModule, GitService } from '@deployer/shared/core/modules/git/index'
import { GitHubService } from '@deployer/shared/core/modules/git/github/services/github.service'
import { PeerReads } from '@deployer/shared/core/modules/peer-reads/index'
import {
    ServiceClients,
    type ServiceClientRegistry,
} from '@deployer/shared/server'

import { BITBUCKET_PROVIDERS } from './code/bitbucket/bitbucket.wiring'
import { BitbucketCredentials } from './code/bitbucket/services/bitbucket-credentials.service'
import { BitbucketSourceProvider } from './code/bitbucket/services/bitbucket-source-provider.service'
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
export class ProviderDomainsModule extends createModuleContext(
    {
        imports: [GitModule, DatabaseModule],
        providers: [
            effectHostProvider(),
            { provide: GitHubService, useClass: GitHubService.live },
            { provide: SourceGitPort, useExisting: GitService },
            // Credential services read peer rows through `PeerReads`; the
            // runtime-side providers own their Nest factories.
            {
                provide: GitlabCredentials,
                useFactory: (
                    services: ServiceClientRegistry,
                    secrets: PlatformSecretShape
                ) =>
                    new GitlabCredentials.live(
                        new PeerReads(services, secrets, 'svc-runtime')
                    ),
                inject: [ServiceClients, PlatformSecret],
            },
            {
                provide: GiteaCredentials,
                useFactory: (
                    services: ServiceClientRegistry,
                    secrets: PlatformSecretShape
                ) =>
                    new GiteaCredentials.live(
                        new PeerReads(services, secrets, 'svc-runtime')
                    ),
                inject: [ServiceClients, PlatformSecret],
            },
            {
                provide: GithubCredentials,
                useFactory: (
                    services: ServiceClientRegistry,
                    secrets: PlatformSecretShape
                ) =>
                    new GithubCredentials.live(
                        new PeerReads(services, secrets, 'svc-runtime')
                    ),
                inject: [ServiceClients, PlatformSecret],
            },
            ...BITBUCKET_PROVIDERS,
            {
                provide: GithubSourceProvider,
                useClass: GithubSourceProvider.live,
            },
            {
                provide: GitlabSourceProvider,
                useClass: GitlabSourceProvider.live,
            },
            {
                provide: GiteaSourceProvider,
                useClass: GiteaSourceProvider.live,
            },
            {
                provide: UploadBundleRegistry,
                useClass: UploadBundleRegistry.live,
            },
            {
                provide: UploadSourceProvider,
                useClass: UploadSourceProvider.live,
            },
            {
                provide: CustomSourceProvider,
                useClass: CustomSourceProvider.live,
            },
            {
                provide: CodeProviderRegistry,
                useClass: CodeProviderRegistry.live,
            },
            // The registry declares its start (it logs what it registered); one generic runner binds it.
            serviceLifecycle(CodeProviderRegistry),
        ],
        exports: [
            // The deployment workers require `GitHubService` at run time.
            GitHubService,
            CodeProviderRegistry,
            UploadBundleRegistry,
            BitbucketCredentials,
            GitlabCredentials,
            GiteaCredentials,
            GithubCredentials,
            SourceGitPort,
            GithubSourceProvider,
            GitlabSourceProvider,
            GiteaSourceProvider,
            BitbucketSourceProvider,
            UploadSourceProvider,
            CustomSourceProvider,
        ],
    },
    DatabasePort
) {}
