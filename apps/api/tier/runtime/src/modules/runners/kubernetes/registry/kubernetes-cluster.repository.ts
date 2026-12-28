import { and, asc, desc, eq, ne, sql } from 'drizzle-orm'
import { Context, Effect } from 'effect'

import {
    kubernetesClusters,
    type KubernetesClusterAuthMode,
    type KubernetesClusterInsert,
    type KubernetesClusterStatus,
    type KubernetesClusterRow,
} from '@deployer/schema/global/runtime/kubernetes-cluster'
import {
    DatabasePort,
    storage,
} from '@deployer/shared/core/modules/database/storage'

import { RuntimeInvalid } from '../../../../core/runtime.errors'

/**
 * The registry's read model. It never carries `token` or `ca_cert`; the two
 * `has*` booleans are all a list screen may know about the sealed columns.
 */
export type KubernetesClusterView = {
    readonly id: string
    readonly name: string
    readonly apiUrl: string
    readonly namespace: string
    readonly authMode: KubernetesClusterAuthMode
    readonly hasToken: boolean
    readonly hasCaCert: boolean
    readonly routeBaseUrl: string | null
    readonly ingressClass: string | null
    readonly gatewayName: string | null
    readonly gatewayNamespace: string | null
    readonly storageClass: string | null
    readonly defaultCluster: boolean
    readonly status: KubernetesClusterStatus
    readonly lastError: string | null
    readonly lastCheckedAt: string | null
    readonly createdAt: string
    readonly updatedAt: string
}

/** The only shape that opens the sealed columns; internal use, never returned by a procedure. */
export type KubernetesClusterCredentials = {
    readonly token: string | null
    readonly caCert: string | null
}

export type KubernetesClusterProbeResult = {
    readonly status: KubernetesClusterStatus
    readonly lastError: string | null
    readonly lastCheckedAt: Date
}

/**
 * Public columns only. `token`/`ca_cert` are deliberately absent: their
 * presence is probed as a boolean SQL expression on the PHYSICAL column, so the
 * codec never opens them on a list/read. `credentials(id)` is the only query
 * that selects the sealed values.
 */
const clusterColumns = {
    id: kubernetesClusters.id,
    name: kubernetesClusters.name,
    apiUrl: kubernetesClusters.apiUrl,
    namespace: kubernetesClusters.namespace,
    authMode: kubernetesClusters.authMode,
    hasToken: sql<boolean>`(${kubernetesClusters.token} IS NOT NULL AND ${kubernetesClusters.token} <> '')`,
    hasCaCert: sql<boolean>`(${kubernetesClusters.caCert} IS NOT NULL AND ${kubernetesClusters.caCert} <> '')`,
    routeBaseUrl: kubernetesClusters.routeBaseUrl,
    ingressClass: kubernetesClusters.ingressClass,
    gatewayName: kubernetesClusters.gatewayName,
    gatewayNamespace: kubernetesClusters.gatewayNamespace,
    storageClass: kubernetesClusters.storageClass,
    defaultCluster: kubernetesClusters.defaultCluster,
    status: kubernetesClusters.status,
    lastError: kubernetesClusters.lastError,
    lastCheckedAt: kubernetesClusters.lastCheckedAt,
    createdAt: kubernetesClusters.createdAt,
    updatedAt: kubernetesClusters.updatedAt,
}

type KubernetesClusterSelectedRow = Omit<
    KubernetesClusterRow,
    'token' | 'caCert'
> & {
    readonly hasToken: boolean
    readonly hasCaCert: boolean
}

function toView(row: KubernetesClusterSelectedRow): KubernetesClusterView {
    return {
        id: row.id,
        name: row.name,
        apiUrl: row.apiUrl,
        namespace: row.namespace,
        authMode: row.authMode,
        hasToken: row.hasToken,
        hasCaCert: row.hasCaCert,
        routeBaseUrl: row.routeBaseUrl,
        ingressClass: row.ingressClass,
        gatewayName: row.gatewayName,
        gatewayNamespace: row.gatewayNamespace,
        storageClass: row.storageClass,
        defaultCluster: row.defaultCluster,
        status: row.status,
        lastError: row.lastError,
        lastCheckedAt: row.lastCheckedAt?.toISOString() ?? null,
        createdAt: row.createdAt.toISOString(),
        updatedAt: row.updatedAt.toISOString(),
    }
}

function messageOf(cause: unknown): string {
    return cause instanceof Error ? cause.message : String(cause)
}

export type KubernetesClusterRepositoryRequirements = DatabasePort

