import { defineResource } from '@deployer/nest-effect'

/**
 * The fleet's vocabulary for access: the cluster, its nodes, the mesh, and the provider/edge configuration under them.
 *
 * All of them are platform resources. A node belongs to the platform, not to a project, so there is no lineage to walk
 * and the permission is granted on the platform scope (`node:operate`, `cluster:read`, …). The same holds for the
 * credentials in a provider app, the DNS accounts, the edge and the platform settings: there is no project to scope
 * them to.
 */
export const Cluster = defineResource('cluster', { scope: 'platform' })
export const Node = defineResource('node', { scope: 'platform' })
export const Mesh = defineResource('mesh', { scope: 'platform' })
/** Code-provider and container-registry accounts: the credential-bearing integrations deployments pull from. */
export const Registry = defineResource('registry', { scope: 'platform' })
/** DNS accounts (Cloudflare and friends): the API tokens that own zones and tunnels. */
export const DnsProvider = defineResource('dns.provider', { scope: 'platform' })
/** The public lane: its provider, tunnels, ingress lanes and the mesh members it exposes. */
export const Edge = defineResource('edge', { scope: 'platform' })
/** Platform configuration that is not a cluster, node or provider: the managed web console and app instances. */
export const Settings = defineResource('settings', { scope: 'platform' })

/** The edge's typed middleware configuration (definitions, scoped values, chains). */
export const Ingress = defineResource('ingress', { scope: 'platform' })

/** Cloud accounts and the machines they provision: credentials and money. */
export const Cloud = defineResource('cloud', { scope: 'platform' })
