import { createModuleContext } from '@deployer/nest-effect'
import { DatabasePort } from '@deployer/shared/core/modules/database/storage'

import { OperationalReportsInternalController } from './controllers/operational-reports-internal.controller'
import { OperationalReportRepository } from './repositories/operational-report.repository'

/** Identity owns `operational_reports`; the BFF renders and composes the reports. */
export class OperationalReportsDomainModule extends createModuleContext(
    {
        controllers: [OperationalReportsInternalController],
        providers: [
            {
                provide: OperationalReportRepository,
                useClass: OperationalReportRepository.live,
            },
        ],
    },
    DatabasePort
) {}