export type KubernetesClusterRepositoryShape = {
    readonly list: () => Effect.Effect<
        KubernetesClusterView[],
        RuntimeInvalid,
        KubernetesClusterRepositoryRequirements
    >
    readonly findById: (
        id: string
    ) => Effect.Effect<
        KubernetesClusterView | null,
        RuntimeInvalid,
        KubernetesClusterRepositoryRequirements
    >
    readonly credentials: (
        id: string
    ) => Effect.Effect<
        KubernetesClusterCredentials | null,
        RuntimeInvalid,
        KubernetesClusterRepositoryRequirements
    >
    readonly insert: (
        input: KubernetesClusterInsert
    ) => Effect.Effect<
        KubernetesClusterView,
        RuntimeInvalid,
        KubernetesClusterRepositoryRequirements
    >
    readonly update: (
        id: string,
        patch: Partial<Omit<KubernetesClusterInsert, 'id' | 'createdAt'>>
    ) => Effect.Effect<
        KubernetesClusterView | null,
        RuntimeInvalid,
        KubernetesClusterRepositoryRequirements
    >
    readonly remove: (
        id: string
    ) => Effect.Effect<
        boolean,
        RuntimeInvalid,
        KubernetesClusterRepositoryRequirements
    >
    readonly clearDefault: (
        exceptId?: string
    ) => Effect.Effect<
        void,
        RuntimeInvalid,
        KubernetesClusterRepositoryRequirements
    >
    readonly setProbeResult: (
        id: string,
        result: KubernetesClusterProbeResult
    ) => Effect.Effect<
        KubernetesClusterView | null,
        RuntimeInvalid,
        KubernetesClusterRepositoryRequirements
    >
    /** The current default row, if one exists. */
    readonly findDefault: () => Effect.Effect<
        KubernetesClusterView | null,
        RuntimeInvalid,
        KubernetesClusterRepositoryRequirements
    >
}

class KubernetesClusterRepositoryImpl implements KubernetesClusterRepositoryShape {
    list(): ReturnType<KubernetesClusterRepositoryShape['list']> {
        return Effect.gen(function* () {
            const database = yield* DatabasePort
            return yield* storage(database, (db) =>
                Effect.gen(function* () {
                    const rows = yield* db
                        .select(clusterColumns)
                        .from(kubernetesClusters)
                        .orderBy(
                            desc(kubernetesClusters.defaultCluster),
                            asc(kubernetesClusters.name)
                        )
                    return rows.map(toView)
                })
            ).pipe(
                Effect.catch((cause) =>
                    Effect.fail(
                        new RuntimeInvalid({
                            reason: `Could not read the Kubernetes clusters: ${messageOf(cause)}`,
                        })
                    )
                )
            )
        })
    }

    findById(
        id: string
    ): ReturnType<KubernetesClusterRepositoryShape['findById']> {
        return Effect.gen(function* () {
            const database = yield* DatabasePort
            return yield* storage(database, (db) =>
                Effect.gen(function* () {
                    const rows = yield* db
                        .select(clusterColumns)
                        .from(kubernetesClusters)
                        .where(eq(kubernetesClusters.id, id))
                        .limit(1)
                    const row = rows[0]
                    return row === undefined ? null : toView(row)
                })
            ).pipe(
                Effect.catch((cause) =>
                    Effect.fail(
                        new RuntimeInvalid({
                            reason: `Could not read the Kubernetes cluster '${id}': ${messageOf(cause)}`,
                        })
                    )
                )
            )
        })
    }

    credentials(
        id: string
    ): ReturnType<KubernetesClusterRepositoryShape['credentials']> {
        return Effect.gen(function* () {
            const database = yield* DatabasePort
            return yield* storage(database, (db) =>
                Effect.gen(function* () {
                    const rows = yield* db
                        .select({
                            token: kubernetesClusters.token,
                            caCert: kubernetesClusters.caCert,
                        })
                        .from(kubernetesClusters)
                        .where(eq(kubernetesClusters.id, id))
                        .limit(1)
                    return rows[0] ?? null
                })
            ).pipe(
                Effect.catch((cause) =>
                    Effect.fail(
                        new RuntimeInvalid({
                            reason: `Could not read the Kubernetes cluster credentials: ${messageOf(cause)}`,
                        })
                    )
                )
            )
        })
    }

    insert(
        input: KubernetesClusterInsert
    ): ReturnType<KubernetesClusterRepositoryShape['insert']> {
        return Effect.gen(function* () {
            const database = yield* DatabasePort
            const row = yield* storage(database, (db) =>
                Effect.gen(function* () {
                    const rows = yield* db
                        .insert(kubernetesClusters)
                        .values(input)
                        .returning(clusterColumns)
                    return rows[0] ?? null
                })
            ).pipe(
                Effect.catch((cause) =>
                    Effect.fail(
                        new RuntimeInvalid({
                            reason: `Could not create the Kubernetes cluster: ${messageOf(cause)}`,
                        })
                    )
                )
            )
            if (row === null) {
                return yield* Effect.fail(
                    new RuntimeInvalid({
                        reason: 'The Kubernetes cluster row was not created',
                    })
                )
            }
            return toView(row)
        })
    }

