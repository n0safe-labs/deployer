import { createModuleContext, effectHostProvider } from '@deployer/nest-effect'
import { PlatformSecret } from '@deployer/shared/core/modules/auth/orpc/secrets'
import { ServiceClients } from '@deployer/shared/server'

import { ScreenReadService } from '../../shared/screen-read/services/screen-read.service'
import { PlatformAuditModule } from '../platform-audit/platform-audit.module'
import { PlatformAuditRepository } from '../platform-audit/repositories/platform-audit.repository'
import { PlatformAuditService } from '../platform-audit/services/platform-audit.service'
import { ProjectsModule } from '../projects/projects.module'
import { ProjectsReadService } from '../projects/services/projects-read.service'
import { ProjectsWriteService } from '../projects/services/projects-write.service'

import { ServiceCatalogRepository } from './repositories/service-catalog.repository'
import { ServiceCatalogService } from './service-catalog.service'
import { ServiceComposeReviewService } from './service-compose-review.service'
import { ServiceHistoryService } from './service-history.service'
import { ServiceImportService } from './service-import.service'
import { ServiceListService } from './service-list.service'
import { ServicePortsService } from './service-ports.service'
import { ServicesController } from './services.controller'

/** Services addressed by id: the migration target for the old project-scoped service routes. */
export class ServicesModule extends createModuleContext(
    {
        imports: [ProjectsModule, PlatformAuditModule],
        controllers: [ServicesController],
        providers: [
            effectHostProvider(),
            { provide: ScreenReadService, useClass: ScreenReadService.live },
            {
                provide: ServiceHistoryService,
                useClass: ServiceHistoryService.live,
            },
            {
                provide: ServiceListService,
                useClass: ServiceListService.live,
            },
            {
                provide: ServiceCatalogService,
                useClass: ServiceCatalogService.live,
            },
            {
                provide: ServiceCatalogRepository,
                useClass: ServiceCatalogRepository.live,
            },
            {
                provide: ServicePortsService,
                useClass: ServicePortsService.live,
            },
            {
                provide: ServiceComposeReviewService,
                useClass: ServiceComposeReviewService.live,
            },
            {
                provide: ServiceImportService,
                useClass: ServiceImportService.live,
            },
        ],
    },
    ScreenReadService,
    ProjectsReadService,
    ProjectsWriteService,
    ServiceComposeReviewService,
    ServiceHistoryService,
    ServiceListService,
    ServiceCatalogService,
    ServiceCatalogRepository,
    ServicePortsService,
    ServiceImportService,
    ServiceClients,
    PlatformSecret,
    PlatformAuditRepository,
    PlatformAuditService
) {}
