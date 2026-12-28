import { and, desc, eq, isNotNull, sql } from 'drizzle-orm'
import { Context, Effect } from 'effect'

import {
    bitbucketApps,
    bitbucketWebhookEvents,
} from '@deployer/schema/global/fleet/bitbucket-provider'
import { previewEnvironments } from '@deployer/schema/global/fleet/deployment'
import { storage } from '@deployer/shared/core/modules/database/storage'
import {
    PeerReads,
    projectInternalReadsContract,
    requirePeerReads,
    runtimeInternalReadsContract,
} from '@deployer/shared/core/modules/peer-reads/index'

import { FleetDb } from '@/core/database/fleet-db'

/** A configured account whose secret can sign a Bitbucket webhook delivery. */
export type BitbucketWebhookAccount = {
    id: string
    workspace: string
    webhookSecret: string
}

/** The account and decrypted credential an API call (commit status, PR comment) authenticates with. */
export type BitbucketPreviewAccount = {
    id: string
    workspace: string
    username: string | null
    /** `app_password` or `access_token`; decides Basic vs Bearer. */
    authType: string
    accessToken: string
}

/** The last delivery the account received, as the provider screen shows it. */
export type BitbucketLastDelivery = {
    deliveryId: string
    event: string
    receivedAt: Date
}

type BitbucketAppInsert = typeof bitbucketApps.$inferInsert

/** Workspace slugs are case-insensitive; trailing slashes never make a different workspace. */
export function normalizeBitbucketWorkspace(workspace: string): string {
    return workspace.trim().toLowerCase().replace(/^@/, '').replace(/\/+$/, '')
}

/**
 * The account host a repository belongs to: every Bitbucket Cloud repository
 * lives under `https://bitbucket.org/<workspace>/...`.
 */
export function bitbucketAccountUrl(workspace: string): string {
    return `https://bitbucket.org/${normalizeBitbucketWorkspace(workspace)}`
}

/** True when `repositoryUrl` is a repository below the account's workspace. */
export function isUnderBitbucketWorkspace(
    repositoryUrl: string,
    workspace: string
): boolean {
    const normalized = repositoryUrl.trim().toLowerCase()
    const account = bitbucketAccountUrl(workspace)
    return normalized === account || normalized.startsWith(`${account}/`)
}

/**
 * The single data-access layer for Bitbucket Cloud accounts. Drizzle only: no
 * constructor DI, every method yields `FleetDb` when it runs.
 */
export class BitbucketAppsStoreImpl {
    constructor(private readonly peer?: PeerReads) {}

