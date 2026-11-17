import { createModuleContext } from '@deployer/nest-effect'
import { SystemMetricsLayer } from '@deployer/system-metrics'

/**
 * Provides the machine-metrics service under its own tag.
 *
 * The package's definition is registered rather than a `useFactory` calling `new SystemMetrics.live()`:
 * the layer builds it, and callers inject the tag and run its Effects.
 */
export class SystemMetricsModule extends createModuleContext({
    providers: [SystemMetricsLayer],
    exports: [SystemMetricsLayer],
}) {}
