import { createModuleContext, effectHostProvider } from '@deployer/nest-effect'
import { DatabasePort } from '@deployer/shared/core/modules/database/storage'

import { PlatformAuditModule } from '../platform-audit/platform-audit.module'
import { PlatformAuditRepository } from '../platform-audit/repositories/platform-audit.repository'
import { PlatformAuditService } from '../platform-audit/services/platform-audit.service'
import { ProjectsModule } from '../projects/projects.module'
import { ProjectsReadService } from '../projects/services/projects-read.service'
import { ProjectsWriteService } from '../projects/services/projects-write.service'
import { ScreenReadService } from '../../shared/screen-read/services/screen-read.service'

import { ServiceCatalogRepository } from './repositories/service-catalog.repository'
import { ServiceCatalogService } from './services/service-catalog.service'
import { ServiceComposeReviewService } from './services/service-compose-review.service'
import { ServiceHistoryService } from './services/service-history.service'
import { ServiceImportService } from './services/service-import.service'
import { ServiceListService } from './services/service-list.service'
import { ServicePortsService } from './services/service-ports.service'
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
    DatabasePort,
    PlatformAuditRepository,
    PlatformAuditService
) {}
