import { createGlobalModule, effectHostProvider } from '@deployer/nest-effect'

import { DatabaseModule } from '../database/database.module'
import { DatabasePort } from '../database/storage'
import { TraefikCoreModule } from '../traefik/traefik.module'

import { CustomCertificateService } from './certificates/custom-certificate.service'
import { ProjectDomainRepository } from './repositories/project-domain.repository'
import { ServiceDomainMappingRepository } from './repositories/service-domain-mapping.repository'
import { DomainConflictService } from './services/domain-conflict/domain-conflict.service'
import { DomainRoutingService } from './services/domain-routing/domain-routing.service'
import { DomainVerificationService } from './services/domain-verification/domain-verification.service'

import type { ProjectDomainRepositoryShape } from './repositories/project-domain.repository'
import type { Context } from 'effect'

/**
 * CORE MODULE: Domain Infrastructure
 *
 * Provides ONLY domain services and repositories. NO controllers (they live in the feature module).
 *
 * Services: DomainVerificationService (DNS ownership, hourly sweep), DomainConflictService (subdomain conflicts),
 * ServiceDomainMappingService (service ↔ domain mappings), DomainRoutingService (mappings → Traefik routes).
 * Repositories: ProjectDomainRepository, ServiceDomainMappingRepository.
 *
 * The stateless ones are constants (`X.live`) that read their ports per call.
 *
 * ── THE SWEEP IS NOT STARTED HERE ───────────────────────────────────────────
 * `DomainVerificationService` owns the hourly DNS sweep, and this module is imported
 * by project, fleet AND runtime. Binding its lifecycle here ran the sweep three
 * times — three "Auto-verification for pending domains…" lines per interval and
 * three DNS queries per pending domain. Domains are PROJECT data, so only
 * `svc-project` registers the lifecycle; every other app gets the service (it
 * serves read paths) without the timer.
 */
export const CoreDomainModule = createGlobalModule({
    imports: [DatabaseModule, TraefikCoreModule],
    controllers: [],
    providers: [
        effectHostProvider(),
        // Repositories
        {
            provide: ProjectDomainRepository,
            useClass: ProjectDomainRepository.live,
        },
        {
            provide: ServiceDomainMappingRepository,
            useClass: ServiceDomainMappingRepository.live,
        },
        // Services
        {
            // An INSTANCE, not the class: `useValue` previously handed the class itself, so
            // `conflicts.checkSubdomainAvailability(...)` was undefined and every domain attach
            // died with a TypeError (500). `useClass` satisfies the container but the strict
            // requirement gate then reads the methods' requirements as unmet.
            provide: DomainConflictService,
            useValue: new DomainConflictService.live(),
        },
        { provide: DomainRoutingService, useClass: DomainRoutingService.live },
        {
            provide: DomainVerificationService,
            useFactory: (
                projectDomains: ProjectDomainRepositoryShape,
                database: Context.Service.Shape<typeof DatabasePort>
            ) => new DomainVerificationService.live(projectDomains, database),
            inject: [ProjectDomainRepository, DatabasePort],
        },
        {
            provide: CustomCertificateService,
            useFactory: (
                database: Context.Service.Shape<typeof DatabasePort>
            ) => new CustomCertificateService.live(database),
            inject: [DatabasePort],
        },
    ],
    exports: [
        DomainVerificationService,
        DomainConflictService,
        DomainRoutingService,
        ProjectDomainRepository,
        ServiceDomainMappingRepository,
        CustomCertificateService,
    ],
})
