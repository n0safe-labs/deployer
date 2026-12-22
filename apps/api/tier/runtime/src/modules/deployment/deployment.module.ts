import { Effect, type Context } from 'effect'

import { DockerEngine, type DockerEngineShape } from '@deployer/docker'
import {
    createModuleContext,
    effectHostProvider,
    EffectHost,
    serviceLifecycle,
    type EffectHostShape,
} from '@deployer/nest-effect'
import { EnvModule, EnvService } from '@deployer/shared/config/env/env.module'
import { ApprovalGuard } from '@deployer/shared/core/modules/approval/approval.guard'
import {
    PlatformSecret,
    type PlatformSecretShape,
} from '@deployer/shared/core/modules/auth/orpc/secrets'
import { ConfigurationCoreModule } from '@deployer/shared/core/modules/configuration/configuration-core.module'
import { RuntimeConfigurationAccessorService } from '@deployer/shared/core/modules/configuration/services/runtime-configuration-accessor/runtime-configuration-accessor.service'
import { DatabaseModule } from '@deployer/shared/core/modules/database/database.module'
import {
    GlobalDatabaseService,
    type GlobalDatabaseServiceShape,
} from '@deployer/shared/core/modules/database/services/global-database.service'
import { DatabasePort } from '@deployer/shared/core/modules/database/storage'
import { DeploymentCoreModule } from '@deployer/shared/core/modules/deployment/deployment-core.module'
import {
    DeploymentProviderBuilderRunnerStateMachineService,
    type DeploymentStateMachineShape,
} from '@deployer/shared/core/modules/deployment/services/deployment-provider-builder-runner-state-machine.service'
import { PreviewEnvOverlayService } from '@deployer/shared/core/modules/deployment/services/preview-env-overlay.service'
import { CoreDomainModule } from '@deployer/shared/core/modules/domain/domain.module'
import { DomainRoutingService } from '@deployer/shared/core/modules/domain/services/domain-routing/domain-routing.service'
import { CoreEgressModule } from '@deployer/shared/core/modules/egress/egress.module'
import { EgressService } from '@deployer/shared/core/modules/egress/egress.service'
import {
    CoreEventStreamPoolService,
    type CoreEventStreamPoolServiceShape,
} from '@deployer/shared/core/modules/events/base/index'
import { EventConsumerRegistry } from '@deployer/shared/core/modules/events/consumers/event-consumer-registry'
import type { EventConsumerRegistryShape } from '@deployer/shared/core/modules/events/consumers/event-consumer-registry'
import { EventsModule } from '@deployer/shared/core/modules/events/events.module'
import { CoreEventSyncService } from '@deployer/shared/core/modules/events/index'
import {
    LocalEventOutboxRepository,
    type LocalEventOutboxRepositoryShape,
} from '@deployer/shared/core/modules/events/outbox/local-event-outbox.repository'
import { GitModule } from '@deployer/shared/core/modules/git/git.module'
import { GitService } from '@deployer/shared/core/modules/git/services/git.service'
// The release guard reads the SAME maintenance rows the notifications module owns.
// Importing the repository (not the notifications module) keeps the outbox consumer
// and digest worker from being registered a second time in this process.
import { NotificationControlRepository } from '@deployer/shared/core/modules/notifications/index'
import { OperatorWebhookNotifier } from '@deployer/shared/core/modules/notifications/operator-webhook/operator-webhook.notifier'
import type { OperatorWebhookNotifierShape } from '@deployer/shared/core/modules/notifications/operator-webhook/operator-webhook.notifier'
import { ProjectCoreModule } from '@deployer/shared/core/modules/project/project-core.module'
import { ProjectAccessService } from '@deployer/shared/core/modules/project/services/project-access.service'
import { TraefikRepository } from '@deployer/shared/core/modules/traefik/repositories/traefik.repository'
import type { TraefikRepositoryShape } from '@deployer/shared/core/modules/traefik/repositories/traefik.repository'
import {
    TraefikConfigRefresher,
    type TraefikConfigRefresherShape,
} from '@deployer/shared/core/modules/traefik/services/traefik-config-refresher/traefik-config-refresher.service'
import { TraefikCoreModule } from '@deployer/shared/core/modules/traefik/traefik.module'
import { ServiceClient, type ServiceClientShape } from '@deployer/shared/server'
import { SwarmCluster } from '@deployer/swarm'

