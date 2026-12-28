import { and, asc, desc, eq, isNotNull, sql } from 'drizzle-orm'
import { Context, Effect } from 'effect'

import { previewEnvironments } from '@deployer/schema/global/fleet/deployment'
import {
    giteaApps,
    giteaWebhookEvents,
} from '@deployer/schema/global/fleet/gitea-provider'
import { storage } from '@deployer/shared/core/modules/database/storage'
import {
    PeerReads,
    projectInternalReadsContract,
    requirePeerReads,
    runtimeInternalReadsContract,
} from '@deployer/shared/core/modules/peer-reads/index'

import { FleetDb } from '@/core/database/fleet-db'

/** A configured account whose secret can verify a Gitea webhook delivery. */
export type GiteaWebhookAccount = {
    id: string
    url: string
    webhookSecret: string
}

/** The account and decrypted token an API call (commit status, PR comment) authenticates with. */
export type GiteaPreviewAccount = {
    id: string
    url: string
    accessToken: string
}

/** The last delivery the account received, as the provider screen shows it. */
export type GiteaLastDelivery = {
    deliveryId: string
    event: string
    receivedAt: Date
}

type GiteaAppInsert = typeof giteaApps.$inferInsert

/** Trailing slashes and host case never identify a different Gitea instance. */
function normalizeUrl(url: string): string {
    return url.trim().toLowerCase().replace(/\/+$/, '')
}

/** True when `projectUrl` is the account itself or a project below it (not a sibling host). */
export function isUnderGiteaAccount(
    projectUrl: string,
    accountUrl: string
): boolean {
    const project = normalizeUrl(projectUrl)
    const account = normalizeUrl(accountUrl)
    return project === account || project.startsWith(`${account}/`)
}

/**
 * The single data-access layer for Gitea accounts. Drizzle only: no constructor DI, every method
 * yields `FleetDb` when it runs.
 */
export class GiteaAppsStoreImpl {
    constructor(private readonly peer?: PeerReads) {}

    /** List all Gitea accounts, oldest first. The secret itself never leaves the store. */
    list() {
        return Effect.gen(function* () {
            const database = yield* FleetDb
            return yield* storage(database, (db) =>
                db
                    .select({
                        id: giteaApps.id,
                        name: giteaApps.name,
                        url: giteaApps.url,
                        username: giteaApps.username,
                        isActive: giteaApps.isActive,
                        // A SQL expression, not the decrypted secret: the list only needs to say
                        // whether a secret exists, and a projection should not pull ciphertext.
                        webhookConfigured: sql<boolean>`${giteaApps.webhookSecret} is not null`,
                        createdAt: giteaApps.createdAt,
                        updatedAt: giteaApps.updatedAt,
                    })
                    .from(giteaApps)
                    .orderBy(giteaApps.createdAt)
            )
        })
    }

    /** Look up an account by name, to refuse a duplicate. */
    findByName(name: string) {
        return Effect.gen(function* () {
            const database = yield* FleetDb
            return yield* storage(database, (db) =>
                Effect.gen(function* () {
                    const rows = yield* db
                        .select({ id: giteaApps.id })
                        .from(giteaApps)
                        .where(eq(giteaApps.name, name))
                        .limit(1)
                    return rows[0] ?? null
                })
            )
        })
    }

    /** The full account row, including the token/secret, for an authenticated update or API call. */
    findById(id: string) {
        return Effect.gen(function* () {
            const database = yield* FleetDb
            return yield* storage(database, (db) =>
                Effect.gen(function* () {
                    const [row] = yield* db
                        .select()
                        .from(giteaApps)
                        .where(eq(giteaApps.id, id))
                        .limit(1)
                    return row ?? null
                })
            )
        })
    }

    /**
     * The active account whose configured URL is the longest prefix of a repository's web URL.
     * This is the one lookup that returns the decrypted token: only the preview reporter calls
     * it, and the token stays in memory for the outbound request.
     */
    findAccountForRepositoryUrl(repositoryUrl: string) {
        return Effect.gen(function* () {
            const database = yield* FleetDb
            return yield* storage(database, (db) =>
                Effect.gen(function* () {
                    const rows = yield* db
                        .select({
                            id: giteaApps.id,
                            url: giteaApps.url,
                            accessToken: giteaApps.accessToken,
                        })
                        .from(giteaApps)
                        .where(eq(giteaApps.isActive, true))
                    const matches = rows.filter((row) =>
                        isUnderGiteaAccount(repositoryUrl, row.url)
                    )
                    matches.sort(
                        (a, b) =>
                            normalizeUrl(b.url).length -
                            normalizeUrl(a.url).length
                    )
                    return matches[0] ?? null
                })
            )
        })
    }

