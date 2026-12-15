/**
 * Log drains — Settings → Log drains.
 *
 * The runtime owns the drain rows, the bounded queue, the destination adapters and
 * the delivery ledger. These procedures are the screen's surface and are deliberately
 * the runtime's own contract: the BFF forwards the caller and reshapes nothing, so the
 * console cannot drift from what the runtime actually sends.
 */
export {
    logDrainContract as logDrainsContract,
    logDrainCreateBodySchema,
    logDrainCreateContract,
    logDrainDeleteContract,
    logDrainDeleteResultSchema,
    logDrainDeliveriesContract,
    logDrainDeliveriesSchema,
    logDrainDeliveryQuerySchema,
    logDrainDeliverySchema,
    logDrainDeliveryStatusSchema,
    logDrainFilterSchema,
    logDrainFilterPatchSchema,
    logDrainFlushContract,
    logDrainFlushResultSchema,
    logDrainHeadersSchema,
    logDrainKindSchema,
    logDrainLevelSchema,
    logDrainListContract,
    logDrainListSchema,
    logDrainQueueStatsSchema,
    logDrainSchema,
    logDrainStatusContract,
    logDrainStatusRowSchema,
    logDrainStatusSchema,
    logDrainTestContract,
    logDrainTestResultSchema,
    logDrainUpdateBodySchema,
    logDrainUpdateContract,
} from '@deployer/runtime-contracts'

export type {
    LogDrain,
    LogDrainCreateBody,
    LogDrainDeliveries,
    LogDrainDelivery,
    LogDrainDeliveryStatus,
    LogDrainFilter,
    LogDrainFilterPatch,
    LogDrainFlushResult,
    LogDrainHeaders,
    LogDrainKind,
    LogDrainLevel,
    LogDrainList,
    LogDrainQueueStats,
    LogDrainStatus,
    LogDrainStatusRow,
    LogDrainTestResult,
    LogDrainUpdateBody,
} from '@deployer/runtime-contracts'
