import { createModuleContext } from '@deployer/nest-effect'
import { EnvModule } from '@deployer/shared/config/env/env.module'
import {
    PlatformSecret,
    type PlatformSecretShape,
} from '@deployer/shared/core/modules/auth/orpc/secrets'
import { DatabasePort } from '@deployer/shared/core/modules/database/storage'
import { PeerReads } from '@deployer/shared/core/modules/peer-reads/index'
import {
    ServiceClients,
    type ServiceClientRegistry,
} from '@deployer/shared/server'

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
        exports: [
            AnalyticsService,
            AnalyticsRepository,
            ReportDeliveryPort,
            ReportScheduler,
        ],
        providers: [
            { provide: AnalyticsService, useClass: AnalyticsService.live },
            {
                provide: AnalyticsRepository,
                useFactory: (
                    services: ServiceClientRegistry,
                    secrets: PlatformSecretShape
                ) =>
                    new AnalyticsRepository.live(
                        new PeerReads(services, secrets, 'svc-identity')
                    ),
                inject: [ServiceClients, PlatformSecret],
            },
            {
                provide: ReportDeliveryPort,
                useClass: ReportDeliveryPort.live,
            },
            // Periodic report delivery runs through the internal identity worker-task
            // contract (`analytics-reports-run`); the API registers no loop.
            {
                provide: ReportScheduler,
                useClass: ReportScheduler.live,
            },
        ],
    },
    DatabasePort,
    ServiceClients,
    PlatformSecret
) {}
