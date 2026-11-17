import { defineResource } from '@deployer/nest-effect'

/**
 * The fleet's vocabulary for access: the cluster, its nodes and the mesh.
 *
 * All three are platform resources. A node belongs to the platform, not to a project, so there is no lineage to walk
 * and the permission is granted on the platform scope (`node:operate`, `cluster:read`, …).
 */
export const Cluster = defineResource('cluster', { scope: 'platform' })
export const Node = defineResource('node', { scope: 'platform' })
export const Mesh = defineResource('mesh', { scope: 'platform' })
