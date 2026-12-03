import { createModuleContext, effectHostProvider } from '@deployer/nest-effect'
import { DatabasePort } from '@deployer/shared/core/modules/database/storage'

import { PlatformAuditModule } from '../platform-audit/platform-audit.module'
import { PlatformAuditRepository } from '../platform-audit/repositories/platform-audit.repository'
import { PlatformAuditService } from '../platform-audit/services/platform-audit.service'
import { ProjectsModule } from '../projects/projects.module'
import { ProjectsReadService } from '../projects/services/projects-read.service'
import { ScreenReadService } from '../shared/services/screen-read.service'
import { ProjectsWriteService } from '../projects/services/projects-write.service'

import { ServicesController } from './services.controller'
import { ServiceHistoryService } from './services/service-history.service'
import { ServicePortsService } from './services/service-ports.service'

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
                provide: ServicePortsService,
                useClass: ServicePortsService.live,
            },
        ],
    },
    ScreenReadService,
    ProjectsReadService,
    ProjectsWriteService,
    ServiceHistoryService,
    ServicePortsService,
    DatabasePort,
    PlatformAuditRepository,
    PlatformAuditService
) {}