    /** The first active account, the default when a repo-listing request names none. */
    findFirstActive() {
        return Effect.gen(function* () {
            const database = yield* FleetDb
            return yield* storage(database, (db) =>
                Effect.gen(function* () {
                    const [row] = yield* db
                        .select()
                        .from(giteaApps)
                        .where(eq(giteaApps.isActive, true))
                        .orderBy(asc(giteaApps.createdAt))
                        .limit(1)
                    return row ?? null
                })
            )
        })
    }

    /** Every active account that has a webhook secret, the candidates a delivery can be verified against. */
    findActiveWebhookAccounts() {
        return Effect.gen(function* () {
            const database = yield* FleetDb
            return yield* storage(database, (db) =>
                Effect.gen(function* () {
                    const rows = yield* db
                        .select({
                            id: giteaApps.id,
                            url: giteaApps.url,
                            webhookSecret: giteaApps.webhookSecret,
                        })
                        .from(giteaApps)
                        .where(
                            and(
                                eq(giteaApps.isActive, true),
                                isNotNull(giteaApps.webhookSecret)
                            )
                        )
                    return rows.flatMap((row) =>
                        row.webhookSecret === null || row.webhookSecret === ''
                            ? []
                            : [
                                  {
                                      id: row.id,
                                      url: row.url,
                                      webhookSecret: row.webhookSecret,
                                  },
                              ]
                    )
                })
            )
        })
    }

    /** Create a Gitea account row. */
    create(input: {
        name: string
        url: string
        username: string | null
        accessToken: string
        webhookSecret?: string
    }) {
        return Effect.gen(function* () {
            const database = yield* FleetDb
            return yield* storage(database, (db) =>
                Effect.gen(function* () {
                    const [row] = yield* db
                        .insert(giteaApps)
                        .values({
                            name: input.name,
                            url: input.url,
                            username: input.username,
                            accessToken: input.accessToken,
                            webhookSecret: input.webhookSecret ?? null,
                            isActive: true,
                        })
                        .returning()
                    return row ?? null
                })
            )
        })
    }

    /** Update an account. `webhookSecret: null` clears it (webhooks then fail closed). */
    updateById(id: string, values: Partial<GiteaAppInsert>) {
        return Effect.gen(function* () {
            const database = yield* FleetDb
            return yield* storage(database, (db) =>
                Effect.gen(function* () {
                    const [row] = yield* db
                        .update(giteaApps)
                        .set({ ...values, updatedAt: new Date() })
                        .where(eq(giteaApps.id, id))
                        .returning()
                    return row ?? null
                })
            )
        })
    }

    /** Delete a Gitea account row by id. Returns the removed id or null. */
    deleteById(id: string) {
        return Effect.gen(function* () {
            const database = yield* FleetDb
            return yield* storage(database, (db) =>
                Effect.gen(function* () {
                    const removed = yield* db
                        .delete(giteaApps)
                        .where(eq(giteaApps.id, id))
                        .returning({ id: giteaApps.id })
                    return removed[0] ?? null
                })
            )
        })
    }

    // ─── Webhook runtime ────────────────────────────────────────────────────

    /**
     * Find every platform service mapped to a repository source URL — the webhook-to-service
     * bridge. Matches `providerConfig.sourceUrl` normalized (trimmed, lowercased, trailing
     * slashes stripped), the same rule the GitHub and GitLab stores use. A repository can be
     * linked to several services (a monorepo), so every match is returned.
     */
    findServicesBySourceUrl(sourceUrl: string, projectId?: string) {
        const peerReads = this.peer
        return Effect.gen(function* () {
            const peer = yield* requirePeerReads(peerReads)
            const { services } = yield* peer.call(
                'project',
                projectInternalReadsContract,
                (client) =>
                    client.serviceRefs({
                        providerId: 'gitea',
                        ...(projectId === undefined ? {} : { projectId }),
                        limit: 500,
                    })
            )
            const normalized = sourceUrl
                .trim()
                .toLowerCase()
                .replace(/\/+$/, '')
            return services.filter((row) => {
                const source = (
                    row.providerConfig as { sourceUrl?: string } | null
                )?.sourceUrl
                return (
                    source !== undefined &&
                    typeof source === 'string' &&
                    source.trim().toLowerCase().replace(/\/+$/, '') ===
                        normalized
                )
            })
        })
    }

