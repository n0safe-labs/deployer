import { createModuleContext } from '@deployer/nest-effect'
import { DatabasePort } from '@deployer/shared/core/modules/database/storage'

import { ApprovalDomainModule } from '@identity/modules/approval/approval.module'
import { AuditDomainModule } from '@identity/modules/audit/audit.module'
import { StepUpDomainModule } from '@identity/modules/step-up/step-up.module'

import { ElevationController } from './controllers/elevation.controller'
import { ElevationRepository } from './elevation.repository'
import { ElevationService } from './elevation.service'

/** JIT access elevation / break-glass (`I04` F2): expiring grants + node grant tokens. */
export class ElevationDomainModule extends createModuleContext(
    {
        controllers: [ElevationController],
        imports: [ApprovalDomainModule, StepUpDomainModule, AuditDomainModule],
        providers: [
            {
                provide: ElevationRepository,
                useClass: ElevationRepository.live,
            },
            { provide: ElevationService, useClass: ElevationService.live },
        ],
        exports: [ElevationService, ElevationRepository],
    },
    DatabasePort
) {}
