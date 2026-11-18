import { CONTAINER_LINK_RESOLVER } from '@deployer/docker'
import { DockerEngine, type DockerEngineShape } from '@deployer/docker'
import {
    createModuleContext,
    effectHostProvider,
    EffectHost,
    serviceLifecycle,
    type EffectHostShape,
} from '@deployer/nest-effect'
import { ApprovalGuard } from '@deployer/shared/core/modules/approval/approval.guard'
import { ConfigurationCoreModule } from '@deployer/shared/core/modules/configuration/configuration-core.module'
import { RuntimeConfigurationAccessorService } from '@deployer/shared/core/modules/configuration/services/runtime-configuration-accessor.service'
import { DatabaseModule } from '@deployer/shared/core/modules/database/database.module'
import {
    GlobalDatabaseService,
    type GlobalDatabaseServiceShape,
} from '@deployer/shared/core/modules/database/services/global-database.service'
import { DeploymentCoreModule } from '@deployer/shared/core/modules/deployment/deployment-core.module'
import {
    DeploymentProviderBuilderRunnerStateMachineService,
    type DeploymentStateMachineShape,
} from '@deployer/shared/core/modules/deployment/services/deployment-provider-builder-runner-state-machine.service'
import { PreviewEnvOverlayService } from '@deployer/shared/core/modules/deployment/services/preview-env-overlay.service'
import { CoreDomainModule } from '@deployer/shared/core/modules/domain/domain.module'
import { DomainRoutingService } from '@deployer/shared/core/modules/domain/services/domain-routing.service'
import { CoreEgressModule } from '@deployer/shared/core/modules/egress/egress.module'
import { EgressService } from '@deployer/shared/core/modules/egress/egress.service'
import {
    CoreEventStreamPoolService,
    type CoreEventStreamPoolServiceShape,
} from '@deployer/shared/core/modules/events/base/index'
import { EventsModule } from '@deployer/shared/core/modules/events/events.module'
import { CoreEventSyncService } from '@deployer/shared/core/modules/events/index'
import { LocalEventOutboxRepository } from '@deployer/shared/core/modules/events/outbox/local-event-outbox.repository'
import { GitModule } from '@deployer/shared/core/modules/git/git/git.module'
import { GitService } from '@deployer/shared/core/modules/git/git/services/git.service'
import { ProjectCoreModule } from '@deployer/shared/core/modules/project/project-core.module'
import { ProjectAccessService } from '@deployer/shared/core/modules/project/services/project-access.service'
import {
    TraefikConfigRefresher,
    type TraefikConfigRefresherShape,
} from '@deployer/shared/core/modules/traefik/services/traefik-config-refresher.service'
import { TraefikCoreModule } from '@deployer/shared/core/modules/traefik/traefik.module'
import { SwarmCluster } from '@deployer/swarm'

import { RuntimeDb, runtimeDbOver } from '../../core/database/runtime-db'
import { CodeProviderRegistry } from '../providers/code/shared/code-provider-registry.service'
import { UploadBundleRegistry } from '../providers/code/upload/services/upload-bundle-registry.service'
import { ProviderDomainsModule } from '../providers/providers.module'
import { RunnersDomainModule } from '../runners/runners.module'
import { RuntimeRunnerRegistry } from '../runners/runtime-runner-registry.service'

