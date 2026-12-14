import {
    createModuleContext,
    EffectHost,
    effectHostProvider,
    EnvironmentScope,
    ProjectScope,
} from '@deployer/nest-effect'
import { ApprovalGuard } from '@deployer/shared/core/modules/approval/approval.guard'
import {
    PlatformSecret,
    type PlatformSecretShape,
} from '@deployer/shared/core/modules/auth/orpc/secrets'
import { ConfigurationCoreModule } from '@deployer/shared/core/modules/configuration/configuration-core.module'
import { RuntimeConfigurationAccessorService } from '@deployer/shared/core/modules/configuration/services/runtime-configuration-accessor/runtime-configuration-accessor.service'
import { DatabaseModule } from '@deployer/shared/core/modules/database/database.module'
import { CoreDomainModule } from '@deployer/shared/core/modules/domain/domain.module'
import {
    CoreEventStreamPoolService,
    type CoreEventStreamPoolServiceShape,
} from '@deployer/shared/core/modules/events/base/index'
import { EventsModule } from '@deployer/shared/core/modules/events/events.module'
import { CoreEventSyncService } from '@deployer/shared/core/modules/events/services/core-event-sync.service'
import { GitHubModule } from '@deployer/shared/core/modules/git/github/github.module'
import { ServiceClient, type ServiceClientShape } from '@deployer/shared/server'

import { ConfigHistoryModule } from '@/modules/config-history/config-history.module'
import { GroupAccessController } from '@/modules/group/controllers/group-access.controller'
import { GroupDomainModule } from '@/modules/group/group.module'
import { GroupAccessService } from '@/modules/group/services/group-access.service'
import { DnsProviderGateway } from '@/modules/network/dns-provider.gateway'
import { ServiceStore } from '@/modules/service/repositories/service.repository'
import { PreviewTopologyService } from '@/modules/service/services/preview-topology/preview-topology.service'

import {
    EnvironmentScopeLive,
    ProjectScopeLive,
} from '@project/core/access/scope-resolvers'
import {
    DatabasePort,
    type DatabaseShape,
} from '@deployer/shared/core/modules/database/storage'
import { ProjectDb } from '@project/core/database/project-db'
import { CoreEventSync } from '@project/core/ports/core-event-sync.port'
import { DnsProvider } from '@project/core/ports/dns-provider.port'
import { RuntimeConfigurationAccessor } from '@project/core/ports/runtime-configuration-accessor.port'

import { EnvironmentCloneController } from './controllers/environment-clone.controller'
import { EnvironmentMatrixController } from './controllers/environment-matrix.controller'
import { EnvironmentPauseController } from './controllers/environment-pause.controller'
import { ProjectController } from './controllers/project.controller'
import { DeploymentRuleStore } from './repositories/deployment-rule.repository'
import { EnvironmentVariableStore } from './repositories/environment-variable.repository'
import { ProjectStore } from './repositories/project.repository'
import { VariableGroupStore } from './repositories/variable-group.repository'
import { WebhookStore } from './repositories/webhook.repository'
import { DeploymentRuleService } from './services/deployment-rule/deployment-rule.service'
import { EnvironmentCloneSecretReferenceRepository } from './services/environment-clone/environment-clone-secret-reference.repository'
import { EnvironmentCloneService } from './services/environment-clone/environment-clone.service'
import { EnvironmentMatrixService } from './services/environment-matrix/environment-matrix.service'
import { EnvironmentPauseService } from './services/environment-pause/environment-pause.service'
import { EnvironmentStatusService } from './services/environment-status/environment-status.service'
import { EnvironmentVariableService } from './services/environment-variable/environment-variable.service'
import {
    PROJECT_EVENT_REGISTRATION,
    registerProjectEventAdapter,
} from './services/project-event-adapter'
import {
    ProjectEventService,
    ProjectEventServiceImpl,
} from './services/project-event.service'
import { ProjectNetworkService } from './services/project-network.service'
import { ProjectService } from './services/project/project.service'
import { VariableGroupService } from './services/variable-group/variable-group.service'
import { WebhookService } from './services/webhook/webhook.service'

/**
 * Projects: the aggregate an operator creates first — its collaborators,
 * environments and settings, plus its DNS-backed network view.
 *
 * Shared core services stay Nest providers; each one is exposed to the Effect layer through a
 * port so the services can `yield*` them. The stores and use cases are constants provided here
 * (`useValue`); the event bus is built over the stream pool (`useFactory`).
 */
