/**
 * C06 — pull-request preview environments and their status checks.
 *
 * This module owns the preview vertical: the durable preview/status-check
 * stores, the lifecycle that turns a verified provider delivery into a preview
 * deployment (and a teardown), the status publisher, and the `deployment.status`
 * outbox consumer. The TTL sweep is the one-shot `preview-ttl-sweep` worker task.
 *
 * It imports the connection vertical (`GitProvidersModule`: store, client
 * registry, signature service) and the legacy preview provisioning the
 * runtime already understands (`ProvidersModule`). The GitHub App port is
 * re-provided here because `GitProviderClientRegistry.postStatus` mints a
 * GitHub installation token, and a module's request context only sees what its
 * imports EXPORT — `GitProvidersModule` uses the port but does not export it.
 *
 * Nothing here is production: a preview is deployed with the literal
 * `preview` environment, and a fork never gets a deployment at all.
 */
import { Effect } from 'effect'

import { createModuleContext } from '@deployer/nest-effect'
import {
    PlatformSecret,
    type PlatformSecretShape,
} from '@deployer/shared/core/modules/auth/orpc/secrets'
import { GlobalDatabaseModule } from '@deployer/shared/core/modules/database/global/global-database.module'
import {
    EventConsumerRegistry,
    type EventConsumerRegistryShape,
} from '@deployer/shared/core/modules/events/consumers/event-consumer-registry'
import { EventsModule } from '@deployer/shared/core/modules/events/events.module'
import { GitHubModule } from '@deployer/shared/core/modules/git/github/github.module'
import { GitHubService } from '@deployer/shared/core/modules/git/github/services/github.service'
import { CorePlatformIngressModule } from '@deployer/shared/core/modules/platform-ingress/platform-ingress.module'
import { PeerReads } from '@deployer/shared/core/modules/peer-reads/index'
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
import { GitHub, type GitHubShape } from '@/core/ports/github.port'
import { PublicAccessPoint } from '@/core/ports/public-access-point.port'
import { SystemActorClients } from '@/core/ports/system-actor-clients.port'
import { GitProvidersModule } from '@/modules/git-providers/git-providers.module'
import { GitProviderConnectionsStore } from '@/modules/git-providers/repositories/git-provider-connections.repository'
import {
    GitProviderClientRegistry,
    type GitProviderClientRegistryShape,
} from '@/modules/git-providers/services/git-provider-client/git-provider-client.registry'
import {
    PreviewEnvironmentStore,
    PreviewEnvironmentStoreImpl,
} from '@/modules/providers/code/github/repositories/preview-environment.repository'
import { DeploymentTriggerGateway } from '@/modules/providers/code/github/services/deployment-trigger/deployment-trigger.gateway'
import { FleetDomainRoutingService } from '@/modules/providers/code/domain-routing/fleet-domain-routing.service'
import { ProvidersModule } from '@/modules/providers/providers.module'

import { GitProviderWebhooksController } from './controllers/git-provider-webhooks.controller'
import { PreviewsController } from './controllers/previews.controller'
import {
    PreviewStatusChecksStore,
    type PreviewStatusChecksStoreShape,
} from './repositories/preview-status-checks.repository'
import {
    PullRequestPreviewsStore,
    PullRequestPreviewsStoreImpl,
    type PullRequestPreviewsStoreShape,
} from './repositories/pull-request-previews.repository'
import { PreviewLifecycleService } from './services/preview-lifecycle/preview-lifecycle.service'
import {
    registerPreviewStatusConsumer,
    PREVIEW_STATUS_CONSUMER_NAME,
} from './services/preview-status/preview-status.consumer'
import {
    PreviewStatusService,
    type PreviewStatusServiceShape,
} from './services/preview-status/preview-status.service'
import { PreviewTtlService } from './services/preview-ttl/preview-ttl.service'

import type { Context } from 'effect'

