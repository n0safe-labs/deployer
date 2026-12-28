import {
    createModuleContext,
    EffectHost,
    effectHostProvider,
    ProjectScope,
    ServiceScope,
} from '@deployer/nest-effect'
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
import {
    PlatformSecret,
    type PlatformSecretShape,
} from '@deployer/shared/core/modules/auth/orpc/secrets'
import { PeerReads } from '@deployer/shared/core/modules/peer-reads/index'
import { ProjectCoreModule } from '@deployer/shared/core/modules/project/project-core.module'
import {
    ServiceClients,
    type ServiceClientRegistry,
} from '@deployer/shared/server'

import { ConfigHistoryModule } from '@/modules/config-history/config-history.module'
import { ProjectDomainModule } from '@/modules/project/project.module'
import { ProjectTransferController } from '@/modules/project-transfer/project-transfer.controller'
import {
    ProjectTransferRepository,
    ProjectTransferRepositoryImpl,
} from '@/modules/project-transfer/repository'
import { ProjectTransferService } from '@/modules/project-transfer/service'

import {
    ProjectScopeLive,
    ServiceScopeLive,
} from '@project/core/access/scope-resolvers'
import {
    DatabasePort,
    type DatabaseShape,
} from '@deployer/shared/core/modules/database/storage'
import { CoreEventSync } from '@project/core/ports/core-event-sync.port'
import { RuntimeConfigurationAccessor } from '@project/core/ports/runtime-configuration-accessor.port'

import { ServiceController } from './controllers/service.controller'
import { ServiceInternalController } from './controllers/service-internal.controller'
import { ServiceSettingsRepository } from './repositories/service-settings.repository'
import { ServiceStore } from './repositories/service.repository'
import { PreviewTopologyService } from './services/preview-topology/preview-topology.service'
import {
    registerServiceEventAdapter,
    SERVICE_EVENT_REGISTRATION,
} from './services/service-event-adapter'
import {
    ServiceEventService,
    ServiceEventServiceImpl,
} from './services/service-event.service'
import { ServiceNetworkService } from './services/service-network/service-network.service'
import { ServiceSettingsService } from './services/service-settings/service-settings.service'
import { ServiceService } from './services/service/service.service'

/**
 * Services: the deployable units inside a project, their hierarchy, their
 * dependency graph, their network config and their event stream.
 *
 * Shared core services stay Nest providers; each one is exposed to the Effect layer through a
 * port so the services can `yield*` them. The store and use cases are constants provided here
 * (`useValue`); the event bus is built over the stream pool (`useFactory`). `ProjectStore` comes
 * from `ProjectDomainModule` — a service lives inside a project, so the store is
 * read, never re-provided (two `useClass` providers would mean two instances).
 * The module's Effect context is derived from these providers by
 * `createModuleContext`.
 */
export class ServiceDomainModule extends createModuleContext(
    {
        imports: [
            DatabaseModule,
            ProjectCoreModule,
            ConfigurationCoreModule,
            EventsModule,
            CoreDomainModule,
            ProjectDomainModule,
            ConfigHistoryModule,
        ],
        controllers: [
            ServiceController,
            ServiceInternalController,
            ProjectTransferController,
        ],
        providers: [
            effectHostProvider(),
            // `live` scope plugins for the declarations this module's controllers write (`AUTHZ-017`).
            {
                provide: ProjectScope,
                useFactory: (database: DatabaseShape) =>
                    new ProjectScopeLive(database),
                inject: [DatabasePort],
            },
            {
                provide: ServiceScope,
                useFactory: (database: DatabaseShape) =>
                    new ServiceScopeLive(database),
                inject: [DatabasePort],
            },
            {
                provide: RuntimeConfigurationAccessor,
                useExisting: RuntimeConfigurationAccessorService,
            },
            { provide: CoreEventSync, useExisting: CoreEventSyncService },
            // Registers the service namespace on the core event bus when the module is built.
            {
                provide: SERVICE_EVENT_REGISTRATION,
                useFactory: registerServiceEventAdapter,
                inject: [CoreEventSyncService, EffectHost],
            },
            {
                provide: ServiceEventService,
                useFactory: (pool: CoreEventStreamPoolServiceShape) =>
                    new ServiceEventServiceImpl(pool),
                inject: [CoreEventStreamPoolService],
            },
            { provide: ServiceStore, useValue: ServiceStore.live },
            { provide: ServiceService, useValue: ServiceService.live },
            {
                provide: PreviewTopologyService,
                useValue: PreviewTopologyService.live,
            },
            {
                provide: ServiceNetworkService,
                useValue: ServiceNetworkService.live,
            },
            {
                provide: ServiceSettingsRepository,
                useClass: ServiceSettingsRepository.live,
            },
            {
                provide: ServiceSettingsService,
                useClass: ServiceSettingsService.live,
            },
            {
                provide: ProjectTransferRepository,
                useFactory: (
                    services: ServiceClientRegistry,
                    secrets: PlatformSecretShape
                ) =>
                    new ProjectTransferRepositoryImpl(
                        new PeerReads(services, secrets, 'svc-project')
                    ),
                inject: [ServiceClients, PlatformSecret],
            },
            {
                provide: ProjectTransferService,
                useValue: ProjectTransferService.live,
            },
        ],
        exports: [
            ServiceStore,
            ServiceService,
            ServiceEventService,
            // `ConfigRevisionStore` is owned by `ConfigHistoryModule`; a module re-exports a module.
            ConfigHistoryModule,
        ],
    },
    DatabasePort
) {}