export class ProjectDomainModule extends createModuleContext(
    {
        imports: [
            DatabaseModule,
            ConfigurationCoreModule,
            EventsModule,
            CoreDomainModule,
            GitHubModule,
            ConfigHistoryModule,
            GroupDomainModule,
        ],
        controllers: [
            ProjectController,
            GroupAccessController,
            EnvironmentPauseController,
            EnvironmentCloneController,
            EnvironmentMatrixController,
        ],
        providers: [
            effectHostProvider(),
            // The access middleware's scope plugins (`AUTHZ-017`): `live` because this service owns the rows.
            {
                provide: ProjectScope,
                useFactory: (database: DatabaseShape) =>
                    new ProjectScopeLive(database),
                inject: [DatabasePort],
            },
            {
                provide: EnvironmentScope,
                useFactory: (database: DatabaseShape) =>
                    new EnvironmentScopeLive(database),
                inject: [DatabasePort],
            },
            {
                provide: DnsProvider,
                useFactory: (clients: ServiceClientShape) =>
                    new DnsProviderGateway(clients),
                inject: [ServiceClient],
            },
            {
                provide: ApprovalGuard,
                useFactory: (
                    services: ServiceClientShape,
                    secrets: PlatformSecretShape
                ) => new ApprovalGuard.live(services, secrets),
                inject: [ServiceClient, PlatformSecret],
            },
            {
                provide: RuntimeConfigurationAccessor,
                useExisting: RuntimeConfigurationAccessorService,
            },
            { provide: CoreEventSync, useExisting: CoreEventSyncService },
            // Registers the project namespace on the core event bus when the module is built, so another service can subscribe
            // before the first project request arrives.
            {
                provide: PROJECT_EVENT_REGISTRATION,
                useFactory: registerProjectEventAdapter,
                inject: [CoreEventSyncService, EffectHost],
            },
            { provide: ProjectDb, useValue: ProjectDb.live },
            {
                provide: ProjectEventService,
                useFactory: (pool: CoreEventStreamPoolServiceShape) =>
                    new ProjectEventServiceImpl(pool),
                inject: [CoreEventStreamPoolService],
            },
            // The grant write path audits through this module's bus, so the service is
            // hosted here; `GroupDomainModule` keeps the repository and exports it.
            { provide: GroupAccessService, useClass: GroupAccessService.live },
            { provide: ProjectStore, useValue: ProjectStore.live },
            // The preview dry-run resolver reads the dependency graph; the project
            // domain owns no business rule over it, so it is only read here.
            { provide: ServiceStore, useValue: ServiceStore.live },
            {
                provide: PreviewTopologyService,
                useValue: PreviewTopologyService.live,
            },
            {
                provide: EnvironmentVariableStore,
                useValue: EnvironmentVariableStore.live,
            },
            {
                provide: VariableGroupStore,
                useValue: VariableGroupStore.live,
            },
            {
                provide: DeploymentRuleStore,
                useValue: DeploymentRuleStore.live,
            },
            { provide: WebhookStore, useValue: WebhookStore.live },
            { provide: ProjectService, useValue: ProjectService.live },
            {
                provide: EnvironmentPauseService,
                useValue: EnvironmentPauseService.live,
            },
            {
                provide: EnvironmentCloneService,
                useValue: EnvironmentCloneService.live,
            },
            {
                provide: EnvironmentCloneSecretReferenceRepository,
                useValue: EnvironmentCloneSecretReferenceRepository.live,
            },
            {
                provide: EnvironmentMatrixService,
                useValue: EnvironmentMatrixService.live,
            },
            {
                provide: EnvironmentVariableService,
                useValue: EnvironmentVariableService.live,
            },
            {
                provide: VariableGroupService,
                useValue: VariableGroupService.live,
            },
            {
                provide: DeploymentRuleService,
                useValue: DeploymentRuleService.live,
            },
            {
                provide: EnvironmentStatusService,
                useValue: EnvironmentStatusService.live,
            },
            {
                provide: ProjectNetworkService,
                useValue: ProjectNetworkService.live,
            },
            { provide: WebhookService, useValue: WebhookService.live },
        ],
        exports: [
            DnsProvider,
            ProjectStore,
            ProjectDb,
            // A transfer import reads/writes the environment layer through the
            // same store the Variables tab uses; exporting it keeps one writer.
            EnvironmentVariableStore,
            // Nest re-exports a MODULE, not a token its importer provides: `ConfigRevisionStore`
            // stays owned (and exported) by `ConfigHistoryModule`.
            ConfigHistoryModule,
            // A domain delete releases the provider records of the services it maps: the
            // record ids live on the service row, and the domain module has no store of its own.
            ServiceStore,
            ProjectService,
            ProjectScope,
            RuntimeConfigurationAccessor,
            ProjectEventService,
        ],
    },
    DatabasePort,
    ApprovalGuard
) {}

// ── `ProjectDomainModule`, NOT `ProjectModule` ─────────────────────────────────
// `app.module.ts` imports this by the `DomainModule` name, and every sibling
// service already uses that suffix for its domain module
// (`HealthDomainModule`, `UserDomainModule`, `DeploymentDomainModule`, ...).
// The mismatch was not a style issue — it failed at boot:
//
//   SyntaxError: Export named 'ProjectDomainModule' not found in module
//   '/app/apps/.../modules/project/project.module.ts'
//
// so this service could never start, which is why it alone stayed unready while
// the other four turned healthy.
//
// The doc described the rename; the `export` keyword was never added, so the
// class stayed module-private and `import { ProjectDomainModule }` kept throwing.
