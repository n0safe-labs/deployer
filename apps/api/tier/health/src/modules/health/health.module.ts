import { createModuleContext, type UnmetOf } from '@deployer/nest-effect'
import {
    PlatformSecret,
    type PlatformSecretShape,
} from '@deployer/shared/core/modules/auth/orpc/secrets'
import { DatabasePort } from '@deployer/shared/core/modules/database/storage'
import { PeerReads } from '@deployer/shared/core/modules/peer-reads/index'
import { HealthRegistry } from '@deployer/shared/server/health/health-registry.service'
import { HealthModule } from '@deployer/shared/server/health/health.module'
import {
    ServiceClients,
    type ServiceClientRegistry,
} from '@deployer/shared/server'

import { HealthInternalController } from './controllers/health-internal.controller'
import { HealthController } from './controllers/health.controller'
import { HealthInternalService } from './services/health-internal.service'
import {
    HealthRegistryRepository,
    UptimeSource,
} from './services/health.service'
import { HealthService } from './services/health.service'

/**
 * The indicator set svc-health streams. Database-only, matching its declared
 * preflight dependencies (`DEPENDENCIES.database`): no Redis dependency or probe.
 */
export const HEALTH_INDICATORS = 'database' as const

/**
 * The health domain.
 *
 * The module owns the transport and the Effect service that adapts the shared
 * `HealthRegistry`.
 *
 * Both providers are normal NestJS registrations whose tokens are Effect
 * service keys, so `EffectHost` and the runtime discover them:
 * - `HealthRegistryRepository` aliases the SHARED registry instance (created
 *   and lifecycle-managed by `HealthModule`) into Effect DI;
 * - `UptimeSource` is the process clock (seconds), a plain constant;
 * - `HealthService` is the domain use case.
 *
 * No constructor injection crosses the domain boundary: `HealthService` asks
 * Effect for the registry. `createModuleContext` turns those providers into
 * this module's typed `effect/context`, so the controller can only yield what
 * the module declares.
 */
export class HealthDomainModule extends createModuleContext(
    {
        imports: [HealthModule.forRoot({ indicators: HEALTH_INDICATORS })],
        controllers: [HealthController, HealthInternalController],
        providers: [
            { provide: HealthRegistryRepository, useExisting: HealthRegistry },
            // The process clock, as a value: the service reports uptime in seconds and never converts.
            { provide: UptimeSource, useValue: () => process.uptime() },
            { provide: HealthService, useClass: HealthService.live },
            // The probe store's peer reads (history, latest, analytics, SLO).
            {
                provide: HealthInternalService,
                useFactory: (
                    services: ServiceClientRegistry,
                    secrets: PlatformSecretShape
                ) =>
                    new HealthInternalService.live(
                        new PeerReads(services, secrets, 'svc-health')
                    ),
                inject: [ServiceClients, PlatformSecret],
            },
        ],
        // The domain's public surface: what a module that imports this one may yield. Nothing imports it today, and that is
        // why the list is explicit — an export that is not written is a service no other module can reach.
        exports: [HealthRegistryRepository, HealthService],
    },
    DatabasePort
) {}

/**
 * What this module forwards upward: empty, because it provides both services its controller yields. `main.ts` asserts
 * this on the composition root, so a provider removed here fails there — `Missing<[HealthController, HealthService]>`.
 */
export type HealthRequirements = UnmetOf<typeof HealthDomainModule>
