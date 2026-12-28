import { eq } from 'drizzle-orm'
import { Context, Effect } from 'effect'

import {
    githubApps,
    githubWebhookEvents,
} from '@deployer/schema/global/fleet/github-provider'
import { appConfig } from '@deployer/schema/global/platform/app-config'
import {
    PeerReads,
    projectInternalReadsContract,
    requirePeerReads,
} from '@deployer/shared/core/modules/peer-reads/index'
import {
    PlatformDatabasePort,
    storage,
} from '@deployer/shared/core/modules/database/storage'
import { PlatformControlStore } from '@deployer/shared/core/modules/platform-control/platform-control.store'

import { FleetDb } from '@/core/database/fleet-db'

type GithubAppInsert = typeof githubApps.$inferInsert

/**
 * The single data-access layer for the GitHub apps and the webhook runtime config. Drizzle only: no
 * constructor DI, every method yields `FleetDb` when it runs; platform `app_config` fallbacks yield
 * `PlatformDatabasePort`.
 */
export class GithubAppsStoreImpl {
    constructor(private readonly peer?: PeerReads) {}

    /** List all GitHub apps, oldest first. */
    list() {
        return Effect.gen(function* () {
            const database = yield* FleetDb
            return yield* storage(database, (db) =>
                db
                    .select({
                        id: githubApps.id,
                        name: githubApps.name,
                        appId: githubApps.appId,
                        clientId: githubApps.clientId,
                        isActive: githubApps.isActive,
                        createdAt: githubApps.createdAt,
                        updatedAt: githubApps.updatedAt,
                    })
                    .from(githubApps)
                    .orderBy(githubApps.createdAt)
            )
        })
    }

    /** Select the full app row by DB id (for registration + installation access). */
    findById(id: string) {
        return Effect.gen(function* () {
            const database = yield* FleetDb
            return yield* storage(database, (db) =>
                Effect.gen(function* () {
                    const rows = yield* db
                        .select({
                            id: githubApps.id,
                            appId: githubApps.appId,
                            privateKey: githubApps.privateKey,
                            clientId: githubApps.clientId,
                            clientSecret: githubApps.clientSecret,
                            webhookSecret: githubApps.webhookSecret,
                            installationId: githubApps.installationId,
                        })
                        .from(githubApps)
                        .where(eq(githubApps.id, id))
                        .limit(1)
                    return rows[0] ?? null
                })
            )
        })
    }

    /** Select the full app row by its (non-unique) display name, newest first. */
    findByName(name: string) {
        return Effect.gen(function* () {
            const database = yield* FleetDb
            return yield* storage(database, (db) =>
                Effect.gen(function* () {
                    const rows = yield* db
                        .select({
                            id: githubApps.id,
                            name: githubApps.name,
                            appId: githubApps.appId,
                            privateKey: githubApps.privateKey,
                            clientId: githubApps.clientId,
                            clientSecret: githubApps.clientSecret,
                            webhookSecret: githubApps.webhookSecret,
                            installationId: githubApps.installationId,
                        })
                        .from(githubApps)
                        .where(eq(githubApps.name, name))
                        .limit(1)
                    return rows[0] ?? null
                })
            )
        })
    }

    /** Select app rows for provider operations (active apps, optionally scoped by id). */
    findProviderApps(providerAppId?: string) {
        return Effect.gen(function* () {
            const database = yield* FleetDb
            return yield* storage(database, (db) =>
                Effect.gen(function* () {
                    const qb = db
                        .select({
                            id: githubApps.id,
                            name: githubApps.name,
                            appId: githubApps.appId,
                            privateKey: githubApps.privateKey,
                            clientId: githubApps.clientId,
                            clientSecret: githubApps.clientSecret,
                            webhookSecret: githubApps.webhookSecret,
                            installationId: githubApps.installationId,
                        })
                        .from(githubApps)
                    if (providerAppId) {
                        return yield* qb
                            .where(eq(githubApps.id, providerAppId))
                            .limit(1)
                    }
                    return yield* qb.where(eq(githubApps.isActive, true))
                })
            )
        })
    }

    /** Create a GitHub app row. */
    create(input: {
        name: string
        appId: string
        clientId: string
        clientSecret: string
        privateKey: string
        webhookSecret: string
        installationId?: string | null
        isActive?: boolean
    }) {
        return Effect.gen(function* () {
            const database = yield* FleetDb
            return yield* storage(database, (db) =>
                Effect.gen(function* () {
                    const [row] = yield* db
                        .insert(githubApps)
                        .values({
                            name: input.name,
                            appId: input.appId,
                            clientId: input.clientId,
                            clientSecret: input.clientSecret,
                            privateKey: input.privateKey,
                            webhookSecret: input.webhookSecret,
                            installationId: input.installationId ?? null,
                            isActive: input.isActive ?? true,
                        })
                        .returning()
                    return row ?? null
                })
            )
        })
    }