import { BackupDestinationModule } from '../../core/backup/backup-destination.module'
import { BackupEncryptionModule } from '../../core/backup/backup-encryption.module'
import { RuntimeDatabaseModule } from '../../core/database/database.module'
import { RuntimeDb, runtimeDbOver } from '../../core/database/runtime-db'
import { BuildServersModule } from '../build-servers/build-servers.module'
import { DockerRepositoriesModule } from '../docker/repositories/docker-repositories.module'
import { DockerRepository } from '../docker/repositories/facade/docker.repository'
import { CodeProviderRegistry } from '../providers/code/shared/code-provider-registry.service'
import { UploadBundleRegistry } from '../providers/code/upload/services/upload-bundle-registry.service'
import { ProviderDomainsModule } from '../providers/providers.module'
import { RunnersDomainModule } from '../runners/runners.module'
import { RunnerEnvPort } from '../runners/runners.ports'
import { RuntimeRunnerRegistry } from '../runners/runtime-runner-registry.service'
import { ScheduleDeploymentTriggerSource } from '../schedules/schedule-deployment-trigger.source'

import { ProjectActivityClient } from './activity/project-activity.client'
import {
    BUILDER_STRATEGIES,
    BuilderRegistry,
} from './builders/builder-registry/builder-registry.service'
import {
    BuilderGitPort,
    BuilderStateMachinePort,
    BuildCacheProbePort,
} from './builders/builders.ports'
import { DeploymentArtifactBuilder } from './builders/deployment-artifact-builder/deployment-artifact-builder.service'
import { ImageSupplyChain } from './builders/image-supply-chain/image-supply-chain'
import { RegistryPublisher } from './builders/registry-publisher/registry-publisher'
import { BuildpackFamilyBuilderStrategy } from './builders/strategies/buildpack-family-builder.strategy'
import { DockerComposeBuilderStrategy } from './builders/strategies/docker-compose-builder/docker-compose-builder.strategy'
import { DockerfileBuilderStrategy } from './builders/strategies/dockerfile-builder.strategy'
import { PublishedBuilderStrategy } from './builders/strategies/published-builder.strategy'
import { StaticSiteBuilderStrategy } from './builders/strategies/static-site-builder/static-site-builder.strategy'
import {
    NIXPACKS,
    PACK,
    RAILPACK,
} from './builders/strategies/toolchain/toolchain'
import { DeploymentReleaseSetController } from './controllers/deployment-release-set.controller'
import { DeploymentWindowController } from './controllers/deployment-window.controller'
import { DeploymentController } from './controllers/deployment.controller'
import { LogDrainController } from './controllers/log-drain.controller'
import { PreviewGatewayController } from './controllers/preview-gateway.controller'
import { VolumeBackupController } from './controllers/volume-backup.controller'
import { DatabaseBranchModule } from './database/database-branch.module'
import { DeploymentEventService } from './events/deployment-event.service'
import { DeploymentReadModelProjectorService } from './events/deployment-read-model-projector.service'
import {
    registerServiceDeletionConsumer,
    SERVICE_DELETION_CONSUMER_NAME,
} from './events/service-deletion.consumer'
import { LogDrainDispatcher } from './log-drains/log-drain/log-drain.dispatcher'
import { LogDrainRepository } from './log-drains/log-drain/log-drain.repository'
import { LogDrainService } from './log-drains/log-drain/log-drain.service'
import { DeploymentStreamOrchestratorService } from './mesh/services/deployment-stream-orchestrator.service'
import {
    DeploymentImageScanPort,
    DeploymentLogsPort,
    DeploymentProbePort,
    DeploymentRepositoryPort,
    DeploymentStreamsPort,
    ImageAutoUpdateDeploymentsPort,
    OrphanedDeploymentsPort,
    ProjectorOutboxPort,
    QueueDeploymentsPort,
    ServiceVolumeAccessPort,
} from './ports/deployment.ports'
import { DeploymentJobLedger } from './queue/deployment-job-ledger/deployment-job-ledger'
import { DeploymentQueueWorker } from './queue/deployment-queue/deployment-queue.worker.service'
import { resolveProjectConcurrencyLimit } from './queue/deployment-queue-concurrency/deployment-queue-concurrency'
import { DeploymentQueueEventService } from './queue/deployment-queue-event.service'
import { DeploymentQueueLifecycle } from './queue/deployment-queue-lifecycle/deployment-queue-lifecycle.service'
import { DeploymentQueueReconciliation } from './queue/deployment-queue-reconciliation/deployment-queue-reconciliation.service'
import { DeploymentQueueRepository } from './queue/repositories/deployment-queue.repository'
import { DeploymentRunRepository } from './repositories/deployment-run.repository'
import { DeploymentRepository } from './repositories/deployment.repository'
import { DeploymentService } from './services/deployment/deployment.service'
import { DeploymentAutoscaler } from './services/deployment-autoscaler.service'
import { DeploymentCommand } from './services/deployment-command/deployment-command.service'
import { DeploymentExecutionWorkflow } from './services/deployment-execution-workflow/deployment-execution-workflow.service'
import { DeploymentImageAutoUpdate } from './services/deployment-image-auto-update/deployment-image-auto-update.service'
import { DeploymentPreviewService } from './services/deployment-preview.service'
import { DeploymentProbeService } from './services/deployment-probe/deployment-probe.service'
import { DeploymentRedeployStatusService } from './services/deployment-redeploy-status/deployment-redeploy-status.service'
import { DeploymentReleaseSetService } from './services/deployment-release-set/deployment-release-set.service'
import {
    DEPLOYMENT_RETENTION,
    DeploymentRetentionService,
    startDeploymentRetention,
} from './services/deployment-retention/deployment-retention.service'
import { DeploymentScalePreviewService } from './services/deployment-scale/deployment-scale-preview.service'
import { DeploymentScaleService } from './services/deployment-scale/deployment-scale.service'
import { DeploymentSettingsImpact } from './services/deployment-settings-impact.service'
import { DeploymentWindowService } from './services/deployment-window/deployment-window.service'
import {
    IMAGE_GARBAGE_COLLECTION,
    ImageGarbageCollectionService,
    startImageGarbageCollection,
} from './services/image-garbage-collection/image-garbage-collection.service'
import {
    ORPHAN_RECONCILIATION,
    OrphanReconciliationService,
    startOrphanReconciliation,
} from './services/orphan-reconciliation/orphan-reconciliation.service'
import { PreviewGatewayService } from './services/preview-gateway/preview-gateway.service'
import { PreviewIdleSweeper } from './services/preview-idle-sweeper/preview-idle-sweeper.service'
import { PreviewTeardownService } from './services/preview-teardown/preview-teardown.service'
import { RegistryImageDigest } from './services/registry-image-digest/registry-image-digest.service'
import { ReleaseGateModule } from './services/release-gate/release-gate.module'
import { KubernetesRuntimeDoorAdapter } from './services/runtime-door-provisioning/kubernetes-runtime-door.adapter'
import { NomadRuntimeDoorAdapter } from './services/runtime-door-provisioning/nomad-runtime-door.adapter'
import { RuntimeDoorProvisioningRepository } from './services/runtime-door-provisioning/runtime-door-provisioning.repository'
import { RuntimeDoorProvisioningService } from './services/runtime-door-provisioning/runtime-door-provisioning.service'
import { ServiceTeardownService } from './services/service-teardown.service'
import { TrafficShadowModule } from './services/traffic-shadow/traffic-shadow.module'
import {
    VolumeBackupScheduleScheduler,
    VolumeBackupScheduleService,
} from './services/volume-backup/volume-backup-schedule.service'
import { ServiceVolumeBackupScheduleStore } from './services/volume-backup/volume-backup-schedule.store'
import { VolumeBackupConfig } from './services/volume-backup/volume-backup.config'
import { VolumeBackupConfigPort } from './services/volume-backup/volume-backup.ports'
import { VolumeBackupService } from './services/volume-backup/volume-backup.service'
import { StorageBucketsModule } from './storage/buckets/storage-buckets.module'
import { StoragePolicyResolverRegistry } from './storage/policy/storage-policy-resolver-registry.service'
import { StorageProviderRegistry } from './storage/storage-provider-registry.service'
import { DeploymentStorageProvidersModule } from './storage/storage-providers.module'
import { ApiTriggerSource } from './triggers/api-trigger.source'
import { BitbucketPushTriggerSource } from './triggers/bitbucket-push-trigger/bitbucket-push-trigger.source'
import { DeployHookService } from './triggers/deploy-hook/deploy-hook.service'
import { DeployHookTriggerSource } from './triggers/deploy-hook-trigger.source'
import { DeploymentEventTriggerService } from './triggers/deployment-event-trigger/deployment-event-trigger.service'
import { DeploymentTriggerRegistry } from './triggers/deployment-trigger-registry/deployment-trigger-registry.service'
import {
    DeployHookLookupPort,
    SystemDeploymentsPort,
    TriggerServiceLinkPort,
} from './triggers/deployment-trigger.ports'
import { GiteaPushTriggerSource } from './triggers/gitea-push-trigger/gitea-push-trigger.source'
import { GithubPullRequestTriggerSource } from './triggers/github-pull-request-trigger.source'
import { GithubPushTriggerSource } from './triggers/github-push-trigger/github-push-trigger.source'
import { GitlabPushTriggerSource } from './triggers/gitlab-push-trigger/gitlab-push-trigger.source'
import { ReleaseTriggerSource } from './triggers/release-trigger/release-trigger.source'
import { DeploymentTriggerEventStore } from './triggers/trigger-event/trigger-event.store'