    update(
        id: string,
        patch: Partial<Omit<KubernetesClusterInsert, 'id' | 'createdAt'>>
    ): ReturnType<KubernetesClusterRepositoryShape['update']> {
        return Effect.gen(function* () {
            const database = yield* DatabasePort
            return yield* storage(database, (db) =>
                Effect.gen(function* () {
                    const rows = yield* db
                        .update(kubernetesClusters)
                        .set(patch)
                        .where(eq(kubernetesClusters.id, id))
                        .returning(clusterColumns)
                    const row = rows[0]
                    return row === undefined ? null : toView(row)
                })
            ).pipe(
                Effect.catch((cause) =>
                    Effect.fail(
                        new RuntimeInvalid({
                            reason: `Could not update the Kubernetes cluster '${id}': ${messageOf(cause)}`,
                        })
                    )
                )
            )
        })
    }

    remove(id: string): ReturnType<KubernetesClusterRepositoryShape['remove']> {
        return Effect.gen(function* () {
            const database = yield* DatabasePort
            return yield* storage(database, (db) =>
                Effect.gen(function* () {
                    const rows = yield* db
                        .delete(kubernetesClusters)
                        .where(eq(kubernetesClusters.id, id))
                        .returning({ id: kubernetesClusters.id })
                    return rows.length > 0
                })
            ).pipe(
                Effect.catch((cause) =>
                    Effect.fail(
                        new RuntimeInvalid({
                            reason: `Could not delete the Kubernetes cluster '${id}': ${messageOf(cause)}`,
                        })
                    )
                )
            )
        })
    }

    clearDefault(
        exceptId?: string
    ): ReturnType<KubernetesClusterRepositoryShape['clearDefault']> {
        return Effect.gen(function* () {
            const database = yield* DatabasePort
            return yield* storage(database, (db) =>
                Effect.gen(function* () {
                    yield* db
                        .update(kubernetesClusters)
                        .set({ defaultCluster: false })
                        .where(
                            and(
                                eq(kubernetesClusters.defaultCluster, true),
                                exceptId === undefined
                                    ? undefined
                                    : ne(kubernetesClusters.id, exceptId)
                            )
                        )
                })
            ).pipe(
                Effect.asVoid,
                Effect.catch((cause) =>
                    Effect.fail(
                        new RuntimeInvalid({
                            reason: `Could not clear the previous default Kubernetes cluster: ${messageOf(cause)}`,
                        })
                    )
                )
            )
        })
    }

    setProbeResult(
        id: string,
        result: KubernetesClusterProbeResult
    ): ReturnType<KubernetesClusterRepositoryShape['setProbeResult']> {
        return Effect.gen(function* () {
            const database = yield* DatabasePort
            return yield* storage(database, (db) =>
                Effect.gen(function* () {
                    const rows = yield* db
                        .update(kubernetesClusters)
                        .set({
                            status: result.status,
                            lastError: result.lastError,
                            lastCheckedAt: result.lastCheckedAt,
                        })
                        .where(eq(kubernetesClusters.id, id))
                        .returning(clusterColumns)
                    const row = rows[0]
                    return row === undefined ? null : toView(row)
                })
            ).pipe(
                Effect.catch((cause) =>
                    Effect.fail(
                        new RuntimeInvalid({
                            reason: `Could not record the probe result for Kubernetes cluster '${id}': ${messageOf(cause)}`,
                        })
                    )
                )
            )
        })
    }

    findDefault(): ReturnType<KubernetesClusterRepositoryShape['findDefault']> {
        return Effect.gen(function* () {
            const database = yield* DatabasePort
            return yield* storage(database, (db) =>
                Effect.gen(function* () {
                    const rows = yield* db
                        .select(clusterColumns)
                        .from(kubernetesClusters)
                        .where(eq(kubernetesClusters.defaultCluster, true))
                        .limit(1)
                    const row = rows[0]
                    return row === undefined ? null : toView(row)
                })
            ).pipe(
                Effect.catch((cause) =>
                    Effect.fail(
                        new RuntimeInvalid({
                            reason: `Could not read the default Kubernetes cluster: ${messageOf(cause)}`,
                        })
                    )
                )
            )
        })
    }
}

/**
 * The registry's Drizzle seam. Every method yields `DatabasePort` when it runs, so
 * the service that reads the registry stays a constant with no constructed handle.
 */
export class KubernetesClusterRepository extends Context.Service<
    KubernetesClusterRepository,
    KubernetesClusterRepositoryShape
>()('runtime/KubernetesClusterRepository') {
    static readonly live = KubernetesClusterRepositoryImpl
}
