import { defineEffectLayer } from '@n0safe-labs/effect-core'

import { SystemMetrics } from './system-metrics/system-metrics'

/**
 * The machine's readings, as one value a host registers.
 *
 * `requires` is empty on purpose: the probe, the TTL, the clock and the pid all have defaults, and
 * a host that needs different ones builds `SystemMetrics.layer(options)` itself.
 */
export const SystemMetricsLayer = defineEffectLayer({
    name: 'SystemMetrics',
    layer: SystemMetrics.layer(),
    provides: [SystemMetrics],
})
