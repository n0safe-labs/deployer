/**
 * PlatformModule — product-facing platform surface (api-centric deployment).
 *
 * Re-exports the core supervisors (already global via SupervisorsModule) and
 * provides the ORPC controllers + HTML management console.
 */

import { createModuleContext } from '@deployer/nest-effect'
import { EnvModule, EnvService } from '@deployer/shared/config/env/env.module'
import { CorePlatformIngressModule } from '@deployer/shared/core/modules/platform-ingress/platform-ingress.module'
import { HostnameService } from '@deployer/shared/core/modules/platform-ingress/services/hostname/hostname.service'
import { PlatformConfigService } from '@deployer/shared/core/modules/platform-ingress/services/platform-config.service'
import { TraefikConfigRefresher } from '@deployer/shared/core/modules/traefik/services/traefik-config-refresher/traefik-config-refresher.service'
import { TraefikCoreModule } from '@deployer/shared/core/modules/traefik/traefik.module'
import { ServiceClients, type ServiceClientRegistry } from '@deployer/shared/server'

import { ProvidersModule } from '@/modules/providers/providers.module'

import { AppInstancesInternalController } from './controllers/app-instances-internal.controller'
import { PlatformManagedWebController } from './controllers/platform-managed-web.controller'
import { PlatformController } from './controllers/platform.controller'
import {
    PlatformConfigPort,
    PlatformEnvPort,
    PlatformHostnamesPort,
    PlatformRefresherPort,
    ManagedWebSupervisorPort,
} from './platform.ports'
import { OrchestratorManagedWebSupervisor } from './services/orchestrator-managed-web-supervisor'
import { PlatformManagedWebService } from './services/platform-managed-web.service'

/**
 * `PlatformManagedWebService` is a Layer (see `platform.layers.ts`) built by the app's Effect
 * runtime over ports for the platform services, which stay Nest providers. `PlatformController`
 * (anonymous registration behind a rate limit and Better Auth, heartbeat, instance admin) keeps
 * its Promise-based handlers: its middlewares take the app-instance store as a constructor argument.
 */
export class PlatformModule extends createModuleContext({
    // `EnvService` is aliased by the env port and used by the console controllers, so the module
    // providing them must import it: the app's `EnvService` is a SUBCLASS provided by this
    // wrapper, and the package's `@Global` decorator covers only the base class.
    imports: [
        CorePlatformIngressModule,
        TraefikCoreModule,
        ProvidersModule,
        EnvModule,
    ],
    controllers: [
        PlatformController,
        PlatformManagedWebController,
        AppInstancesInternalController,
    ],
    providers: [
        { provide: PlatformEnvPort, useExisting: EnvService },
        { provide: PlatformHostnamesPort, useExisting: HostnameService },
        { provide: PlatformConfigPort, useExisting: PlatformConfigService },
        {
            // The orchestrator is the supervisor host; fleet only asks it for
            // the process state and the converge action.
            provide: ManagedWebSupervisorPort,
            useFactory: (clients: ServiceClientRegistry) =>
                new OrchestratorManagedWebSupervisor(clients),
            inject: [ServiceClients],
        },
        { provide: PlatformRefresherPort, useExisting: TraefikConfigRefresher },
        {
            provide: PlatformManagedWebService,
            useClass: PlatformManagedWebService.live,
        },
    ],
}) {}
