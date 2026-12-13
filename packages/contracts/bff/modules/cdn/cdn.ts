/**
 * CDN configuration and purges — `/edge` (CDN section).
 *
 * The runtime owns the configuration rows, the published-host fact and the
 * purge ledger. These procedures are the runtime's own contract re-exported, so
 * the screen cannot soften a `refused` purge into a success.
 *
 * Re-exported through this package (not the runtime barrel) so dashboard types
 * and the oRPC client speak one contract. The BFF contract barrel is a handoff
 * item in `docs/feature-wave/B10-edge-cdn-integration.md`.
 */
export {
    CDN_MAX_TTL_SECONDS,
    cdnCacheRuleSchema,
    cdnConfigurationCreateBodySchema,
    cdnConfigurationCreateContract,
    cdnConfigurationDeleteContract,
    cdnConfigurationGetContract,
    cdnConfigurationListContract,
    cdnConfigurationListSchema,
    cdnConfigurationSchema,
    cdnConfigurationUpdateBodySchema,
    cdnConfigurationUpdateContract,
    cdnContract,
    cdnHostSchema,
    cdnHostStatusSchema,
    cdnProviderSchema,
    cdnPurgeBodySchema,
    cdnPurgeContract,
    cdnPurgeKindSchema,
    cdnPurgeOutcomeSchema,
    cdnPurgeReasonCodeSchema,
    cdnPurgeResultSchema,
    cdnPurgeSchema,
    cdnPurgesContract,
    cdnPurgesSchema,
    cdnStatusContract,
    cdnStatusSchema,
} from '@deployer/runtime-contracts/modules/cdn'

export type {
    CdnCacheRule,
    CdnConfiguration,
    CdnConfigurationCreateBody,
    CdnConfigurationList,
    CdnConfigurationUpdateBody,
    CdnContract,
    CdnHostStatus,
    CdnProvider,
    CdnPurge,
    CdnPurgeBody,
    CdnPurgeKind,
    CdnPurgeOutcome,
    CdnPurgeReasonCode,
    CdnPurgeResult,
    CdnPurges,
    CdnStatus,
} from '@deployer/runtime-contracts/modules/cdn'
