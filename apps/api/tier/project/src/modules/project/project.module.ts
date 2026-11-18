import {
    createModuleContext,
    EffectHost,
    effectHostProvider,
    EnvironmentScope,
    ProjectScope,
} from '@deployer/nest-effect'
import { installScopeCapabilitySource } from '@deployer/shared/core/authz/access-policy'
import { ProjectScopeCapabilitySource } from '@deployer/shared/core/authz/project-scope-capability.source'
import { ApprovalGuard } from '@deployer/shared/core/modules/approval/approval.guard'
import {
    PlatformSecret,
    type PlatformSecretShape,
} from '@deployer/shared/core/modules/auth/orpc/secrets'
import { ConfigurationCoreModule } from '@deployer/shared/core/modules/configuration/configuration-core.module'
import { RuntimeConfigurationAccessorService } from '@deployer/shared/core/modules/configuration/services/runtime-configuration-accessor.service'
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

import { DnsProviderGateway } from '@/modules/network/dns-provider.gateway'

import {
    EnvironmentScopeLive,
    ProjectScopeLive,
} from '@project/core/access/scope-resolvers'
import {
    DatabasePort,
    type DatabaseShape,
} from '@project/core/database/database.port'
import { ProjectDb } from '@project/core/database/project-db'
import { CoreEventSync } from '@project/core/ports/core-event-sync.port'
import { DnsProvider } from '@project/core/ports/dns-provider.port'
import { RuntimeConfigurationAccessor } from '@project/core/ports/runtime-configuration-accessor.port'

import { ProjectController } from './controllers/project.controller'
import { DeploymentRuleStore } from './repositories/deployment-rule.repository'
import { ProjectStore } from './repositories/project.repository'
import { WebhookStore } from './repositories/webhook.repository'
import { DeploymentRuleService } from './services/deployment-rule.service'
import { EnvironmentStatusService } from './services/environment-status.service'
import {
    PROJECT_EVENT_REGISTRATION,
    registerProjectEventAdapter,
} from './services/project-event-adapter'
import {
    ProjectEventService,
    ProjectEventServiceImpl,
} from './services/project-event.service'
import { ProjectNetworkService } from './services/project-network.service'
import { ProjectService } from './services/project.service'
import { WebhookService } from './services/webhook.service'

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
        ],
        controllers: [ProjectController],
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
            // The capability half of the same plugin (`SEC-059`): installs the project-membership source into the
            // process policy so a project-scoped decision can resolve `owner`/`maintainer`/… from these tables. A
            // provider factory runs during bootstrap, before the first request.
            {
                provide: ProjectScopeCapabilitySource,
                useFactory: (database: DatabaseShape) => {
                    const source = new ProjectScopeCapabilitySource.live(
                        database
                    )
                    installScopeCapabilitySource(source)
                    return source
                },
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
            { provide: ProjectStore, useValue: ProjectStore.live },
            {
                provide: DeploymentRuleStore,
                useValue: DeploymentRuleStore.live,
            },
            { provide: WebhookStore, useValue: WebhookStore.live },
            { provide: ProjectService, useValue: ProjectService.live },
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
        exports: [DnsProvider, ProjectStore, ProjectDb],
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
