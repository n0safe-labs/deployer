/**
 * Providers Module — unified top-level module for ALL provider types.
 *
 * Structure:
 *   providers/
 *     base/          shared schema re-exports + source-provider contract (across ALL types)
 *     middleware/    webhook route guards (github challenge, ...), run first by the webhook handler
 *     code/          CODE providers (github, upload, custom, gitlab, docker-hub)
 *       shared/      code-provider.interface.ts (the contract every provider answers) + registry
 *       github/      controllers (github-account, github.webhooks) + services + repositories + events
 *       custom/      services/custom-source-provider.service.ts
 *       upload/      services/upload-source-provider.service.ts + upload-bundle-registry.service.ts
 *     dns/           DNS providers (cloudflare, route53, ...)
 *       cloudflare/  controllers/cloudflare.controller.ts + services/*
 *   shared/dns/      dns-provider.interface.ts + registry + controllers/dns-providers.controller.ts (generic CRUD, at src/shared/dns/)
 *     edge/          EDGE providers that need an account (the public lane's plugins)
 *       cloudflare-tunnel/  registers itself into the core EdgeProviderRegistry
 *                           (the account-free `direct` edge is built into core/modules/edge)
 */
import { Effect } from 'effect'

import {
    createModuleContext,
    EffectHost,
    type EffectHostShape,
} from '@deployer/nest-effect'
import {
    PlatformSecret,
    type PlatformSecretShape,
} from '@deployer/shared/core/modules/auth/orpc/secrets'
import { EnvModule, EnvService } from '@deployer/shared/config/env/env.module'
import { ConfigurationCoreModule } from '@deployer/shared/core/modules/configuration/configuration-core.module'
import { DatabaseModule } from '@deployer/shared/core/modules/database/database.module'
import { DeploymentCoreModule } from '@deployer/shared/core/modules/deployment/deployment-core.module'
import { PreviewCleanupPolicyService } from '@deployer/shared/core/modules/deployment/services/preview-cleanup-policy.service'
import { PreviewNamingService } from '@deployer/shared/core/modules/deployment/services/preview-naming.service'
import {
    EdgeProviderRegistry,
    type EdgeProviderRegistryShape,
} from '@deployer/shared/core/modules/edge/edge-provider.registry'
import { CoreEdgeModule } from '@deployer/shared/core/modules/edge/edge.module'
import {
    CoreEventStreamPoolService,
    type CoreEventStreamPoolServiceShape,
} from '@deployer/shared/core/modules/events/base/index'
import { EventsModule } from '@deployer/shared/core/modules/events/events.module'
import { GitHubModule } from '@deployer/shared/core/modules/git/github/github.module'
import { GithubDeploymentRulesRepository } from '@deployer/shared/core/modules/git/github/repositories/github-deployment-rules.repository'
import { GitHubService } from '@deployer/shared/core/modules/git/github/services/github.service'
import { GitModule, GitService } from '@deployer/shared/core/modules/git/index'
import { CorePlatformIngressModule } from '@deployer/shared/core/modules/platform-ingress/platform-ingress.module'
import { PeerReads } from '@deployer/shared/core/modules/peer-reads/index'
import { IngressLanesService } from '@deployer/shared/core/modules/platform-ingress/services/ingress-lanes/ingress-lanes.service'
import { CoreReachabilityModule } from '@deployer/shared/core/modules/reachability/core-reachability.module'
import { PublicAccessPointService } from '@deployer/shared/core/modules/reachability/services/public-access-point.service'
import { TraefikCoreModule } from '@deployer/shared/core/modules/traefik/traefik.module'
import {
    ServiceClients,
    type ServiceClientRegistry,
} from '@deployer/shared/server'

