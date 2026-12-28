import { createModuleContext } from '@deployer/nest-effect'
import { PlatformSecret } from '@deployer/shared/core/modules/auth/orpc/secrets'
import { ServiceClientRegistry, ServiceClients } from '@deployer/shared/server'

import { MetricDashboardsController } from './controllers/metric-dashboards.controller'
import { MetricQueryController } from './controllers/metric-query.controller'
import { PlatformMetricsSummaryController } from './controllers/platform-metrics-summary.controller'
import { PlatformMetricsController } from './controllers/platform-metrics.controller'
import { TraceExplorerController } from './controllers/trace-explorer.controller'
import { PlatformMetricsClientsPort } from './domain/platform-metrics.clients.port'
import { MetricStoreRepository } from './repositories/metric-store.repository'
import { PlatformMetricsRepository } from './repositories/platform-metrics.repository'
import { MetricDashboardService } from './services/metric-dashboard.service'
import { MetricSamplerService } from './services/metric-sampler/metric-sampler.service'
import { MetricStoreService } from './services/metric-store/metric-store.service'
import { PlatformMetricsService } from './services/platform-metrics/platform-metrics.service'
import { TraceQueryService } from './services/trace-query/trace-query.service'

/**
 * Platform operational metrics — the JSON summary, the Prometheus scrape, the
 * persisted history, saved dashboards and the trace explorer.
 *
 * The counts come from the global tables (read-only) and the fleet/backup/
 * certificate facts from the services that own them. The clients port is bound
 * to the ONE `@Global()` registry with `useExisting`, like every other screen.
 *
 * ── WHY THE STATEFUL SERVICES ARE BUILT WITH `useFactory` ───────────────────
 * The store, sampler and trace services take options (a clock, an env snapshot)
 * as a constructor argument with a default. Nest cannot inject that parameter,
 * so the module builds them exactly as the shape documents: `new Tag.live()`.
 * The dashboard service has no state and stays a plain `useClass`.
 *
 * ── WHY THE SAMPLER IS EXPORTED ────────────────────────────────────────────
 * The standalone platform worker schedules `platform.metrics.sample`; the API
 * process registers no sampler loop. Exporting the tag keeps it reachable from
 * the worker context and tests. The sampler writes platform series every tick
 * and attempts the container leg honestly; see its header for the credential
 * constraint.
 */
export class PlatformMetricsModule extends createModuleContext(
    {
        controllers: [
            PlatformMetricsController,
            PlatformMetricsSummaryController,
            MetricQueryController,
            MetricDashboardsController,
            TraceExplorerController,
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
            {
                provide: MetricStoreRepository,
                useClass: MetricStoreRepository.live,
            },
            {
                provide: MetricStoreService,
                useFactory: () => new MetricStoreService.live(),
            },
            {
                provide: MetricDashboardService,
                useClass: MetricDashboardService.live,
            },
            {
                provide: TraceQueryService,
                useFactory: () => new TraceQueryService.live(),
            },
            {
                provide: MetricSamplerService,
                useFactory: () => new MetricSamplerService.live(),
            },
        ],
        /**
         * The alerts evaluator composes this snapshot to derive platform alerts.
         * Exporting the service AND the collaborators its `snapshot` requirement
         * names is what lets the importer satisfy the Effect context instead of
         * reaching into this module's private container.
         *
         * The history/dashboard/trace readers are the same rule for the screens
         * this module now serves.
         */
        exports: [
            PlatformMetricsService,
            PlatformMetricsRepository,
            PlatformMetricsClientsPort,
            MetricStoreService,
            // The alert evaluator reads the newest platform sample through this
            // tag (`readsForEvaluator`), so it is exported beside the service.
            MetricStoreRepository,
            MetricDashboardService,
            TraceQueryService,
            MetricSamplerService,
        ],
    },
    ServiceClients,
    PlatformSecret
) {}