    /** Update a GitHub app row by id. Returns the updated row or null. */
    updateById(id: string, values: Partial<GithubAppInsert>) {
        return Effect.gen(function* () {
            const database = yield* FleetDb
            return yield* storage(database, (db) =>
                Effect.gen(function* () {
                    const [row] = yield* db
                        .update(githubApps)
                        .set({ ...values, updatedAt: new Date() })
                        .where(eq(githubApps.id, id))
                        .returning()
                    return row ?? null
                })
            )
        })
    }

    /** Delete a GitHub app row by id. */
    deleteById(id: string) {
        return Effect.gen(function* () {
            const database = yield* FleetDb
            yield* storage(database, (db) =>
                db.delete(githubApps).where(eq(githubApps.id, id))
            )
        })
    }

    /** Record the installation id for an app matched by name. Returns the updated row or null. */
    setInstallationByName(name: string, installationId: string) {
        return Effect.gen(function* () {
            const database = yield* FleetDb
            return yield* storage(database, (db) =>
                Effect.gen(function* () {
                    const [updated] = yield* db
                        .update(githubApps)
                        .set({ installationId, updatedAt: new Date() })
                        .where(eq(githubApps.name, name))
                        .returning({ id: githubApps.id, appId: githubApps.appId })
                    return updated ?? null
                })
            )
        })
    }

    /** Select the clientId for an app by id (OAuth init). */
    findClientIdById(id: string) {
        return Effect.gen(function* () {
            const database = yield* FleetDb
            return yield* storage(database, (db) =>
                Effect.gen(function* () {
                    const rows = yield* db
                        .select({
                            id: githubApps.id,
                            clientId: githubApps.clientId,
                        })
                        .from(githubApps)
                        .where(eq(githubApps.id, id))
                        .limit(1)
                    return rows[0] ?? null
                })
            )
        })
    }

    /** Select the client credentials for an app by id (OAuth callback). */
    findClientCredentialsById(id: string) {
        return Effect.gen(function* () {
            const database = yield* FleetDb
            return yield* storage(database, (db) =>
                Effect.gen(function* () {
                    const rows = yield* db
                        .select({
                            id: githubApps.id,
                            clientId: githubApps.clientId,
                            clientSecret: githubApps.clientSecret,
                        })
                        .from(githubApps)
                        .where(eq(githubApps.id, id))
                        .limit(1)
                    return rows[0] ?? null
                })
            )
        })
    }

    // ─── Webhook runtime config ──────────────────────────────────────────────

    /**
     * Record (or clear, when `installationId` is null) the GitHub App installation id for a given
     * app id. Answers true when a row matched.
     */
    setInstallation(appId: string, installationId: string | null) {
        return Effect.gen(function* () {
            const database = yield* FleetDb
            return yield* storage(database, (db) =>
                Effect.gen(function* () {
                    const [updated] = yield* db
                        .update(githubApps)
                        .set({ installationId, updatedAt: new Date() })
                        .where(eq(githubApps.appId, appId))
                        .returning({ id: githubApps.id })
                    return Boolean(updated)
                })
            )
        })
    }

    /**
     * Load the webhook secret an App delivery was signed with.
     *
     * `githubApps.webhookSecret` is written when the app is registered (manifest
     * or PAT flow) and is encrypted at rest, so it is the authority. The
     * `x-github-hook-installation-target-id` header (GitHub's App id) selects the
     * row; when the header is absent or unknown we fall back to the single active
     * app, then to the legacy global `github_webhook` config key.
     *
     * Answers null when none is configured, or when the database is not available
     * yet: the webhook guard fails closed on it.
     */
    getWebhookSecret(targetAppId?: string) {
        return Effect.gen(function* () {
            const database = yield* FleetDb
            const storeOption = yield* Effect.serviceOption(
                PlatformControlStore
            )
            const appSecret = yield* storage(database, (db) =>
                Effect.gen(function* () {
                    if (targetAppId) {
                        const [app] = yield* db
                            .select({ secret: githubApps.webhookSecret })
                            .from(githubApps)
                            .where(eq(githubApps.appId, targetAppId))
                            .limit(1)
                        if (app?.secret) return app.secret
                    }

                    const active = yield* db
                        .select({ secret: githubApps.webhookSecret })
                        .from(githubApps)
                        .where(eq(githubApps.isActive, true))
                        .limit(2)
                    if (active.length === 1 && active[0]?.secret) {
                        return active[0].secret
                    }
                    return null
                })
            )
            if (appSecret !== null) return appSecret

            if (storeOption._tag === 'Some') {
                const config = yield* storeOption.value
                    .getConfig('github_webhook')
                    .pipe(Effect.catch(() => Effect.succeed(null)))
                if (config?.value) {
                    try {
                        const parsed = JSON.parse(config.value) as {
                            webhookSecret?: string
                        }
                        if (parsed.webhookSecret) return parsed.webhookSecret
                    } catch {
                        return null
                    }
                }
                return null
            }

            const platformDatabase = yield* PlatformDatabasePort
            return yield* storage(platformDatabase, (db) =>
                Effect.gen(function* () {
                    const rows = yield* db
                        .select()
                        .from(appConfig)
                        .where(eq(appConfig.key, 'github_webhook'))
                        .limit(1)
                    const config = rows[0]
                    if (config?.value) {
                        try {
                            const parsed = JSON.parse(config.value) as {
                                webhookSecret?: string
                            }
                            if (parsed.webhookSecret) return parsed.webhookSecret
                        } catch {
                            return null
                        }
                    }
                    return null
                })
            )
        }).pipe(Effect.orElseSucceed((): string | null => null))
    }

