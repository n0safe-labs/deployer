'use client'

import { orpc } from '@/lib/orpc'

/**
 * The cluster setup domain endpoints.
 *
 * Every procedure lives under the composed bff `clusterSetup` namespace and is
 * consumed by Settings → Cluster. Raw join codes are returned by issue only and
 * are kept in component state, never persisted by this layer.
 */
export const clusterSetupEndpoints = {
    getSpec: orpc.clusterSetup.getSpec,
    listRevisions: orpc.clusterSetup.listRevisions,
    reviseSpec: orpc.clusterSetup.reviseSpec,
    issueJoinCode: orpc.clusterSetup.issueJoinCode,
    previewJoinCode: orpc.clusterSetup.previewJoinCode,
    revokeJoinCode: orpc.clusterSetup.revokeJoinCode,
} as const

export type ClusterSetupEndpoints = typeof clusterSetupEndpoints
