/**
 * @deployer/system-metrics — this machine's readings as Effect.
 *
 * Framework-free: a Nest app provides the `SystemMetrics` tag from `SystemMetrics.live`.
 */
export { MetricsUnavailable } from './errors'
export { systeminformationProbe } from './probe'
export type { MachineProbe } from './probe'
export type { Readings } from './readings'
export { toSnapshot } from './snapshot'
export { SystemMetricsLayer } from './system-metrics.layer'
export {
    DEFAULT_SNAPSHOT_TTL_MS,
    SystemMetrics,
} from './system-metrics/system-metrics'
export type {
    SystemMetricsOptions,
    SystemMetricsShape,
} from './system-metrics/system-metrics'
