import {
    createModuleContext,
    ProjectScope,
    ServiceScope,
} from '@deployer/nest-effect'
import {
    PlatformSecret,
    type PlatformSecretShape,
} from '@deployer/shared/core/modules/auth/orpc/secrets'
import { ConfigurationCoreModule } from '@deployer/shared/core/modules/configuration/configuration-core.module'
import { CoreDomainModule } from '@deployer/shared/core/modules/domain/domain.module'
import { PeerReads } from '@deployer/shared/core/modules/peer-reads/index'
import { CorePlatformIngressModule } from '@deployer/shared/core/modules/platform-ingress/platform-ingress.module'
import { ProjectCoreModule } from '@deployer/shared/core/modules/project/project-core.module'
import { DomainRouteSync } from '@deployer/shared/core/modules/traefik/ports/domain-route-sync.port'
import {
    ServiceClients,
    type ServiceClientRegistry,
} from '@deployer/shared/server'

import { ProjectDomainModule } from '@/modules/project/project.module'

import {
    ProjectScopeLive,
    ServiceScopeLive,
} from '@project/core/access/scope-resolvers'
import {
    DatabasePort,
    type DatabaseShape,
} from '@deployer/shared/core/modules/database/storage'

import { ProjectDomainController } from './controllers/project-domain.controller'
import { ServiceDomainController } from './controllers/service-domain.controller'
import { DomainProjectService } from './services/domain-project/domain-project.service'
import { DomainServiceService } from './services/domain-service/domain-service.service'
import { FleetRouteSyncService } from './services/fleet-route-sync.service'

/**
 * Domain assignment: which domains a project owns, and which of them a service
 * is reachable on.
 *
 * The shared core services stay Nest providers; each one is exposed to the Effect layer through a
 * port so the services can `yield*` them. The use cases are constants provided here (`useValue`).
 */
export class DomainModule extends createModuleContext({
    imports: [
        CoreDomainModule,
        ProjectCoreModule,
        ConfigurationCoreModule,
        CorePlatformIngressModule,
        // `DnsProvider` (the gateway) and the service store a mapping's provider record is
        // released through are the project module's exports; the domain module never
        // reaches fleet's tables directly — route resync goes through its peer contract.
        ProjectDomainModule,
    ],
    controllers: [ProjectDomainController, ServiceDomainController],
    providers: [
        // The domain controllers declare project- and service-scoped requirements; the plugins read the same rows.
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
        { provide: DomainProjectService, useValue: DomainProjectService.live },
        { provide: DomainServiceService, useValue: DomainServiceService.live },
        // A mutation re-derives the routes through this port instead of reaching Traefik:
        // fleet owns ingress routes, so the adapter calls its internal peer contract.
        {
            provide: DomainRouteSync,
            useFactory: (
                services: ServiceClientRegistry,
                secrets: PlatformSecretShape
            ) =>
                new FleetRouteSyncService(
                    new PeerReads(services, secrets, 'svc-project')
                ),
            inject: [ServiceClients, PlatformSecret],
        },
    ],
    exports: [],
}) {}