    /**
     * Find every platform service mapped to a repository source URL, the webhook-to-service bridge.
     * Matches `providerConfig.sourceUrl` normalized (trimmed, lowercased, trailing slashes stripped).
     * When `projectId` is given the scan is project-scoped. A repository may be linked to several
     * services (a monorepo), so every match is returned.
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
                        providerId: 'github',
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
     * Atomically claim a webhook delivery by `delivery_id` (durable idempotency). The unique index on
     * `delivery_id` makes the first INSERT the claim; a redelivery conflicts (ON CONFLICT DO NOTHING)
     * and answers false. Survives process restarts.
     */
    claimWebhookDelivery(input: {
        event: string
        deliveryId: string
        payload: unknown
    }) {
        return Effect.gen(function* () {
            const database = yield* FleetDb
            return yield* storage(database, (db) =>
                Effect.gen(function* () {
                    const [row] = yield* db
                        .insert(githubWebhookEvents)
                        .values({
                            githubAppId: null,
                            event: input.event,
                            deliveryId: input.deliveryId,
                            payload: input.payload,
                            processed: false,
                        })
                        .onConflictDoNothing({
                            target: githubWebhookEvents.deliveryId,
                        })
                        .returning({ id: githubWebhookEvents.id })
                    return row !== undefined
                })
            )
        })
    }

    /**
     * Persist a single-use GitHub App manifest state for the user who started
     * the flow. The key is deleted by `consumeManifestState`, so a callback can
     * be replayed neither by the browser nor by an attacker who guessed it.
     */
    putManifestState(
        token: string,
        value: { userId: string; expiresAt: string }
    ) {
        return Effect.gen(function* () {
            const storeOption = yield* Effect.serviceOption(
                PlatformControlStore
            )
            const key = `github.manifest.state.${token}`
            const json = JSON.stringify(value)
            if (storeOption._tag === 'Some') {
                yield* storeOption.value.upsertConfig({
                    key,
                    value: json,
                    description:
                        'Single-use GitHub App manifest state (expires)',
                    updatedBy: value.userId,
                })
                return
            }
            const database = yield* PlatformDatabasePort
            yield* storage(database, (db) =>
                db
                    .insert(appConfig)
                    .values({
                        key,
                        value: json,
                        description:
                            'Single-use GitHub App manifest state (expires)',
                        updatedBy: value.userId,
                    })
                    .onConflictDoUpdate({
                        target: appConfig.key,
                        set: {
                            value: json,
                            updatedAt: new Date(),
                            updatedBy: value.userId,
                        },
                    })
            )
        })
    }

    /**
     * Consume a manifest state exactly once for the same user and before its
     * expiry. The delete-and-return is atomic, so two callbacks cannot both
     * succeed.
     */
    consumeManifestState(token: string, userId: string) {
        return Effect.gen(function* () {
            const storeOption = yield* Effect.serviceOption(
                PlatformControlStore
            )
            const key = `github.manifest.state.${token}`
            let value: string | null
            if (storeOption._tag === 'Some') {
                const row = yield* storeOption.value.deleteConfig(key)
                value = row.value
            } else {
                const database = yield* PlatformDatabasePort
                const rows = yield* storage(database, (db) =>
                    db
                        .delete(appConfig)
                        .where(eq(appConfig.key, key))
                        .returning({ value: appConfig.value })
                )
                value = rows[0]?.value ?? null
            }
            if (value === null) return false
            let parsed: unknown
            try {
                parsed = JSON.parse(value)
            } catch {
                return false
            }
            if (typeof parsed !== 'object' || parsed === null) return false
            const stored = parsed as {
                userId?: unknown
                expiresAt?: unknown
            }
            return (
                stored.userId === userId &&
                typeof stored.expiresAt === 'string' &&
                Date.parse(stored.expiresAt) > Date.now()
            )
        })
    }
}

/** The store's public surface is exactly the implementation's methods. */
export type GithubAppsStoreShape = GithubAppsStoreImpl

/** Effect key = NestJS token. */
export class GithubAppsStore extends Context.Service<
    GithubAppsStore,
    GithubAppsStoreShape
>()('fleet/GithubAppsStore') {
    /** Resolves the requirements the methods name when a call runs. */
    static readonly live: GithubAppsStoreShape = new GithubAppsStoreImpl()
}
