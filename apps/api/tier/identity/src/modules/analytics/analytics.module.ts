import { createModuleContext, serviceLifecycle } from '@deployer/nest-effect'
import { EnvModule } from '@deployer/shared/config/env/env.module'

import { DatabasePort } from '@deployer/shared/core/modules/database/storage'

import { AnalyticsController } from './controllers/analytics.controller'
import { AnalyticsRepository } from './repositories/analytics.repository'
import { AnalyticsService } from './services/analytics.service'
import { ReportDeliveryPort } from './services/report-delivery.service'
import { ReportScheduler } from './services/report-scheduler.service'

/**
 * The analytics domain: usage metrics and reporting.
 *
 * `AnalyticsService` yields `AnalyticsRepository` when a method runs, and the repository yields `DatabasePort`
 * for the connection it opens, so both are plain classes the runtime builds per request. The module declares the
 * controller and which services its handlers may use. The repository is this domain's private data access, so it
 * is not in the handler context.
 */
export class AnalyticsDomainModule extends createModuleContext(
    {
        controllers: [AnalyticsController],
        imports: [EnvModule],
        providers: [
            { provide: AnalyticsService, useClass: AnalyticsService.live },
            {
                provide: AnalyticsRepository,
                useClass: AnalyticsRepository.live,
            },
            {
                provide: ReportDeliveryPort,
                useClass: ReportDeliveryPort.live,
            },
            {
                provide: ReportScheduler,
                useClass: ReportScheduler.live,
            },
            serviceLifecycle(ReportScheduler),
        ],
    },
    DatabasePort
) {}