    /**
     * Atomically claim a Gitea delivery. The unique index on `delivery_id` makes the first
     * INSERT the claim; a retry conflicts (ON CONFLICT DO NOTHING) and answers false. Survives
     * process restarts, exactly like the GitHub and GitLab ledgers.
     */
    claimWebhookDelivery(input: {
        appId: string | null
        event: string
        deliveryId: string
        payload: unknown
    }) {
        return Effect.gen(function* () {
            const database = yield* FleetDb
            return yield* storage(database, (db) =>
                Effect.gen(function* () {
                    const [row] = yield* db
                        .insert(giteaWebhookEvents)
                        .values({
                            giteaAppId: input.appId,
                            event: input.event,
                            deliveryId: input.deliveryId,
                            payload: input.payload,
                            processed: false,
                        })
                        .onConflictDoNothing({
                            target: giteaWebhookEvents.deliveryId,
                        })
                        .returning({ id: giteaWebhookEvents.id })
                    return row !== undefined
                })
            )
        })
    }

    /** The newest delivery recorded for an account, for the provider screen's status line. */
    findLastDelivery(appId: string) {
        return Effect.gen(function* () {
            const database = yield* FleetDb
            return yield* storage(database, (db) =>
                Effect.gen(function* () {
                    const [row] = yield* db
                        .select({
                            deliveryId: giteaWebhookEvents.deliveryId,
                            event: giteaWebhookEvents.event,
                            receivedAt: giteaWebhookEvents.createdAt,
                        })
                        .from(giteaWebhookEvents)
                        .where(eq(giteaWebhookEvents.giteaAppId, appId))
                        .orderBy(desc(giteaWebhookEvents.createdAt))
                        .limit(1)
                    return row ?? null
                })
            )
        })
    }

    /**
     * The newest active preview across the Gitea services that clone from this account. A
     * service is linked by `providerConfig.sourceUrl`; the account is the host/namespace prefix.
     * Null when no service under the account has a preview.
     */
    findLastPreviewUrl(accountUrl: string) {
        const peerReads = this.peer
        return Effect.gen(function* () {
            const peer = yield* requirePeerReads(peerReads)
            const { services } = yield* peer.call(
                'project',
                projectInternalReadsContract,
                (client) =>
                    client.serviceRefs({
                        providerId: 'gitea',
                        limit: 500,
                    })
            )
            const serviceIds = services
                .filter((row) => {
                    if (row.providerId !== 'gitea') return false
                    const source = (
                        row.providerConfig as {
                            sourceUrl?: unknown
                        } | null
                    )?.sourceUrl
                    return (
                        typeof source === 'string' &&
                        source.trim() !== '' &&
                        isUnderGiteaAccount(source, accountUrl)
                    )
                })
                .map((row) => row.id)
            if (serviceIds.length === 0) return null

            const database = yield* FleetDb
            const previews = yield* storage(database, (db) =>
                db
                    .select({
                        fullDomain: previewEnvironments.fullDomain,
                        deploymentId: previewEnvironments.deploymentId,
                    })
                    .from(previewEnvironments)
                    .where(eq(previewEnvironments.isActive, true))
                    .orderBy(desc(previewEnvironments.createdAt))
            )
            if (previews.length === 0) return null

            const deploymentServiceIds = new Map<string, string>()
            const deploymentIds = [
                ...new Set(previews.map((preview) => preview.deploymentId)),
            ]
            for (let index = 0; index < deploymentIds.length; index += 500) {
                const { rows } = yield* peer.call(
                    'runtime',
                    runtimeInternalReadsContract,
                    (client) =>
                        client.deploymentsByIds({
                            ids: deploymentIds.slice(index, index + 500),
                        })
                )
                for (const row of rows) {
                    deploymentServiceIds.set(row.id, row.serviceId)
                }
            }
            const wanted = new Set(serviceIds)
            const preview = previews.find((candidate) => {
                const serviceId = deploymentServiceIds.get(
                    candidate.deploymentId
                )
                return serviceId !== undefined && wanted.has(serviceId)
            })
            if (preview === undefined) return null
            return /^https?:\/\//.test(preview.fullDomain)
                ? preview.fullDomain
                : `https://${preview.fullDomain}`
        })
    }
}

/** The store's public surface is exactly the implementation's methods. */
export type GiteaAppsStoreShape = GiteaAppsStoreImpl

/** Effect key = NestJS token. */
export class GiteaAppsStore extends Context.Service<
    GiteaAppsStore,
    GiteaAppsStoreShape
>()('fleet/GiteaAppsStore') {
    /** Resolves the requirements the methods name when a call runs. */
    static readonly live: GiteaAppsStoreShape = new GiteaAppsStoreImpl()
}