import { DatabasePort } from '@deployer/shared/core/modules/database/storage'
import { FleetDb } from '@/core/database/fleet-db'
import { DomainRouting } from '@/core/ports/domain-routing.port'
import { EdgeProviders } from '@/core/ports/edge-providers.port'
import { Git } from '@/core/ports/git.port'
import { GithubDeploymentRules } from '@/core/ports/github-deployment-rules.port'
import { GitHub } from '@/core/ports/github.port'
import { IngressLanes } from '@/core/ports/ingress-lanes.port'
import {
    PreviewCleanupPolicy,
    PreviewNaming,
} from '@/core/ports/preview-policy.port'
import { PublicAccessPoint } from '@/core/ports/public-access-point.port'
import { SystemActorClients } from '@/core/ports/system-actor-clients.port'

import {
    BITBUCKET_CONTROLLERS,
    BITBUCKET_PROVIDERS,
} from './code/bitbucket/bitbucket.wiring'
import { CustomSourceProviderService } from './code/custom/services/custom-source-provider.service'
import { GiteaAppsController } from './code/gitea/controllers/gitea-account.controller'
import { GiteaRepositoriesController } from './code/gitea/controllers/gitea-repositories.controller'
import { GiteaWebhooksController } from './code/gitea/controllers/gitea.webhooks.controller'
import {
    GiteaAppsStore,
    GiteaAppsStoreImpl,
} from './code/gitea/repositories/gitea-apps.repository'
import { GiteaApi } from './code/gitea/services/gitea-api/gitea-api.service'
import { GiteaPreviewReporter } from './code/gitea/services/gitea-preview-reporter/gitea-preview-reporter.service'
import { GiteaSourceProviderService } from './code/gitea/services/gitea-source-provider.service'
import { GiteaWebhookDispatchService } from './code/gitea/services/gitea-webhook-dispatch/gitea-webhook-dispatch.service'
import { GitHubAppsController } from './code/github/controllers/github-account.controller'
import { GithubDeploymentRulesController } from './code/github/controllers/github-deployment-rules.controller'
import { GithubDeploymentRulesInternalController } from './code/github/controllers/github-deployment-rules.internal.controller'
import { GithubWebhooksController } from './code/github/controllers/github.webhooks.controller'
import { PreviewController } from './code/github/controllers/preview.controller'
import {
    PreviewLifecycleEventService,
    PreviewLifecycleEventServiceImpl,
} from './code/github/events/preview-lifecycle-event.service'
import {
    GithubAppsStore,
    GithubAppsStoreImpl,
} from './code/github/repositories/github-apps.repository'
import {
    PreviewEnvironmentStore,
    PreviewEnvironmentStoreImpl,
} from './code/github/repositories/preview-environment.repository'
import { DeploymentTriggerGateway } from './code/github/services/deployment-trigger/deployment-trigger.gateway'
import { GithubDeploymentRuleService } from './code/github/services/github-deployment-rule/github-deployment-rule.service'
import { GithubPreviewReporter } from './code/github/services/github-preview-reporter.service'
import { GithubSourceProviderService } from './code/github/services/github-source-provider.service'
import { GithubWebhookDispatchService } from './code/github/services/github-webhook-dispatch/github-webhook-dispatch.service'
import { PreviewProvisioningService } from './code/github/services/preview-provisioning/preview-provisioning.service'
import { PreviewTtlCleanupService } from './code/github/services/preview-ttl-cleanup/preview-ttl-cleanup.service'
import { WebhookIdempotencyService } from './code/github/services/webhook-idempotency/webhook-idempotency.service'
import { GitlabAppsController } from './code/gitlab/controllers/gitlab-account.controller'
import { GitlabWebhooksController } from './code/gitlab/controllers/gitlab.webhooks.controller'
import {
    GitlabAppsStore,
    GitlabAppsStoreImpl,
} from './code/gitlab/repositories/gitlab-apps.repository'
import { GitlabPreviewReporter } from './code/gitlab/services/gitlab-preview-reporter/gitlab-preview-reporter.service'
import { GitlabSourceProviderService } from './code/gitlab/services/gitlab-source-provider.service'
import { GitlabWebhookDispatchService } from './code/gitlab/services/gitlab-webhook-dispatch/gitlab-webhook-dispatch.service'
import { CodeProviderRegistryService } from './code/shared/code-provider-registry.service'
import { FleetDomainRoutingService } from './code/domain-routing/fleet-domain-routing.service'
import { UploadBundleRegistryService } from './code/upload/services/upload-bundle-registry.service'
import { UploadSourceProviderService } from './code/upload/services/upload-source-provider.service'
import { CloudflareController } from './dns/cloudflare/controllers/cloudflare.controller'
import { CloudflareAppService } from './dns/cloudflare/services/cloudflare-app/cloudflare-app.service'
import { CloudflareDnsProviderService } from './dns/cloudflare/services/cloudflare-dns-provider/cloudflare-dns-provider.service'
import { CloudflareDomainService } from './dns/cloudflare/services/cloudflare-domain/cloudflare-domain.service'
import { CloudflareTunnelService } from './dns/cloudflare/services/cloudflare-tunnel/cloudflare-tunnel.service'
import { Route53DnsProviderService } from './dns/route53/services/route53-dns-provider.service'
import { DnsProvidersController } from '../../shared/dns/controllers/dns-providers.controller'
import { DnsProviderRegistryService } from '../../shared/dns/dns-provider-registry.service'
import { DnsProvidersStore } from '../../shared/dns/repositories/dns-providers.repository'
import { CloudflaredSettings } from './edge/cloudflare-tunnel/cloudflare-tunnel.edge-ports'
import {
    CloudflareTunnelEdge,
    edgeProviderOver,
} from './edge/cloudflare-tunnel/cloudflare-tunnel.edge-provider'
import { RegistriesController } from './registry/controllers/registries.controller'
import { RegistriesStore } from './registry/repositories/registries.repository'
import { RegistriesService } from './registry/services/registries.service'

