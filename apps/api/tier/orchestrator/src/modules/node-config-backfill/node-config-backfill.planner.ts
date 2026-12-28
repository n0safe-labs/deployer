import type { NodeConfigRow } from '@deployer/node-state'
import type {
    NodeRecord,
    NodeRecordConfig,
} from '@deployer/shared/core/modules/mesh/services/node-record.client'

/**
 * Fill-only-missing backfill patch for the agent's node record.
 *
 * Whitelist copied from the local row (and only when the agent field is missing/null/empty):
 * `nodeId`, `strategy`, `setupState`, `deployerVersion`, `upgradedAtVersion`, `meshUrlsSnapshot`,
 * `databaseUrl`, `databaseProvisioning`, `swarmConfig` (the full shape, including `joinToken`,
 * because the configure contract's nested schema requires it), the platform-secret ring (only
 * when the agent has no current secret and the local generation is not lower), `scanConfig`,
 * `postSetupFlags`.
 *
 * `swarmConfig.joinToken` is copied only when the agent has no swarmConfig at all; the agent's
 * projection writer excludes it, so the projection file stays joinToken-free.
 *
 * Deliberately excluded:
 * - `peerServiceToken`, `peerServiceTokenExpiresAt`: secret surface, never sent and never in the
 *   projection.
 * - `configuredAt`, `updatedAt`: omitted from the configure contract; the agent stamps both.
 * - `mesh`: not present in `node_config`.
 *
 * Existing agent values are never overwritten (including `swarmConfig`). An existing agent
 * platform-secret ring (any non-empty `platformSecret` or `platformSecretPrevious`) is never
 * replaced, regardless of local value/generation.
 */
type NodeConfigBackfillPatch = {
    -readonly [K in keyof NodeRecordConfig]?: NodeRecordConfig[K]
}

export const planNodeConfigBackfill = (input: {
    readonly local: NodeConfigRow | null
    readonly agent: NodeRecord | null
}): Partial<NodeRecordConfig> => {
    const { local, agent } = input
    if (local === null || agent === null) return {}

    const current = agent.config
    const patch: NodeConfigBackfillPatch = {}
    const missing = (value: unknown): boolean =>
        value === null ||
        value === undefined ||
        (typeof value === 'string' && value.trim().length === 0)

    if (missing(current?.nodeId) && hasText(local.nodeId))
        patch.nodeId = local.nodeId

    if (current === null || missing(current.strategy))
        patch.strategy = local.strategy

    if (
        (current === null || missing(current.setupState)) &&
        local.setupState.trim().length > 0
    )
        patch.setupState = local.setupState

    if (missing(current?.deployerVersion) && hasText(local.deployerVersion))
        patch.deployerVersion = local.deployerVersion

    if (missing(current?.upgradedAtVersion) && hasText(local.upgradedAtVersion))
        patch.upgradedAtVersion = local.upgradedAtVersion

    if (missing(current?.databaseUrl) && hasText(local.databaseUrl))
        patch.databaseUrl = local.databaseUrl

    if (
        missing(current?.databaseProvisioning) &&
        (local.databaseProvisioning === 'local' ||
            local.databaseProvisioning === 'external')
    )
        patch.databaseProvisioning = local.databaseProvisioning

    if (
        (current === null || current.meshUrlsSnapshot.length === 0) &&
        Array.isArray(local.meshUrlsSnapshot) &&
        local.meshUrlsSnapshot.length > 0
    )
        patch.meshUrlsSnapshot = [...local.meshUrlsSnapshot]

    if (
        (current?.swarmConfig === null || current?.swarmConfig === undefined) &&
        local.swarmConfig !== null
    )
        patch.swarmConfig = {
            mode: local.swarmConfig.mode,
            policy: local.swarmConfig.policy,
            advertiseAddr: local.swarmConfig.advertiseAddr,
            joinToken: local.swarmConfig.joinToken,
            joinAddrs: [...local.swarmConfig.joinAddrs],
        }

    const localSecret = hasText(local.platformSecret)
        ? local.platformSecret
        : null
    const agentHasSecret = hasText(current?.platformSecret)
    const agentHasRing =
        agentHasSecret || (current?.platformSecretPrevious.length ?? 0) > 0
    const localGeneration = local.platformSecretGeneration
    const agentGeneration = current?.platformSecretGeneration ?? 1
    if (
        !agentHasRing &&
        localSecret !== null &&
        localGeneration >= agentGeneration
    ) {
        patch.platformSecret = localSecret
        patch.platformSecretUpdatedAt = local.platformSecretUpdatedAt
        patch.platformSecretGeneration = localGeneration
        patch.platformSecretPrevious = (local.platformSecretPrevious ?? []).map(
            (entry) => ({ generation: entry.generation, value: entry.value })
        )
    }

    if (current?.scanConfig === null || current?.scanConfig === undefined) {
        if (local.scanConfig !== null)
            patch.scanConfig = {
                autoScan: local.scanConfig.autoScan,
                scanners: [...local.scanConfig.scanners],
            }
    }

    const agentFlags = current?.postSetupFlags
    if (
        (agentFlags === null ||
            agentFlags === undefined ||
            Object.keys(agentFlags).length === 0) &&
        local.postSetupFlags !== null &&
        Object.keys(local.postSetupFlags).length > 0
    )
        patch.postSetupFlags = { ...local.postSetupFlags }

    return patch
}

const hasText = (value: unknown): value is string =>
    typeof value === 'string' && value.trim().length > 0