/** The outbox registration's DI token (one consumer, registered once). */
export const PREVIEW_STATUS_CONSUMER = Symbol('fleet:preview-status-consumer')

export class PreviewsModule extends createModuleContext({
    imports: [
        GlobalDatabaseModule,
        GitProvidersModule,
        // The legacy provisioning + trigger the PR previews run on.
        ProvidersModule,
        EventsModule,
        // Provisioning resolves the preview host from the domain mappings and
        // the DNS target from this node's public access point; both are ports
        // here, provided below over fleet-local contract-backed routing and core services.
        CoreReachabilityModule,
        CorePlatformIngressModule,
        TraefikCoreModule,
        // `GitProviderClientRegistry.postStatus` needs the GitHub App port;
        // the connection module uses it without exporting it.
        GitHubModule,
    ],
    controllers: [PreviewsController, GitProviderWebhooksController],
    providers: [
        { provide: FleetDb, useExisting: DatabasePort },
        { provide: GitHub, useExisting: GitHubService },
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
        {
            provide: PublicAccessPoint,
            useExisting: PublicAccessPointService,
        },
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
        { provide: SystemActorClients, useExisting: ServiceClients },
        {
            provide: DeploymentTriggerGateway,
            useClass: DeploymentTriggerGateway.live,
        },
        {
            provide: PullRequestPreviewsStore,
            useFactory: (
                services: ServiceClientRegistry,
                secrets: PlatformSecretShape
            ) =>
                new PullRequestPreviewsStoreImpl(
                    new PeerReads(services, secrets, 'svc-fleet')
                ),
            inject: [ServiceClients, PlatformSecret],
        },
        {
            provide: PreviewStatusChecksStore,
            useValue: PreviewStatusChecksStore.live,
        },
        { provide: PreviewStatusService, useClass: PreviewStatusService.live },
        {
            provide: PreviewLifecycleService,
            useClass: PreviewLifecycleService.live,
        },
        { provide: PreviewTtlService, useClass: PreviewTtlService.live },
        // The outbox consumer, registered at module construction exactly like
        // the runtime's `service-deletion` consumer. Delivery is durable and
        // retried, so a failure here is not lost.
        {
            provide: PREVIEW_STATUS_CONSUMER,
            useFactory: (
                consumers: EventConsumerRegistryShape,
                status: PreviewStatusServiceShape,
                previews: PullRequestPreviewsStoreShape,
                checks: PreviewStatusChecksStoreShape,
                connections: Context.Service.Shape<
                    typeof GitProviderConnectionsStore
                >,
                database: Context.Service.Shape<typeof FleetDb>,
                registry: GitProviderClientRegistryShape,
                gitHub: GitHubShape,
                databasePort: Context.Service.Shape<typeof DatabasePort>
            ) => {
                Effect.runSync(
                    registerPreviewStatusConsumer(
                        consumers,
                        status,
                        previews,
                        checks,
                        connections,
                        database,
                        registry,
                        gitHub,
                        databasePort
                    )
                )
                return { name: PREVIEW_STATUS_CONSUMER_NAME }
            },
            inject: [
                EventConsumerRegistry,
                PreviewStatusService,
                PullRequestPreviewsStore,
                PreviewStatusChecksStore,
                GitProviderConnectionsStore,
                FleetDb,
                GitProviderClientRegistry,
                GitHub,
                DatabasePort,
            ],
        },
    ],
    exports: [
        PreviewLifecycleService,
        PreviewStatusService,
        PreviewTtlService,
        PullRequestPreviewsStore,
        PreviewStatusChecksStore,
        // Collaborators `PreviewTtlService.sweepExpired` and the lifecycle yield at runtime.
        DeploymentTriggerGateway,
        DomainRouting,
        GitHub,
        PreviewEnvironmentStore,
        PublicAccessPoint,
        SystemActorClients,
        GitProvidersModule,
    ],
}) {}
