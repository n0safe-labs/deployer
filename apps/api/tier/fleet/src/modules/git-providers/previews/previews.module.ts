/**
 * C06 — pull-request preview environments and their status checks.
 *
 * This module owns the preview vertical: the durable preview/status-check
 * stores, the lifecycle that turns a verified provider delivery into a preview
 * deployment (and a teardown), the status publisher, the `deployment.status`
 * outbox consumer, and the TTL sweep.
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
import { Effect, Schedule } from 'effect'

import {
    createModuleContext,
    EffectHost,
    type EffectHostShape,
} from '@deployer/nest-effect'
import { GlobalDatabaseModule } from '@deployer/shared/core/modules/database/global/global-database.module'
import { DatabasePort } from '@deployer/shared/core/modules/database/storage'
import { CoreDomainModule } from '@deployer/shared/core/modules/domain/domain.module'
import { DomainRoutingService } from '@deployer/shared/core/modules/domain/services/domain-routing/domain-routing.service'
import {
    EventConsumerRegistry,
    type EventConsumerRegistryShape,
} from '@deployer/shared/core/modules/events/consumers/event-consumer-registry'
import { EventsModule } from '@deployer/shared/core/modules/events/events.module'
import { GitHubModule } from '@deployer/shared/core/modules/git/github/github.module'
import { GitHubService } from '@deployer/shared/core/modules/git/github/services/github.service'
import { CorePlatformIngressModule } from '@deployer/shared/core/modules/platform-ingress/platform-ingress.module'
import { CoreReachabilityModule } from '@deployer/shared/core/modules/reachability/core-reachability.module'
import { PublicAccessPointService } from '@deployer/shared/core/modules/reachability/services/public-access-point.service'
import { TraefikCoreModule } from '@deployer/shared/core/modules/traefik/traefik.module'
import { ServiceClient } from '@deployer/shared/server'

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
import { PreviewAdmissionGate } from '@/modules/previews/preview-admission.gate'
import { PreviewAdmissionService } from '@/modules/previews/preview-admission.service'
import { PreviewBindingService } from '@/modules/previews/preview-binding.service'
import { PreviewOperatorService } from '@/modules/previews/preview-operator.service'
import { PreviewPolicyResolver } from '@/modules/previews/preview-policy.service'
import { PreviewProtectionController } from '@/modules/previews/preview-protection.controller'
import { PreviewProtectionService } from '@/modules/previews/preview-protection.service'
import { PreviewEnvironmentStore } from '@/modules/providers/code/github/repositories/preview-environment.repository'
import { DeploymentTriggerGateway } from '@/modules/providers/code/github/services/deployment-trigger/deployment-trigger.gateway'
import { ProvidersModule } from '@/modules/providers/providers.module'

import { GitProviderWebhooksController } from './controllers/git-provider-webhooks.controller'
import { PreviewsController } from './controllers/previews.controller'
import {
    PreviewStatusChecksStore,
    type PreviewStatusChecksStoreShape,
} from './repositories/preview-status-checks.repository'
import {
    PullRequestPreviewsStore,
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
import {
    PREVIEW_TTL_SWEEP_LIMIT,
    PreviewTtlService,
} from './services/preview-ttl/preview-ttl.service'

import type { Context } from 'effect'

/** The outbox registration's DI token (one consumer, registered once). */
export const PREVIEW_STATUS_CONSUMER = Symbol('fleet:preview-status-consumer')

/** The TTL sweep's DI token: the provider owns the fiber and its shutdown. */
export const PREVIEW_TTL_SCHEDULER = Symbol('fleet:preview-ttl-scheduler')

/** Sweep every five minutes; the first tick is off the startup path. */
export const PREVIEW_TTL_SWEEP_INTERVAL_MS = 5 * 60 * 1000
const TTL_SWEEP_STARTUP_DELAY_MS = 10_000

/**
 * Fork the TTL sweep on the app's `EffectHost`. `Effect.repeat` runs the
 * program sequentially, so two sweeps cannot overlap; the module builds one
 * provider, so the sweep cannot start twice. The handle's shutdown hook
 * interrupts and awaits the fiber, exactly like `startPreviewTtlCleanup`.
 */
export function startPreviewTtlSweep(
    host: EffectHostShape,
    intervalMs: number = PREVIEW_TTL_SWEEP_INTERVAL_MS,
    limit: number = PREVIEW_TTL_SWEEP_LIMIT,
    initialDelayMs: number = TTL_SWEEP_STARTUP_DELAY_MS
) {
    const stop = host.fork(
        'fleet/preview-ttl-sweep',
        Effect.sleep(initialDelayMs).pipe(
            Effect.andThen(
                Effect.repeat(
                    Effect.gen(function* () {
                        const ttl = yield* PreviewTtlService
                        yield* ttl.sweepExpired(limit)
                    }),
                    Schedule.spaced(intervalMs)
                )
            )
        )
    )
    return {
        async onModuleDestroy(): Promise<void> {
            await stop()
        },
    }
}

export class PreviewsModule extends createModuleContext({
    imports: [
        GlobalDatabaseModule,
        GitProvidersModule,
        // The legacy provisioning + trigger the PR previews run on.
        ProvidersModule,
        EventsModule,
        // Provisioning resolves the preview host from the domain mappings and
        // the DNS target from this node's public access point; both are ports
        // here, provided below over their core services.
        CoreDomainModule,
        CoreReachabilityModule,
        CorePlatformIngressModule,
        TraefikCoreModule,
        // `GitProviderClientRegistry.postStatus` needs the GitHub App port;
        // the connection module uses it without exporting it.
        GitHubModule,
    ],
    controllers: [
        PreviewsController,
        GitProviderWebhooksController,
        PreviewProtectionController,
    ],
    providers: [
        { provide: FleetDb, useValue: FleetDb.live },
        { provide: GitHub, useExisting: GitHubService },
        { provide: DomainRouting, useExisting: DomainRoutingService },
        {
            provide: PublicAccessPoint,
            useExisting: PublicAccessPointService,
        },
        {
            provide: PreviewEnvironmentStore,
            useValue: PreviewEnvironmentStore.live,
        },
        { provide: SystemActorClients, useExisting: ServiceClient },
        {
            provide: DeploymentTriggerGateway,
            useClass: DeploymentTriggerGateway.live,
        },
        {
            provide: PullRequestPreviewsStore,
            useValue: PullRequestPreviewsStore.live,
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
        {
            provide: PreviewPolicyResolver,
            useValue: PreviewPolicyResolver.live,
        },
        {
            provide: PreviewProtectionService,
            useClass: PreviewProtectionService.live,
        },
        {
            provide: PreviewAdmissionService,
            useClass: PreviewAdmissionService.live,
        },
        {
            provide: PreviewAdmissionGate,
            useExisting: PreviewAdmissionService,
        },
        {
            provide: PreviewBindingService,
            useClass: PreviewBindingService.live,
        },
        {
            provide: PreviewOperatorService,
            useClass: PreviewOperatorService.live,
        },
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
        // Expired previews are destroyed by the same remove path an operator
        // and a PR close use; the sweep owns its own fiber.
        {
            provide: PREVIEW_TTL_SCHEDULER,
            useFactory: startPreviewTtlSweep,
            inject: [EffectHost],
        },
    ],
    exports: [
        PreviewLifecycleService,
        PreviewStatusService,
        PreviewTtlService,
        PullRequestPreviewsStore,
        PreviewStatusChecksStore,
    ],
}) {}
