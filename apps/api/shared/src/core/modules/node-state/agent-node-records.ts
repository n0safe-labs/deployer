import { Effect } from 'effect'

import type {
    NewNodeConfigRow,
    NodeConfigRecordStore,
    NodeConfigRow,
} from '@deployer/node-state'

import {
    readNodeRecord,
    writeNodeRecord,
    type NodeRecord,
    type NodeRecordConfig,
    type NodeRecordOptions,
} from '../mesh/services/node-record.client'

export type AgentNodeRecordsOptions = NodeRecordOptions & {
    /**
     * Hide and refuse to write the raw platform root fields. Projection-mode admin adapters use
     * this so tier apps cannot read or overwrite the agent-held root through the shared adapter.
     */
    readonly omitPlatformSecret?: boolean
}

const withoutPlatformSecret = (
    row: NodeConfigRow | null
): NodeConfigRow | null => {
    if (row === null) return null
    return {
        ...row,
        platformSecret: null,
        platformSecretUpdatedAt: null,
        platformSecretPrevious: [],
    }
}

/**
 * The node's own record, kept by its agent.
 *
 * The agent owns the record, so this is the first home the node-config repository consults: while it
 * answers, the local SQLite file is neither read nor written; when it stays silent (no agent, an agent
 * that predates the record, a timeout) the file remains the source, exactly as before.
 */
export function agentNodeRecords(
    options: AgentNodeRecordsOptions = {}
): NodeConfigRecordStore {
    const { omitPlatformSecret = false, ...recordOptions } = options
    const toRow = (record: NodeRecord | null) => {
        const row = record?.config
            ? nodeConfigRowFromRecord(record.config)
            : null
        return omitPlatformSecret ? withoutPlatformSecret(row) : row
    }
    return {
        read: () =>
            readNodeRecord(recordOptions).pipe(
                Effect.orElseSucceed(() => null),
                Effect.map(toRow)
            ),
        write: (row) => {
            const patch = nodeRecordPatchFromRow(row, { omitPlatformSecret })
            return writeNodeRecord(patch, recordOptions).pipe(
                Effect.orElseSucceed(() => null),
                Effect.map(toRow)
            )
        },
    }
}

/**
 * The agent's record as the row the rest of the API reads. `id` is the singleton the local table has
 * always had; an unconfigured record (no platform id yet) answers nothing the file would not, so it is
 * reported as no answer and the file stays the source.
 */
export const nodeConfigRowFromRecord = (
    config: NodeRecordConfig
): NodeConfigRow | null =>
    config.nodeId === null
        ? null
        : {
              id: 1,
              nodeId: config.nodeId,
              strategy: config.strategy,
              setupState: config.setupState,
              deployerVersion: config.deployerVersion,
              upgradedAtVersion: config.upgradedAtVersion,
              meshUrlsSnapshot: [...config.meshUrlsSnapshot],
              databaseUrl: config.databaseUrl,
              databaseProvisioning: config.databaseProvisioning,
              configuredAt: config.configuredAt,
              peerServiceToken: config.peerServiceToken,
              peerServiceTokenExpiresAt: config.peerServiceTokenExpiresAt,
              updatedAt: config.updatedAt,
              platformSecret: config.platformSecret,
              platformSecretUpdatedAt: config.platformSecretUpdatedAt,
              platformSecretGeneration: config.platformSecretGeneration,
              platformSecretPrevious: config.platformSecretPrevious.map(
                  (entry) => ({ ...entry })
              ),
              scanConfig:
                  config.scanConfig === null
                      ? null
                      : {
                            autoScan: config.scanConfig.autoScan,
                            scanners: [...config.scanConfig.scanners],
                        },
              postSetupFlags:
                  config.postSetupFlags === null
                      ? null
                      : { ...config.postSetupFlags },
              swarmConfig:
                  config.swarmConfig === null
                      ? null
                      : {
                            ...config.swarmConfig,
                            joinAddrs: [...config.swarmConfig.joinAddrs],
                        },
          }

/** The row as a patch of the agent's record. `id`, `configuredAt` and `updatedAt` are the agent's to stamp. */
export const nodeRecordPatchFromRow = (
    row: NewNodeConfigRow,
    options: { readonly omitPlatformSecret?: boolean } = {}
): Partial<NodeRecordConfig> => ({
    nodeId: row.nodeId,
    strategy: row.strategy,
    setupState: row.setupState ?? 'not_started',
    deployerVersion: row.deployerVersion ?? null,
    upgradedAtVersion: row.upgradedAtVersion ?? null,
    databaseUrl: row.databaseUrl ?? null,
    databaseProvisioning: row.databaseProvisioning ?? null,
    meshUrlsSnapshot: row.meshUrlsSnapshot ?? [],
    swarmConfig: row.swarmConfig ?? null,
    peerServiceToken: row.peerServiceToken ?? null,
    peerServiceTokenExpiresAt: row.peerServiceTokenExpiresAt ?? null,
    ...(options.omitPlatformSecret === true
        ? {}
        : {
              platformSecret: row.platformSecret ?? null,
              platformSecretUpdatedAt: row.platformSecretUpdatedAt ?? null,
              platformSecretGeneration: row.platformSecretGeneration ?? 1,
              platformSecretPrevious: row.platformSecretPrevious ?? [],
          }),
    scanConfig: row.scanConfig ?? null,
    postSetupFlags: row.postSetupFlags ?? null,
})