import {
    BUILDER_STRATEGIES,
    BuilderRegistry,
} from './builders/builder-registry.service'
import {
    BuilderGitPort,
    BuilderStateMachinePort,
} from './builders/builders.ports'
import { DeploymentArtifactBuilder } from './builders/deployment-artifact-builder.service'
import { RegistryPublisher } from './builders/registry-publisher'
import { BuildpackFamilyBuilderStrategy } from './builders/strategies/buildpack-family-builder.strategy'
import { DockerComposeBuilderStrategy } from './builders/strategies/docker-compose-builder.strategy'
import { DockerfileBuilderStrategy } from './builders/strategies/dockerfile-builder.strategy'
import { PublishedBuilderStrategy } from './builders/strategies/published-builder.strategy'
import { NIXPACKS, PACK, RAILPACK } from './builders/strategies/toolchain'
import { DeploymentController } from './controllers/deployment.controller'
import {
    DeploymentLogsPort,
    DeploymentRepositoryPort,
    DeploymentStreamsPort,
    OrphanedDeploymentsPort,
    ProjectorOutboxPort,
    QueueDeploymentsPort,
} from './deployment.ports'
import { DeploymentEventService } from './events/deployment-event.service'
import { DeploymentReadModelProjectorService } from './events/deployment-read-model-projector.service'
import { DeploymentStreamOrchestratorService } from './mesh/services/deployment-stream-orchestrator.service'
import { DeploymentQueueEventService } from './queue/deployment-queue-event.service'
import { DeploymentQueueLifecycle } from './queue/deployment-queue-lifecycle.service'
import { DeploymentQueueReconciliation } from './queue/deployment-queue-reconciliation.service'
import { DeploymentQueueWorker } from './queue/deployment-queue.worker.service'
import { DeploymentQueueRepository } from './queue/repositories/deployment-queue.repository'
import { DeploymentRunRepository } from './repositories/deployment-run.repository'
import { DeploymentRepository } from './repositories/deployment.repository'
import { DeploymentContainerLinkService } from './services/container-link.service'
import {
    DEPLOYMENT_RETENTION,
    DeploymentRetentionService,
    startDeploymentRetention,
} from './services/deployment-retention.service'
import { DeploymentScaleService } from './services/deployment-scale.service'
import { PreviewTeardownService } from './services/preview-teardown.service'
import {
    ORPHAN_RECONCILIATION,
    OrphanReconciliationService,
    startOrphanReconciliation,
} from './services/orphan-reconciliation.service'
import {
    DeploymentExecutionWorkflow,
    makeDeploymentExecutionWorkflow,
} from './services/deployment-execution-workflow.service'
import {
    DeploymentService,
    makeDeploymentService,
} from './services/deployment.service'
import { StoragePolicyResolverRegistry } from './storage/policy/storage-policy-resolver-registry.service'
import { StorageProviderRegistry } from './storage/storage-provider-registry.service'
import { DeploymentStorageProvidersModule } from './storage/storage-providers.module'
import { ApiTriggerSource } from './triggers/api-trigger.source'
import { DeploymentEventTriggerService } from './triggers/deployment-event-trigger.service'
import { DeploymentTriggerRegistry } from './triggers/deployment-trigger-registry.service'
import {
    SystemDeploymentsPort,
    TriggerServiceLinkPort,
} from './triggers/deployment-trigger.ports'
import { GithubPushTriggerSource } from './triggers/github-push-trigger.source'

import type { BuilderStrategy } from './builders/base/builder-strategy.interface'
import type { Context } from 'effect'

