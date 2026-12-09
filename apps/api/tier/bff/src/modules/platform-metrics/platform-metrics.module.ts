import { createModuleContext } from '@deployer/nest-effect'
import { DatabasePort } from '@deployer/shared/core/modules/database/storage'

import { ServiceClientRegistry } from '@/clients/service-registry'

import { PlatformMetricsSummaryController } from './controllers/platform-metrics-summary.controller'
import { PlatformMetricsController } from './controllers/platform-metrics.controller'
import { PlatformMetricsClientsPort } from './platform-metrics.ports'
import { PlatformMetricsRepository } from './repositories/platform-metrics.repository'
import { PlatformMetricsService } from './services/platform-metrics.service'

/**
 * Platform operational metrics — the JSON summary and the Prometheus scrape.
 *
 * The counts come from the global tables (read-only) and the fleet/backup/
 * certificate facts from the services that own them. The clients port is bound
 * to the ONE `@Global()` registry with `useExisting`, like every other screen.
 */
export class PlatformMetricsModule extends createModuleContext(
    {
        controllers: [
            PlatformMetricsController,
            PlatformMetricsSummaryController,
        ],
        providers: [
            {
                provide: PlatformMetricsClientsPort,
                useExisting: ServiceClientRegistry,
            },
            {
                provide: PlatformMetricsRepository,
                useClass: PlatformMetricsRepository.live,
            },
            {
                provide: PlatformMetricsService,
                useClass: PlatformMetricsService.live,
            },
        ],
        /**
         * The alerts evaluator composes this snapshot to derive platform alerts.
         * Exporting the service AND the collaborators its `snapshot` requirement
         * names is what lets the importer satisfy the Effect context instead of
         * reaching into this module's private container.
         */
        exports: [
            PlatformMetricsService,
            PlatformMetricsRepository,
            PlatformMetricsClientsPort,
        ],
    },
    DatabasePort
) {}
