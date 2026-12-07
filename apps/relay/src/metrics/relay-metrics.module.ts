import { createGlobalModule } from '@deployer/nest-effect'

import { MetricsController } from './metrics.controller'
import { RelayMetrics } from './relay-metrics'

/** One counter registry for the process, plus the Prometheus endpoint. */
export class RelayMetricsModule extends createGlobalModule({
    controllers: [MetricsController],
    providers: [{ provide: RelayMetrics, useClass: RelayMetrics.live }],
    exports: [RelayMetrics],
}) {}