export class DeploymentDomainModule extends createModuleContext({
    imports: [
        DatabaseModule,
        ConfigurationCoreModule,
        // ── WHY A @Global MODULE STILL HAS TO BE IMPORTED ───────────────────
        // `DeploymentService` injects `DomainRoutingService`, provided by
        // `CoreDomainModule`. Global only means "visible everywhere once
        // registered" — the module must still be imported ONCE. The monolith got
        // it transitively through `ProjectModule`, which this service does not
        // serve.
        //
        // Without it the boot fails naming `DomainRoutingService` and
        // `DeploymentDomainModule`, neither of which is the actual problem.
        CoreDomainModule,
        // Post-deploy external probe goes through the egress policy; this service does not
        // get CoreReachabilityModule, so it imports the egress module itself.
        CoreEgressModule,
        DeploymentCoreModule,
        ProjectCoreModule,
        ProviderDomainsModule,
        RunnersDomainModule,
        DeploymentStorageProvidersModule,
        GitModule,
        EventsModule,
        TraefikCoreModule,
        // D-6: NO Bull — the queue is the typed in-process lifecycle store +
        // this module's typed worker (DeploymentQueueWorker), driven by the
        // lifecycle's `jobQueued` Stream. No Redis/queue IO to configure.
    ],
    controllers: [DeploymentController],
    providers: [
        {
            provide: DeploymentRepository,
            useFactory: (database: GlobalDatabaseServiceShape) =>
                new DeploymentRepository(database),
            inject: [GlobalDatabaseService],
        },
        // The event buses are typed plain classes built over the shared stream pool.
        {
            provide: DeploymentEventService,
            useFactory: (pool?: CoreEventStreamPoolServiceShape) =>
                new DeploymentEventService(pool),
            inject: [{ token: CoreEventStreamPoolService, optional: true }],
        },
        {
            provide: DeploymentQueueEventService,
            useFactory: (pool?: CoreEventStreamPoolServiceShape) =>
                new DeploymentQueueEventService(pool),
            inject: [{ token: CoreEventStreamPoolService, optional: true }],
        },
        // The execution workflow and the deployment core are Effect services built over these ports. The core keeps
        // in-memory state, so it is built once (`useFactory`) and registers its event namespace in `onModuleInit`.
        {
            provide: DeploymentRepositoryPort,
            useExisting: DeploymentRepository,
        },
        {
            provide: DeploymentExecutionWorkflow,
            useFactory: (
                deploymentRepository: Context.Service.Shape<
                    typeof DeploymentRepositoryPort
                >,
                runtimeRunnerRegistry: Context.Service.Shape<
                    typeof RuntimeRunnerRegistry
                >,
                host: EffectHostShape,
                deploymentEventService: DeploymentEventService,
                domainRoutingService: Context.Service.Shape<
                    typeof DomainRoutingService
                >,
                egress: Context.Service.Shape<typeof EgressService>
            ) =>
                makeDeploymentExecutionWorkflow({
                    deploymentRepository,
                    runtimeRunnerRegistry,
                    host,
                    deploymentEventService,
                    domainRoutingService,
                    egress,
                }),
            inject: [
                DeploymentRepositoryPort,
                RuntimeRunnerRegistry,
                EffectHost,
                DeploymentEventService,
                DomainRoutingService,
                EgressService,
            ],
        },
        {
            provide: DeploymentRunRepository,
            useFactory: (database: GlobalDatabaseServiceShape) =>
                new DeploymentRunRepository.live(runtimeDbOver(database)),
            inject: [GlobalDatabaseService],
        },
        {
            provide: DeploymentService,
            useFactory: (
                deploymentRepository: Context.Service.Shape<
                    typeof DeploymentRepositoryPort
                >,
                deploymentEventService: DeploymentEventService,
                coreEventSyncService: Context.Service.Shape<
                    typeof CoreEventSyncService
                >,
                codeProviders: Context.Service.Shape<
                    typeof CodeProviderRegistry
                >,
                storageProviders: Context.Service.Shape<
                    typeof StorageProviderRegistry
                >,
                storagePolicies: Context.Service.Shape<
                    typeof StoragePolicyResolverRegistry
                >,
                workflow: Context.Service.Shape<
                    typeof DeploymentExecutionWorkflow
                >,
                queue: Context.Service.Shape<typeof DeploymentQueueLifecycle>,
                deploymentRuns: Context.Service.Shape<
                    typeof DeploymentRunRepository
                >,
                deploymentStateMachineService: DeploymentStateMachineShape,
                uploadBundles: Context.Service.Shape<
                    typeof UploadBundleRegistry
                >,
                projectAccessService: Context.Service.Shape<
                    typeof ProjectAccessService
                >,
                domainRoutingService: Context.Service.Shape<
                    typeof DomainRoutingService
                >,
                runtimeConfigurationAccessor: Context.Service.Shape<
                    typeof RuntimeConfigurationAccessorService
                >,
                ingressRefresher: TraefikConfigRefresherShape,
                host: EffectHostShape,
                approvalGuard: Context.Service.Shape<typeof ApprovalGuard>
            ) =>
                makeDeploymentService({
                    deploymentRepository,
                    deploymentEventService,
                    coreEventSyncService,
                    codeProviders,
                    storageProviders,
                    storagePolicies,
                    workflow,
                    queue,
                    deploymentRuns,
                    deploymentStateMachineService,
                    uploadBundles,
                    projectAccessService,
                    domainRoutingService,
                    runtimeConfigurationAccessor,
                    ingressRefresher,
                    host,
                    approvalGuard,
                }),
            inject: [
                DeploymentRepositoryPort,
                DeploymentEventService,
                CoreEventSyncService,
                CodeProviderRegistry,
                StorageProviderRegistry,
                StoragePolicyResolverRegistry,
                DeploymentExecutionWorkflow,
                DeploymentQueueLifecycle,
                DeploymentRunRepository,
                DeploymentProviderBuilderRunnerStateMachineService,
                UploadBundleRegistry,
                ProjectAccessService,
                DomainRoutingService,
                RuntimeConfigurationAccessorService,
                TraefikConfigRefresher,
                EffectHost,
                ApprovalGuard,
            ],
        },
        serviceLifecycle(DeploymentService),
        // What the queue, event and stream services need from the not-yet-migrated deployment core: ports bound
        // with `useExisting`, so migrating the core is a rebinding here.
        { provide: DeploymentLogsPort, useExisting: DeploymentRepository },
        { provide: OrphanedDeploymentsPort, useExisting: DeploymentRepository },
        { provide: QueueDeploymentsPort, useExisting: DeploymentService },
        { provide: DeploymentStreamsPort, useExisting: DeploymentService },
        {
            provide: ProjectorOutboxPort,
            useExisting: LocalEventOutboxRepository,
        },
        {
            provide: DeploymentReadModelProjectorService,
            useFactory: (
                outbox: Context.Service.Shape<typeof ProjectorOutboxPort>,
                logs: Context.Service.Shape<typeof DeploymentLogsPort>
            ) => new DeploymentReadModelProjectorService.live(outbox, logs),
            inject: [ProjectorOutboxPort, DeploymentLogsPort],
        },
        // The queue: durable store + typed events (`DeploymentQueueLifecycle`), the worker that executes jobs, and the
        // boot reconciliation. Each declares its own start/run/stop; `serviceLifecycle` binds them to the app's.
        {
            provide: DeploymentQueueLifecycle,
            useFactory: (
                database: GlobalDatabaseServiceShape,
                events: DeploymentQueueEventService
            ) =>
                new DeploymentQueueLifecycle.live(
                    new DeploymentQueueRepository.live(runtimeDbOver(database)),
                    events
                ),
            inject: [GlobalDatabaseService, DeploymentQueueEventService],
        },
        serviceLifecycle(DeploymentQueueLifecycle),
        {
            provide: DeploymentQueueWorker,
            useFactory: (
                deployments: Context.Service.Shape<typeof QueueDeploymentsPort>,
                lifecycle: Context.Service.Shape<
                    typeof DeploymentQueueLifecycle
                >,
                host: EffectHostShape
            ) => new DeploymentQueueWorker.live(deployments, lifecycle, host),
            inject: [
                QueueDeploymentsPort,
                DeploymentQueueLifecycle,
                EffectHost,
            ],
        },
        serviceLifecycle(DeploymentQueueWorker),
        {
            provide: DeploymentQueueReconciliation,
            useFactory: (
                deployments: Context.Service.Shape<
                    typeof OrphanedDeploymentsPort
                >,
                queue: Context.Service.Shape<typeof DeploymentQueueLifecycle>,
                swarm?: Context.Service.Shape<typeof SwarmCluster>
            ) =>
                new DeploymentQueueReconciliation.live(
                    deployments,
                    queue,
                    swarm
                ),
            inject: [
                OrphanedDeploymentsPort,
                DeploymentQueueLifecycle,
                { token: SwarmCluster, optional: true },
            ],
        },
        serviceLifecycle(DeploymentQueueReconciliation),
        {
            provide: DeploymentStreamOrchestratorService,
            useClass: DeploymentStreamOrchestratorService.live,
        },
        // The artifact builder reads these three through ports, yielded in the branch that needs them.
        { provide: BuilderGitPort, useExisting: GitService },
        {
            provide: BuilderStateMachinePort,
            useExisting: DeploymentProviderBuilderRunnerStateMachineService,
        },
        {
            provide: DeploymentArtifactBuilder,
            useClass: DeploymentArtifactBuilder.live,
        },
        // Builder strategies: one array under one token. A new builder is one class plus one entry in this
        // array; the registry and its callers stay untouched. Every strategy is wrapped by the publisher,
        // which seeds the build cache, pushes and records the digest — one place, every builder.
        {
            provide: BUILDER_STRATEGIES,
            useFactory: (
                engine: DockerEngineShape,
                repository: DeploymentRepository
            ): BuilderStrategy[] => {
                const publisher = new RegistryPublisher(engine, repository)
                const publish = (strategy: BuilderStrategy) =>
                    new PublishedBuilderStrategy(strategy, publisher)
                return [
                    publish(new DockerfileBuilderStrategy(engine)),
                    publish(new DockerComposeBuilderStrategy(engine)),
                    // The real toolchains: nixpacks/railpack/pack, each unavailable with a named
                    // reason when this node has not installed it (custom commands still work).
                    publish(
                        new BuildpackFamilyBuilderStrategy(
                            'nixpacks',
                            engine,
                            NIXPACKS
                        )
                    ),
                    publish(
                        new BuildpackFamilyBuilderStrategy(
                            'buildpack',
                            engine,
                            PACK
                        )
                    ),
                    publish(
                        new BuildpackFamilyBuilderStrategy(
                            'railpack',
                            engine,
                            RAILPACK
                        )
                    ),
                ]
            },
            inject: [DockerEngine, DeploymentRepository],
        },
        {
            provide: BuilderRegistry,
            useFactory: (strategies: readonly BuilderStrategy[]) =>
                new BuilderRegistry.live(strategies),
            inject: [BUILDER_STRATEGIES],
        },
        serviceLifecycle(BuilderRegistry),
        // Trigger sources: a new origin of deployments (a schedule, a registry webhook) is a class plus one entry here.
        // The registry is started and stopped by `serviceLifecycle`, which needs the Effect host.
        effectHostProvider(),
        {
            provide: DeploymentTriggerRegistry,
            useFactory: () =>
                new DeploymentTriggerRegistry.live([
                    new ApiTriggerSource(),
                    new GithubPushTriggerSource(),
                ]),
        },
        serviceLifecycle(DeploymentTriggerRegistry),
        { provide: TriggerServiceLinkPort, useExisting: DeploymentRepository },
        { provide: RuntimeDb, useValue: RuntimeDb.live },
        // One read of the `registries` rows serves the build (base images), the push, and every runner
        // (pull/apply). Fleet owns the table and the CRUD surface; the runtime consumes the same rows.
        { provide: SystemDeploymentsPort, useExisting: DeploymentService },
        {
            provide: DeploymentEventTriggerService,
            useClass: DeploymentEventTriggerService.live,
        },
        {
            provide: PreviewEnvOverlayService,
            useClass: PreviewEnvOverlayService.live,
        },
        {
            provide: DeploymentContainerLinkService,
            useValue: DeploymentContainerLinkService.live,
        },
        // DEPLOY-104: stop a retired preview's runner resource (idempotent).
        {
            provide: PreviewTeardownService,
            useClass: PreviewTeardownService.live,
        },
        // FEAT-034: manual replica scaling over the swarm service.
        {
            provide: DeploymentScaleService,
            useClass: DeploymentScaleService.live,
        },
        // FEAT-050 / FEAT-052: the two sweeps. Each is a service plus a fork
        // registration; `host.fork` owns interruption, so shutdown awaits it.
        {
            provide: DeploymentRetentionService,
            useClass: DeploymentRetentionService.live,
        },
        {
            provide: DEPLOYMENT_RETENTION,
            useFactory: startDeploymentRetention,
            inject: [EffectHost],
        },
        {
            provide: OrphanReconciliationService,
            useClass: OrphanReconciliationService.live,
        },
        {
            provide: ORPHAN_RECONCILIATION,
            useFactory: startOrphanReconciliation,
            inject: [EffectHost],
        },
        {
            provide: CONTAINER_LINK_RESOLVER,
            useExisting: DeploymentContainerLinkService,
        },
    ],
    exports: [
        DeploymentService,
        DeploymentRepository,
        DeploymentEventService,
        DeploymentReadModelProjectorService,
        PreviewEnvOverlayService,
    ],
}) {}