    /** List all accounts, oldest first. The secret itself never leaves the store. */
    list() {
        return Effect.gen(function* () {
            const database = yield* FleetDb
            return yield* storage(database, (db) =>
                db
                    .select({
                        id: bitbucketApps.id,
                        name: bitbucketApps.name,
                        workspace: bitbucketApps.workspace,
                        username: bitbucketApps.username,
                        authType: bitbucketApps.authType,
                        isActive: bitbucketApps.isActive,
                        // A SQL expression, not the decrypted secret: the list only needs to say
                        // whether a webhook secret exists.
                        webhookConfigured: sql<boolean>`${bitbucketApps.webhookSecret} is not null`,
                        createdAt: bitbucketApps.createdAt,
                        updatedAt: bitbucketApps.updatedAt,
                    })
                    .from(bitbucketApps)
                    .orderBy(bitbucketApps.createdAt)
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
                        .select({ id: bitbucketApps.id })
                        .from(bitbucketApps)
                        .where(eq(bitbucketApps.name, name))
                        .limit(1)
                    return rows[0] ?? null
                })
            )
        })
    }

    /** Look up an account by workspace, so one workspace has one credential. */
    findByWorkspace(workspace: string) {
        return Effect.gen(function* () {
            const database = yield* FleetDb
            return yield* storage(database, (db) =>
                Effect.gen(function* () {
                    const rows = yield* db
                        .select({
                            id: bitbucketApps.id,
                            workspace: bitbucketApps.workspace,
                        })
                        .from(bitbucketApps)
                        .where(
                            eq(
                                bitbucketApps.workspace,
                                normalizeBitbucketWorkspace(workspace)
                            )
                        )
                        .limit(1)
                    return rows[0] ?? null
                })
            )
        })
    }

    /** The full account row, including the token/secret, for an authenticated update or a browse call. */
    findById(id: string) {
        return Effect.gen(function* () {
            const database = yield* FleetDb
            return yield* storage(database, (db) =>
                Effect.gen(function* () {
                    const [row] = yield* db
                        .select()
                        .from(bitbucketApps)
                        .where(eq(bitbucketApps.id, id))
                        .limit(1)
                    return row ?? null
                })
            )
        })
    }

    /**
     * The active account whose workspace is the longest prefix of a repository's web URL.
     * This is the one lookup that returns the decrypted credential: only the preview reporter
     * calls it, and the token stays in memory for the outbound request.
     */
    findAccountForRepositoryUrl(repositoryUrl: string) {
        return Effect.gen(function* () {
            const database = yield* FleetDb
            return yield* storage(database, (db) =>
                Effect.gen(function* () {
                    const rows = yield* db
                        .select({
                            id: bitbucketApps.id,
                            workspace: bitbucketApps.workspace,
                            username: bitbucketApps.username,
                            authType: bitbucketApps.authType,
                            accessToken: bitbucketApps.accessToken,
                        })
                        .from(bitbucketApps)
                        .where(eq(bitbucketApps.isActive, true))
                    const matches = rows.filter((row) =>
                        isUnderBitbucketWorkspace(repositoryUrl, row.workspace)
                    )
                    matches.sort(
                        (a, b) =>
                            bitbucketAccountUrl(b.workspace).length -
                            bitbucketAccountUrl(a.workspace).length
                    )
                    return matches[0] ?? null
                })
            )
        })
    }

    /** The first active account, for a browse call that does not name one. */
    findFirstActive() {
        return Effect.gen(function* () {
            const database = yield* FleetDb
            return yield* storage(database, (db) =>
                Effect.gen(function* () {
                    const [row] = yield* db
                        .select()
                        .from(bitbucketApps)
                        .where(eq(bitbucketApps.isActive, true))
                        .orderBy(bitbucketApps.createdAt)
                        .limit(1)
                    return row ?? null
                })
            )
        })
    }

    /**
     * Every active account that has a webhook secret, the candidates a delivery
     * can be verified against. The workspace is what narrows the candidates to
     * the repository the payload names.
     */
    findActiveWebhookAccounts() {
        return Effect.gen(function* () {
            const database = yield* FleetDb
            return yield* storage(database, (db) =>
                Effect.gen(function* () {
                    const rows = yield* db
                        .select({
                            id: bitbucketApps.id,
                            workspace: bitbucketApps.workspace,
                            webhookSecret: bitbucketApps.webhookSecret,
                        })
                        .from(bitbucketApps)
                        .where(
                            and(
                                eq(bitbucketApps.isActive, true),
                                isNotNull(bitbucketApps.webhookSecret)
                            )
                        )
                    return rows.flatMap((row) =>
                        row.webhookSecret === null ||
                        row.webhookSecret === '' ||
                        row.workspace.trim() === ''
                            ? []
                            : [
                                  {
                                      id: row.id,
                                      workspace: normalizeBitbucketWorkspace(
                                          row.workspace
                                      ),
                                      webhookSecret: row.webhookSecret,
                                  },
                              ]
                    )
                })
            )
        })
    }

    /** Create an account row. */
    create(input: {
        name: string
        workspace: string
        username?: string | null
        authType?: string
        accessToken: string
        webhookSecret?: string
        isActive?: boolean
    }) {
        return Effect.gen(function* () {
            const database = yield* FleetDb
            return yield* storage(database, (db) =>
                Effect.gen(function* () {
                    const [row] = yield* db
                        .insert(bitbucketApps)
                        .values({
                            name: input.name,
                            workspace: normalizeBitbucketWorkspace(
                                input.workspace
                            ),
                            username: input.username ?? null,
                            authType: input.authType ?? 'app_password',
                            accessToken: input.accessToken,
                            webhookSecret: input.webhookSecret ?? null,
                            isActive: input.isActive ?? true,
                        })
                        .returning()
                    return row ?? null
                })
            )
        })
    }

    /** Update an account. `webhookSecret: null` clears it (webhooks then fail closed). */
    updateById(id: string, values: Partial<BitbucketAppInsert>) {
        return Effect.gen(function* () {
            const database = yield* FleetDb
            return yield* storage(database, (db) =>
                Effect.gen(function* () {
                    const [row] = yield* db
                        .update(bitbucketApps)
                        .set({ ...values, updatedAt: new Date() })
                        .where(eq(bitbucketApps.id, id))
                        .returning()
                    return row ?? null
                })
            )
        })
    }

    /** Delete an account row by id. Returns the removed id or null. */
    deleteById(id: string) {
        return Effect.gen(function* () {
            const database = yield* FleetDb
            return yield* storage(database, (db) =>
                Effect.gen(function* () {
                    const removed = yield* db
                        .delete(bitbucketApps)
                        .where(eq(bitbucketApps.id, id))
                        .returning({ id: bitbucketApps.id })
                    return removed[0] ?? null
                })
            )
        })
    }

    // ─── Webhook runtime ────────────────────────────────────────────────────

    /**
     * Find every platform service mapped to a repository source URL — the
     * webhook-to-service bridge. Matches `providerConfig.sourceUrl` normalized
     * (trimmed, lowercased, trailing slashes stripped), the same rule the GitHub
     * and GitLab stores use. A repository can be linked to several services (a
     * monorepo), so every match is returned.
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
                        providerId: 'bitbucket',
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
     * Atomically claim a Bitbucket delivery. The unique index on `delivery_id`
     * makes the first INSERT the claim; a retry conflicts (ON CONFLICT DO
     * NOTHING) and answers false. Survives process restarts, exactly like the
     * GitHub and GitLab ledgers.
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
                        .insert(bitbucketWebhookEvents)
                        .values({
                            bitbucketAppId: input.appId,
                            event: input.event,
                            deliveryId: input.deliveryId,
                            payload: input.payload,
                            processed: false,
                        })
                        .onConflictDoNothing({
                            target: bitbucketWebhookEvents.deliveryId,
                        })
                        .returning({ id: bitbucketWebhookEvents.id })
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
                            deliveryId: bitbucketWebhookEvents.deliveryId,
                            event: bitbucketWebhookEvents.event,
                            receivedAt: bitbucketWebhookEvents.createdAt,
                        })
                        .from(bitbucketWebhookEvents)
                        .where(eq(bitbucketWebhookEvents.bitbucketAppId, appId))
                        .orderBy(desc(bitbucketWebhookEvents.createdAt))
                        .limit(1)
                    return row ?? null
                })
            )
        })
    }

    /**
     * The newest active preview across the Bitbucket services that clone from
     * this workspace. A service is linked by `providerConfig.sourceUrl`; the
     * account is the workspace prefix. Null when no linked service has one.
     */
    findLastPreviewUrl(workspace: string) {
        const peerReads = this.peer
        return Effect.gen(function* () {
            const peer = yield* requirePeerReads(peerReads)
            const { services } = yield* peer.call(
                'project',
                projectInternalReadsContract,
                (client) =>
                    client.serviceRefs({
                        providerId: 'bitbucket',
                        limit: 500,
                    })
            )
            const serviceIds = services
                .filter((row) => {
                    if (row.providerId !== 'bitbucket') return false
                    const source = (
                        row.providerConfig as {
                            sourceUrl?: unknown
                        } | null
                    )?.sourceUrl
                    return (
                        typeof source === 'string' &&
                        source.trim() !== '' &&
                        isUnderBitbucketWorkspace(source, workspace)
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
export type BitbucketAppsStoreShape = BitbucketAppsStoreImpl

/** Effect key = NestJS token. */
export class BitbucketAppsStore extends Context.Service<
    BitbucketAppsStore,
    BitbucketAppsStoreShape
>()('fleet/BitbucketAppsStore') {
    /** Resolves the requirements the methods name when a call runs. */
    static readonly live: BitbucketAppsStoreShape = new BitbucketAppsStoreImpl()
}
