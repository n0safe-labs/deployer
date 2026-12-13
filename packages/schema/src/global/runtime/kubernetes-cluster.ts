import { sql } from 'drizzle-orm'
import {
    boolean,
    index,
    pgTable,
    text,
    timestamp,
    uniqueIndex,
    uuid,
} from 'drizzle-orm/pg-core'

import { encryptedText } from '../../codecs/codec-registry'

/**
 * The Kubernetes clusters the runtime can deploy to (B05).
 *
 * One row per cluster connection. `api_url` is the control-plane endpoint, the
 * `token`/`ca_cert` pair is sealed at rest by the schema codec, and a read model
 * NEVER carries either column — only `hasToken`/`hasCaCert` booleans.
 *
 * `auth_mode = 'service-account'` is the in-cluster shape: the row carries no
 * token, and the runner reads the mounted service-account token/CA when it
 * resolves the cluster. `token` mode must carry a token (enforced by the DB
 * check as well as the service).
 *
 * `default_cluster` is a partial unique index: at most one row may be true, so
 * "the default cluster" is a fact, not a convention. `status` is the last probe
 * result, never a claim about reachability made by a deploy.
 */
export const KUBERNETES_CLUSTER_AUTH_MODES = [
    'token',
    'service-account',
] as const
export type KubernetesClusterAuthMode =
    (typeof KUBERNETES_CLUSTER_AUTH_MODES)[number]

export const KUBERNETES_CLUSTER_STATUSES = [
    'pending',
    'ready',
    'unreachable',
    'disabled',
] as const
export type KubernetesClusterStatus =
    (typeof KUBERNETES_CLUSTER_STATUSES)[number]

export const kubernetesClusters = pgTable(
    'kubernetes_clusters',
    {
        id: uuid('id').primaryKey().defaultRandom(),
        /** Unique, operator-facing name. */
        name: text('name').notNull(),
        /** Control-plane API endpoint (absolute http/https, no credentials). */
        apiUrl: text('api_url').notNull(),
        namespace: text('namespace').notNull().default('default'),
        authMode: text('auth_mode')
            .$type<KubernetesClusterAuthMode>()
            .notNull()
            .default('token'),
        /** Sealed bearer token; null for `service-account` (the pod mount is the credential). */
        token: encryptedText('token'),
        /** Sealed cluster CA bundle; null means the system trust store. */
        caCert: encryptedText('ca_cert'),
        /** Public base URL the platform ingress can dial, when one exists. */
        routeBaseUrl: text('route_base_url'),
        /** Ingress class used for a generated Ingress (`nginx`, `traefik`, …). */
        ingressClass: text('ingress_class'),
        /** Gateway API parent, when the cluster routes through a Gateway. */
        gatewayName: text('gateway_name'),
        gatewayNamespace: text('gateway_namespace'),
        /** StorageClass for generated PVCs; null lets the cluster default decide. */
        storageClass: text('storage_class'),
        defaultCluster: boolean('default_cluster').notNull().default(false),
        status: text('status')
            .$type<KubernetesClusterStatus>()
            .notNull()
            .default('pending'),
        /** Bounded, credential-free sentence from the last failed probe. */
        lastError: text('last_error'),
        lastCheckedAt: timestamp('last_checked_at', { withTimezone: true }),
        createdAt: timestamp('created_at', { withTimezone: true })
            .notNull()
            .defaultNow(),
        updatedAt: timestamp('updated_at', { withTimezone: true })
            .notNull()
            .defaultNow()
            .$onUpdate(() => new Date()),
    },
    (table) => [
        uniqueIndex('kubernetes_clusters_name_unique').on(table.name),
        uniqueIndex('kubernetes_clusters_default_unique')
            .on(table.defaultCluster)
            .where(sql`${table.defaultCluster} = true`),
        index('kubernetes_clusters_status_idx').on(table.status),
    ]
)

export type KubernetesClusterRow = typeof kubernetesClusters.$inferSelect
export type KubernetesClusterInsert = typeof kubernetesClusters.$inferInsert