import type { BuilderStrategy } from './builders/base/builder-strategy.interface'

const SERVICE_DELETION_CONSUMER = Symbol('runtime/ServiceDeletionConsumer')

export class DeploymentDomainModule extends createModuleContext({
    imports: [
        DatabaseModule,
        RuntimeDatabaseModule,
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
        EnvModule,
        DeploymentStorageProvidersModule,
        // B06: managed object-storage buckets. The s3 storage provider resolves
        // its binding through this module's lookup port; the runtime fails closed
        // (no local-volume fallback) when a bucket is absent or not ready.
        StorageBucketsModule,
        // B06: managed-database branches. The service reuses the shipped
        // backup/PITR primitives and is exported for the preview provisioner.
        DatabaseBranchModule,
        BackupDestinationModule,
        BackupEncryptionModule,
        ReleaseGateModule,
        TrafficShadowModule,
        // Effect services are provided by the modules that own them; the runtime discovers them.
        GitModule,
        EventsModule,
        TraefikCoreModule,
        // FEAT-067: the deployment workflow calls the Docker image scanner through a port; the
        // repositories module owns the engine/scanner/cache wiring.
        DockerRepositoriesModule,
        // FEAT-044: the artifact builder asks where a dockerfile/static build runs.
        BuildServersModule,
        // D-6: NO Bull — the queue is the typed in-process lifecycle store +
        // this module's typed worker (DeploymentQueueWorker), driven by the
        // lifecycle's `jobQueued` Stream. No Redis/queue IO to configure.
    ],
    controllers: [
        // ROUTE ORDER: `/release-sets` is a literal sibling of `GET /deployments/:id`
        // (`findById`), so this controller must be registered before `DeploymentController`
        // or the param route captures the static one.
        DeploymentReleaseSetController,
        // ROUTE ORDER: `/window-summary` is also a literal sibling of `GET /deployments/:id`;
        // registered before `DeploymentController` so `:id` cannot capture it.
        DeploymentWindowController,
        DeploymentController,
        LogDrainController,
        PreviewGatewayController,
        VolumeBackupController,
    ],
    providers: [
        {
            provide: DeploymentSettingsImpact,
            useClass: DeploymentSettingsImpact.live,
        },
        // E09: the read-only release window behind the chart. No lifecycle — one
        // Effect per request, both reads issued together in the service.
        {
            provide: DeploymentWindowService,
            useClass: DeploymentWindowService.live,
        },
        // D05 §g: the project-tier activity door. The runtime stamps its
        // deployment facts (`deployment_started`/`deployment_finished` in
        // the repository, `release_created` in the release-set service) on
        // the project feed through this client — signed system actor, no
        // forged user. It captures the two global transports the app
        // already provides (`ServiceClientModule`, `PlatformSecret`)
        // exactly as `ApprovalGuard` does; the factories below thread it
        // into their constructors, whose parameters stay optional so a
        // repository built elsewhere records nothing rather than failing.
        {
            provide: ProjectActivityClient,
            useFactory: (
                services: ServiceClientShape,
                secrets: PlatformSecretShape
            ) => new ProjectActivityClient.live(services, secrets),
            inject: [ServiceClient, PlatformSecret],
        },
        {
            provide: DeploymentRepository,
            useFactory: (
                database: GlobalDatabaseServiceShape,
                logDrains: LogDrainDispatcher,
                activityClient: Context.Service.Shape<
                    typeof ProjectActivityClient
                >
            ) => new DeploymentRepository(database, logDrains, activityClient),
            inject: [
                GlobalDatabaseService,
                LogDrainDispatcher,
                ProjectActivityClient,
            ],
        },
        // Outbound log drains: the store, the bounded dispatcher and the admin surface.
        // The dispatcher is a plain Nest provider with start/stop hooks; the repository
        // above calls `record` only after a log row commits.
        {
            provide: LogDrainRepository,
            useFactory: (database: GlobalDatabaseServiceShape) =>
                new LogDrainRepository(database),
            inject: [GlobalDatabaseService],
        },
        {
            provide: LogDrainDispatcher,
            useFactory: (store: LogDrainRepository) =>
                new LogDrainDispatcher(store),
            inject: [LogDrainRepository],
        },
        {
            provide: LogDrainService,
            useFactory: (
                store: LogDrainRepository,
                dispatcher: LogDrainDispatcher
            ) => new LogDrainService.live(store, dispatcher),
            inject: [LogDrainRepository, LogDrainDispatcher],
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
        // FEAT-069: the image auto-updater queues through the normal deployment
        // trigger path and proves write access for a manual check.
        {
            provide: ImageAutoUpdateDeploymentsPort,
            useExisting: DeploymentService,
        },
        {
            provide: RegistryImageDigest,
            useClass: RegistryImageDigest.live,
        },
        {
            provide: DeploymentImageAutoUpdate,
            useClass: DeploymentImageAutoUpdate.live,
        },
        serviceLifecycle(DeploymentImageAutoUpdate),
        // FEAT-067: the workflow's image-scan port. It is bound to the Docker facade (which owns the
        // scanner, engine and persisted scan cache) instead of the Effect workflow importing Nest.
        {
            provide: DeploymentImageScanPort,
            useFactory: (
                docker: DockerRepository
            ): Context.Service.Shape<typeof DeploymentImageScanPort> => ({
                scanImage: async (image: string) => {
                    const scan = await docker.resolveImageSecurityScan(image)
                    const summary = scan.scanSummary
                    return {
                        vulnerabilities: scan.vulnerabilities,
                        scanSummary:
                            summary === undefined || summary === null
                                ? null
                                : {
                                      scannedAt: summary.scannedAt,
                                      totalFindings: summary.totalFindings,
                                      scanners: summary.scanners,
                                      cached: summary.cached,
                                  },
                    }
                },
            }),
            inject: [DockerRepository],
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
                egress: Context.Service.Shape<typeof EgressService>,
                deploymentCommand: Context.Service.Shape<
                    typeof DeploymentCommand
                >,
                imageScan: Context.Service.Shape<
                    typeof DeploymentImageScanPort
                >,
                operatorNotifier: OperatorWebhookNotifierShape
            ) =>
                new DeploymentExecutionWorkflow.live(
                    deploymentRepository,
                    runtimeRunnerRegistry,
                    host,
                    deploymentEventService,
                    domainRoutingService,
                    egress,
                    deploymentCommand,
                    imageScan,
                    operatorNotifier
                ),
            inject: [
                DeploymentRepositoryPort,
                RuntimeRunnerRegistry,
                EffectHost,
                DeploymentEventService,
                DomainRoutingService,
                EgressService,
                DeploymentCommand,
                DeploymentImageScanPort,
                OperatorWebhookNotifier,
            ],
        },
        // DEPLOY-054: the one-shot container executor for the release-phase commands.
        { provide: DeploymentCommand, useClass: DeploymentCommand.live },
        // The operator chat relay: env-configured, absent URL means disabled.
        {
            provide: OperatorWebhookNotifier,
            useFactory: (env: EnvService) =>
                new OperatorWebhookNotifier.live(
                    env.get('DEPLOYER_NOTIFY_WEBHOOK_URL') ?? null,
                    env.get('DEPLOYER_NOTIFY_WEBHOOK_SECRET') ?? null
                ),
            inject: [EnvService],
        },
        // The command container joins the workload's network, and that default (the platform
        // overlay) is resolved from the same env the docker runner reads.
        { provide: RunnerEnvPort, useExisting: EnvService },
        {
            provide: DeploymentRunRepository,
            useClass: DeploymentRunRepository.live,
        },
        // The release guard's maintenance half. The repository is the notifications
        // module's own store definition, built here over the platform database: the
        // deployment module owns no maintenance rows and edits none.
        {
            provide: NotificationControlRepository,
            useFactory: (database: GlobalDatabaseServiceShape) =>
                new NotificationControlRepository.live(database),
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
                previewEnvOverlay: Context.Service.Shape<
                    typeof PreviewEnvOverlayService
                >,
                ingressRefresher: TraefikConfigRefresherShape,
                host: EffectHostShape,
                approvalGuard: Context.Service.Shape<typeof ApprovalGuard>,
                approvalOutbox: LocalEventOutboxRepositoryShape,
                maintenanceWindows: Context.Service.Shape<
                    typeof NotificationControlRepository
                >
            ) =>
                new DeploymentService.live(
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
                    previewEnvOverlay,
                    ingressRefresher,
                    host,
                    approvalGuard,
                    approvalOutbox,
                    maintenanceWindows
                ),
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
                PreviewEnvOverlayService,
                TraefikConfigRefresher,
                EffectHost,
                ApprovalGuard,
                LocalEventOutboxRepository,
                NotificationControlRepository,
            ],
        },
        serviceLifecycle(DeploymentService),
        // Multi-service release sets: one call, one project, dependency-ordered waves. The wrapper
        // run row is the set's identity; the per-member deployments are the existing cascade's.
        {
            provide: DeploymentReleaseSetService,
            useFactory: (
                deployments: Context.Service.Shape<typeof DeploymentService>,
                deploymentRepository: DeploymentRepository,
                deploymentRuns: Context.Service.Shape<
                    typeof DeploymentRunRepository
                >,
                host: EffectHostShape,
                activityClient: Context.Service.Shape<
                    typeof ProjectActivityClient
                >
            ) =>
                new DeploymentReleaseSetService.live(
                    deployments,
                    deploymentRepository,
                    deploymentRuns,
                    host,
                    activityClient
                ),
            inject: [
                DeploymentService,
                DeploymentRepository,
                DeploymentRunRepository,
                EffectHost,
                ProjectActivityClient,
            ],
        },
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
                events: DeploymentQueueEventService,
                deployments: DeploymentRepository
            ) =>
                new DeploymentQueueLifecycle.live(
                    new DeploymentQueueRepository.live(runtimeDbOver(database)),
                    events,
                    {
                        // C02: the per-claim attempt ledger, beside the claim queue
                        // and over the same runtime handle. The lifecycle records
                        // every claim here before it announces the job.
                        jobLedger: new DeploymentJobLedger.live(
                            runtimeDbOver(database)
                        ),
                        // The saved project setting wins over the env default. A project
                        // without a service id (or an unreadable seed) falls back to the
                        // same env/default the gate would otherwise use.
                        projectLimit: ({ serviceId }) => {
                            const fallback =
                                resolveProjectConcurrencyLimit(undefined)
                            if (serviceId === undefined) {
                                return Effect.succeed(fallback)
                            }
                            return Effect.tryPromise(() =>
                                deployments.getRuntimeConfigurationSeed(
                                    serviceId
                                )
                            ).pipe(
                                Effect.map((seed) => {
                                    const planLimit =
                                        seed?.plan?.entitlements.concurrency
                                    const resolved =
                                        resolveProjectConcurrencyLimit(
                                            seed?.projectSettings,
                                            process.env,
                                            planLimit
                                        )
                                    return planLimit === undefined
                                        ? resolved
                                        : Math.min(resolved, planLimit)
                                }),
                                Effect.catchCause(() =>
                                    Effect.succeed(fallback)
                                )
                            )
                        },
                    }
                ),
            inject: [
                GlobalDatabaseService,
                DeploymentQueueEventService,
                DeploymentRepository,
            ],
        },
        serviceLifecycle(DeploymentQueueLifecycle),
        {
            provide: DeploymentQueueWorker,
            useFactory: (
                deployments: Context.Service.Shape<typeof QueueDeploymentsPort>,
                lifecycle: Context.Service.Shape<
                    typeof DeploymentQueueLifecycle
                >,
                host: EffectHostShape,
                events: DeploymentEventService
            ) =>
                new DeploymentQueueWorker.live(
                    deployments,
                    lifecycle,
                    host,
                    events
                ),
            inject: [
                QueueDeploymentsPort,
                DeploymentQueueLifecycle,
                EffectHost,
                DeploymentEventService,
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
                swarm: Context.Service.Shape<typeof SwarmCluster> | undefined,
                git: Context.Service.Shape<typeof GitService>
            ) =>
                new DeploymentQueueReconciliation.live(
                    deployments,
                    queue,
                    swarm,
                    git
                ),
            inject: [
                OrphanedDeploymentsPort,
                DeploymentQueueLifecycle,
                { token: SwarmCluster, optional: true },
                GitService,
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
        // DEPLOY-050: whether a commit's image is already on this node, answered by the engine without
        // widening the builder's requirement channel to the whole engine.
        {
            provide: BuildCacheProbePort,
            useFactory: (engine: DockerEngineShape) => ({
                exists: (image: string) => engine.images.exists(image),
            }),
            inject: [DockerEngine],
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
                const publisher = new RegistryPublisher(
                    engine,
                    repository,
                    undefined,
                    new ImageSupplyChain(engine)
                )
                const publish = (strategy: BuilderStrategy) =>
                    new PublishedBuilderStrategy(strategy, publisher)
                return [
                    publish(new DockerfileBuilderStrategy(engine)),
                    publish(new DockerComposeBuilderStrategy(engine)),
                    publish(new StaticSiteBuilderStrategy(engine)),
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
                    // DEPLOY-103: fleet relays `pull_request`; without this source the event has
                    // no owner and a PR preview never builds the PR's code.
                    new GithubPullRequestTriggerSource(),
                    // GitLab deliveries are relayed by fleet with the same envelope; this source
                    // applies the same branch/watch-path/auto-deploy policy to a GitLab push.
                    new GitlabPushTriggerSource(),
                    // A GitHub/GitLab release is a deliberate tag publication; one
                    // source owns both payloads and gates the tag/release name.
                    new ReleaseTriggerSource(),
                    // Gitea pushes use the GitHub-compatible payload and the same policy.
                    new GiteaPushTriggerSource(),
                    // Bitbucket repo:push deliveries use the same policy with Bitbucket's payload shape.
                    new BitbucketPushTriggerSource(),
                    // DEPLOY-081: a tokenised call from CI. The token is verified in
                    // `DeployHookService` before this source is asked.
                    new DeployHookTriggerSource(),
                    // Cron/once releases: the scheduler claims a due slot and dispatches
                    // it as a system deployment with a `schedule:<id>` actor.
                    new ScheduleDeploymentTriggerSource(),
                ]),
        },
        serviceLifecycle(DeploymentTriggerRegistry),
        { provide: TriggerServiceLinkPort, useExisting: DeploymentRepository },
        { provide: DeployHookLookupPort, useExisting: DeploymentRepository },
        { provide: DeployHookService, useClass: DeployHookService.live },
        { provide: RuntimeDb, useValue: RuntimeDb.live },
        // One read of the `registries` rows serves the build (base images), the push, and every runner
        // (pull/apply). Fleet owns the table and the CRUD surface; the runtime consumes the same rows.
        { provide: SystemDeploymentsPort, useExisting: DeploymentService },
        {
            provide: DeploymentEventTriggerService,
            useClass: DeploymentEventTriggerService.live,
        },
        {
            provide: DeploymentTriggerEventStore,
            useClass: DeploymentTriggerEventStore.live,
        },
        {
            provide: PreviewEnvOverlayService,
            useClass: PreviewEnvOverlayService.live,
        },
        // DEPLOY-104: stop a retired preview's runner resource (idempotent).
        {
            provide: PreviewTeardownService,
            useClass: PreviewTeardownService.live,
        },
        // H02/I01: K8s/Nomad runtime-door provisioning, persisted resources and
        // operation ledger; the workflow/delete lifecycle bridges into it for
        // Kubernetes/Nomad deployments only.
        {
            provide: RuntimeDoorProvisioningRepository,
            useClass: RuntimeDoorProvisioningRepository.live,
        },
        {
            provide: KubernetesRuntimeDoorAdapter,
            useClass: KubernetesRuntimeDoorAdapter.live,
        },
        {
            provide: NomadRuntimeDoorAdapter,
            useClass: NomadRuntimeDoorAdapter.live,
        },
        {
            provide: RuntimeDoorProvisioningService,
            useClass: RuntimeDoorProvisioningService.live,
        },
        // DEPLOY-079: the DEPLOY side of a delete. The handler is registered at
        // module construction (like the audit consumer) because the outbox
        // dispatcher starts its fiber afterwards; delivery is durable and
        // retried, so a failure here does not lose the deletion.
        {
            provide: ServiceTeardownService,
            useClass: ServiceTeardownService.live,
        },
        // Local named-volume backups. The access port is bound to the deployment
        // service so the backup service can prove project membership without
        // widening its requirement channel to the whole deployment core.
        {
            provide: ServiceVolumeAccessPort,
            useExisting: DeploymentService,
        },
        {
            provide: VolumeBackupConfigPort,
            useFactory: (env: EnvService) => new VolumeBackupConfig(env),
            inject: [EnvService],
        },
        {
            provide: VolumeBackupService,
            useClass: VolumeBackupService.live,
        },
        {
            provide: ServiceVolumeBackupScheduleStore,
            useValue: ServiceVolumeBackupScheduleStore.live,
        },
        {
            provide: VolumeBackupScheduleService,
            useValue: VolumeBackupScheduleService.live,
        },
        {
            provide: VolumeBackupScheduleScheduler,
            useValue: VolumeBackupScheduleScheduler.live,
        },
        serviceLifecycle(VolumeBackupScheduleScheduler),
        {
            provide: SERVICE_DELETION_CONSUMER,
            useFactory: (
                consumers: EventConsumerRegistryShape,
                teardown: Context.Service.Shape<typeof ServiceTeardownService>,
                docker: DockerEngineShape,
                traefik: TraefikRepositoryShape,
                database: Context.Service.Shape<typeof DatabasePort>
            ) => {
                Effect.runSync(
                    registerServiceDeletionConsumer(
                        consumers,
                        teardown,
                        docker,
                        traefik,
                        database
                    )
                )
                return { name: SERVICE_DELETION_CONSUMER_NAME }
            },
            inject: [
                EventConsumerRegistry,
                ServiceTeardownService,
                DockerEngine,
                TraefikRepository,
                DatabasePort,
            ],
        },
        // FEAT-034: manual replica scaling over the swarm service.
        {
            provide: DeploymentScaleService,
            useClass: DeploymentScaleService.live,
        },
        {
            provide: DeploymentScalePreviewService,
            useClass: DeploymentScalePreviewService.live,
        },
        {
            provide: DeploymentPreviewService,
            useClass: DeploymentPreviewService.live,
        },
        {
            provide: PreviewGatewayService,
            useClass: PreviewGatewayService.live,
        },
        {
            provide: PreviewIdleSweeper,
            useClass: PreviewIdleSweeper.live,
        },
        serviceLifecycle(PreviewIdleSweeper),
        // Horizontal autoscaling: samples running swarm tasks and moves the
        // desired count within the saved service policy. It reports every
        // non-swarm runner as unsupported instead of pretending to act.
        {
            provide: DeploymentAutoscaler,
            useClass: DeploymentAutoscaler.live,
        },
        serviceLifecycle(DeploymentAutoscaler),
        // `36 §4.5`: the server-side health re-probe. Yields its port and the egress
        // policy per call, so it needs no constructor wiring.
        {
            provide: DeploymentProbeService,
            useClass: DeploymentProbeService.live,
        },
        {
            provide: DeploymentProbePort,
            useExisting: DeploymentRepository,
        },
        // PROJ-030: the saved config/env versus the deployment in force.
        {
            provide: DeploymentRedeployStatusService,
            useClass: DeploymentRedeployStatusService.live,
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
        // DEPLOY-052: image GC (keep N images per service, pinned by manifests).
        {
            provide: ImageGarbageCollectionService,
            useClass: ImageGarbageCollectionService.live,
        },
        {
            provide: IMAGE_GARBAGE_COLLECTION,
            useFactory: startImageGarbageCollection,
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
    ],
    exports: [
        DeploymentScalePreviewService,
        DeploymentService,
        DeploymentRepository,
        DeploymentEventService,
        DeploymentReadModelProjectorService,
        PreviewEnvOverlayService,
        LogDrainDispatcher,
    ],
}) {}