// `GithubWebhookDispatchService` reads the `DomainRouting` port, provided
// fleet-locally from project's peer contract and fleet's Traefik tables.

// GitHub webhook / preview stack (absorbed from the former modules/github)

/** The DI token of the registered Cloudflare tunnel edge. */
const CLOUDFLARE_TUNNEL_EDGE_REGISTRATION = Symbol(
    'CLOUDFLARE_TUNNEL_EDGE_REGISTRATION'
)

export class ProvidersModule extends createModuleContext(
    {
        imports: [
            DatabaseModule,
            GitHubModule,
            GitModule,
            CoreReachabilityModule,
            DeploymentCoreModule,
            ConfigurationCoreModule,
            EventsModule,
            TraefikCoreModule,
            CoreEdgeModule,
            CorePlatformIngressModule,
            EnvModule,
        ],
        controllers: [
            GitHubAppsController,
            GitlabAppsController,
            GiteaAppsController,
            GiteaRepositoriesController,
            GithubWebhooksController,
            GitlabWebhooksController,
            GiteaWebhooksController,
            ...BITBUCKET_CONTROLLERS,
            GithubDeploymentRulesController,
            GithubDeploymentRulesInternalController,
            PreviewController,
            DnsProvidersController,
            CloudflareController,
            RegistriesController,
        ],
        providers: [
            // Code providers — Effect services; the registry dispatches over the four by source type.
            { provide: Git, useExisting: GitService },
            {
                provide: UploadBundleRegistryService,
                useValue: UploadBundleRegistryService.live,
            },
            {
                provide: GithubSourceProviderService,
                useClass: GithubSourceProviderService.live,
            },
            {
                provide: GitlabSourceProviderService,
                useClass: GitlabSourceProviderService.live,
            },
            {
                provide: GiteaSourceProviderService,
                useClass: GiteaSourceProviderService.live,
            },
            ...BITBUCKET_PROVIDERS,
            {
                provide: UploadSourceProviderService,
                useClass: UploadSourceProviderService.live,
            },
            {
                // `useClass`, not `useValue`: the container must hand the registry an INSTANCE.
                // With the class as the value, every method is undefined and a `custom` source
                // trigger fails with "is not a function".
                provide: CustomSourceProviderService,
                useClass: CustomSourceProviderService.live,
            },
            {
                provide: CodeProviderRegistryService,
                useClass: CodeProviderRegistryService.live,
            },
            // DNS providers — Effect services over the fleet database and two shared platform services.
            // Each is a class whose methods yield their collaborators, so Nest builds one instance.
            { provide: FleetDb, useExisting: DatabasePort },
            { provide: IngressLanes, useExisting: IngressLanesService },
            { provide: EdgeProviders, useExisting: EdgeProviderRegistry },
            { provide: DnsProvidersStore, useValue: DnsProvidersStore.live },
            // Container registries: encrypted credentials, resolved per image when a pull/push needs auth.
            { provide: RegistriesStore, useClass: RegistriesStore.live },
            {
                provide: RegistriesService,
                useClass: RegistriesService.live,
            },
            {
                provide: CloudflareAppService,
                useClass: CloudflareAppService.live,
            },
            {
                provide: CloudflareTunnelService,
                useClass: CloudflareTunnelService.live,
            },
            {
                // Zone ownership + subdomain delegation (and the marker that says the
                // delegation was created here). The edge provider refuses to create a
                // tunnel for a domain this account cannot host.
                provide: CloudflareDomainService,
                useClass: CloudflareDomainService.live,
            },
            {
                provide: CloudflareDnsProviderService,
                useClass: CloudflareDnsProviderService.live,
            },
            {
                // The second adapter: Route 53 over SigV4. Registered in the registry below,
                // not reached directly by controllers.
                provide: Route53DnsProviderService,
                useClass: Route53DnsProviderService.live,
            },
            // A second DNS provider is one more entry in the registry's `REGISTERED_PROVIDERS`, not a change here.
            {
                provide: DnsProviderRegistryService,
                useClass: DnsProviderRegistryService.live,
            },
            // The Cloudflare tunnel edge: an Effect service over the tunnel API, the edge state and the connector settings.
            {
                provide: CloudflareTunnelEdge,
                useClass: CloudflareTunnelEdge.live,
            },
            {
                provide: CloudflaredSettings,
                useFactory: (env: EnvService) =>
                    new CloudflaredSettings.live(env),
                inject: [EnvService],
            },
            {
                // Registered into the core registry when built (before any lifecycle hook): the shared plugin contract is
                // Promise-based, so this is where the Effect service is handed over through its one adapter.
                provide: CLOUDFLARE_TUNNEL_EDGE_REGISTRATION,
                useFactory: (
                    registry: EdgeProviderRegistryShape,
                    host: EffectHostShape
                ) => {
                    const provider = edgeProviderOver(host)
                    Effect.runSync(registry.register(provider)) // a duplicate id is a wiring mistake at boot
                    return provider
                },
                inject: [EdgeProviderRegistry, EffectHost],
            },
            // GitHub webhook / preview stack — stores and use cases are constants; the lifecycle bus is built over the stream pool.
            {
                provide: GithubAppsStore,
                useFactory: (
                    services: ServiceClientRegistry,
                    secrets: PlatformSecretShape
                ) =>
                    new GithubAppsStoreImpl(
                        new PeerReads(services, secrets, 'svc-fleet')
                    ),
                inject: [ServiceClients, PlatformSecret],
            },
            {
                provide: GitlabAppsStore,
                useFactory: (
                    services: ServiceClientRegistry,
                    secrets: PlatformSecretShape
                ) =>
                    new GitlabAppsStoreImpl(
                        new PeerReads(services, secrets, 'svc-fleet')
                    ),
                inject: [ServiceClients, PlatformSecret],
            },
            {
                provide: GiteaAppsStore,
                useFactory: (
                    services: ServiceClientRegistry,
                    secrets: PlatformSecretShape
                ) =>
                    new GiteaAppsStoreImpl(
                        new PeerReads(services, secrets, 'svc-fleet')
                    ),
                inject: [ServiceClients, PlatformSecret],
            },
            // The Gitea HTTP client: account validation and repository browsing.
            { provide: GiteaApi, useClass: GiteaApi.live },
            {
                provide: PreviewEnvironmentStore,
                useFactory: (
                    services: ServiceClientRegistry,
                    secrets: PlatformSecretShape
                ) =>
                    new PreviewEnvironmentStoreImpl(
                        new PeerReads(services, secrets, 'svc-fleet')
                    ),
                inject: [ServiceClients, PlatformSecret],
            },
            {
                provide: GithubDeploymentRules,
                useExisting: GithubDeploymentRulesRepository,
            },
            { provide: GitHub, useExisting: GitHubService },
            {
                provide: PublicAccessPoint,
                useExisting: PublicAccessPointService,
            },
            {
                provide: DomainRouting,
                useFactory: (
                    services: ServiceClientRegistry,
                    secrets: PlatformSecretShape
                ) =>
                    new FleetDomainRoutingService.live(
                        new PeerReads(services, secrets, 'svc-fleet')
                    ),
                inject: [ServiceClients, PlatformSecret],
            },
            { provide: PreviewNaming, useExisting: PreviewNamingService },
            {
                provide: PreviewCleanupPolicy,
                useExisting: PreviewCleanupPolicyService,
            },
            { provide: SystemActorClients, useExisting: ServiceClients },
            {
                provide: GithubDeploymentRuleService,
                useClass: GithubDeploymentRuleService.live,
            },
            {
                provide: GithubWebhookDispatchService,
                useClass: GithubWebhookDispatchService.live,
            },
            {
                provide: GitlabWebhookDispatchService,
                useClass: GitlabWebhookDispatchService.live,
            },
            {
                provide: GiteaWebhookDispatchService,
                useClass: GiteaWebhookDispatchService.live,
            },
            {
                provide: GithubPreviewReporter,
                useClass: GithubPreviewReporter.live,
            },
            {
                provide: GitlabPreviewReporter,
                useClass: GitlabPreviewReporter.live,
            },
            {
                provide: GiteaPreviewReporter,
                useClass: GiteaPreviewReporter.live,
            },
            {
                provide: DeploymentTriggerGateway,
                useClass: DeploymentTriggerGateway.live,
            },
            {
                provide: PreviewProvisioningService,
                useClass: PreviewProvisioningService.live,
            },
            {
                provide: PreviewTtlCleanupService,
                useClass: PreviewTtlCleanupService.live,
            },
            {
                provide: WebhookIdempotencyService,
                useClass: WebhookIdempotencyService.live,
            },
            {
                provide: PreviewLifecycleEventService,
                useFactory: (pool: CoreEventStreamPoolServiceShape) =>
                    new PreviewLifecycleEventServiceImpl(pool),
                inject: [CoreEventStreamPoolService],
            },
        ],
        exports: [
            CodeProviderRegistryService,
            UploadBundleRegistryService,
            GithubWebhookDispatchService,
            PreviewProvisioningService,
            PreviewLifecycleEventService,
            // Driven by the one-shot `preview-cleanup-sweep` / `preview-orphan-gc` worker tasks.
            PreviewTtlCleanupService,
            // Consumed by `ReachabilityModule`'s `IngressEdgeService` and `PlatformModule`'s
            // `PlatformManagedWebService`; a module's scoped request context sees only what its
            // imports export.
            DnsProviderRegistryService,
            CloudflareTunnelService,
            CloudflareDomainService,
            CloudflareAppService,
            CloudflareDnsProviderService,
            Route53DnsProviderService,
            DnsProvidersStore,
            RegistriesService,
            FleetDb,
            // The registries themselves: `ReachabilityController` and `PlatformManagedWebController` read them back.
            IngressLanes,
            EdgeProviders,
        ],
    },
    DatabasePort
) {}
