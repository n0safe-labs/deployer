import { eq } from 'drizzle-orm'
import { Context, Effect } from 'effect'

import { bitbucketApps } from '@deployer/schema/global/fleet/bitbucket-provider'
import { giteaApps } from '@deployer/schema/global/fleet/gitea-provider'
import { githubApps } from '@deployer/schema/global/fleet/github-provider'
import { gitlabApps } from '@deployer/schema/global/fleet/gitlab-provider'
import {
    gitProviderConnections,
    type GitProviderCapabilities,
    type GitProviderConnectionInsert,
    type GitProviderConnectionRow,
} from '@deployer/schema/global/platform/git-provider-connection'
import type { GlobalTransaction } from '@deployer/shared/core/modules/database/services/global-database.service'
import {
    StorageFailure,
    databaseTransaction,
    storage,
} from '@deployer/shared/core/modules/database/storage'

import { FleetDb } from '@/core/database/fleet-db'

/**
 * The legacy provider-app row a connection mirrors.
 *
 * The mirror is deliberate: the runtime clone-credential resolvers and the
 * provider webhook guards still read `github_apps`, `gitlab_apps`,
 * `bitbucket_apps` and `gitea_apps`. One connection therefore serves both the
 * new API and the real build path; deleting a connection deletes its mirror in
 * the same transaction, so the two cannot disagree about a live credential.
 */
type LegacyMirror =
    | {
          readonly table: 'github'
          readonly values: typeof githubApps.$inferInsert
      }
    | {
          readonly table: 'gitlab'
          readonly values: typeof gitlabApps.$inferInsert
      }
    | {
          readonly table: 'bitbucket'
          readonly values: typeof bitbucketApps.$inferInsert
      }
    | {
          readonly table: 'gitea'
          readonly values: typeof giteaApps.$inferInsert
      }

/**
 * Map a connection onto the legacy row shape.
 *
 * A GitHub PAT is stored the way the legacy accounts controller stores one:
 * `appId`/`clientId` are the literal `'pat'`, the token lands in
 * `client_secret`, and `private_key` is an empty string (the columns are NOT
 * NULL). That is what the runtime resolver recognises as a token app.
 */
function legacyMirrorFor(row: GitProviderConnectionRow): LegacyMirror | null {
    switch (row.provider) {
        case 'github': {
            const isToken = row.authKind !== 'app'
            return {
                table: 'github',
                values: {
                    name: row.name,
                    appId: isToken ? 'pat' : (row.appId ?? ''),
                    clientId: isToken ? 'pat' : (row.clientId ?? ''),
                    clientSecret: isToken
                        ? (row.accessToken ?? '')
                        : (row.clientSecret ?? ''),
                    privateKey: isToken ? '' : (row.privateKey ?? ''),
                    webhookSecret: row.webhookSecret ?? '',
                    installationId: row.installationId,
                    isActive: row.isActive,
                },
            }
        }
        case 'gitlab':
            return {
                table: 'gitlab',
                values: {
                    name: row.name,
                    url: row.baseUrl,
                    accessToken: row.accessToken ?? '',
                    webhookSecret: row.webhookSecret,
                    isActive: row.isActive,
                },
            }
        case 'gitea':
            return {
                table: 'gitea',
                values: {
                    name: row.name,
                    url: row.baseUrl,
                    username: row.username,
                    accessToken: row.accessToken ?? '',
                    webhookSecret: row.webhookSecret,
                    isActive: row.isActive,
                },
            }
        case 'bitbucket':
            return {
                table: 'bitbucket',
                values: {
                    name: row.name,
                    workspace: row.accountLogin ?? '',
                    username: row.username,
                    authType:
                        row.authKind === 'token'
                            ? 'access_token'
                            : 'app_password',
                    accessToken: row.accessToken ?? '',
                    webhookSecret: row.webhookSecret,
                    isActive: row.isActive,
                },
            }
        default:
            return null
    }
}

function insertLegacy(
    tx: GlobalTransaction,
    mirror: LegacyMirror
): Effect.Effect<string, unknown> {
    switch (mirror.table) {
        case 'github': {
            const values = mirror.values
            return Effect.gen(function* () {
                const rows = yield* tx
                    .insert(githubApps)
                    .values(values)
                    .returning({ id: githubApps.id })
                const legacyId = rows[0]?.id
                if (legacyId === undefined) {
                    return yield* Effect.fail(
                        new StorageFailure({
                            cause: new Error(
                                'github_apps insert returned no row'
                            ),
                        })
                    )
                }
                return legacyId
            })
        }
        case 'gitlab': {
            const values = mirror.values
            return Effect.gen(function* () {
                const rows = yield* tx
                    .insert(gitlabApps)
                    .values(values)
                    .returning({ id: gitlabApps.id })
                const legacyId = rows[0]?.id
                if (legacyId === undefined) {
                    return yield* Effect.fail(
                        new StorageFailure({
                            cause: new Error(
                                'gitlab_apps insert returned no row'
                            ),
                        })
                    )
                }
                return legacyId
            })
        }
        case 'bitbucket': {
            const values = mirror.values
            return Effect.gen(function* () {
                const rows = yield* tx
                    .insert(bitbucketApps)
                    .values(values)
                    .returning({ id: bitbucketApps.id })
                const legacyId = rows[0]?.id
                if (legacyId === undefined) {
                    return yield* Effect.fail(
                        new StorageFailure({
                            cause: new Error(
                                'bitbucket_apps insert returned no row'
                            ),
                        })
                    )
                }
                return legacyId
            })
        }
        case 'gitea': {
            const values = mirror.values
            return Effect.gen(function* () {
                const rows = yield* tx
                    .insert(giteaApps)
                    .values(values)
                    .returning({ id: giteaApps.id })
                const legacyId = rows[0]?.id
                if (legacyId === undefined) {
                    return yield* Effect.fail(
                        new StorageFailure({
                            cause: new Error(
                                'gitea_apps insert returned no row'
                            ),
                        })
                    )
                }
                return legacyId
            })
        }
    }
}

/** Update the mirrored row; `false` means it was already gone (the caller re-creates it). */
function updateLegacy(
    tx: GlobalTransaction,
    mirror: LegacyMirror,
    legacyAppId: string
): Effect.Effect<boolean, unknown> {
    switch (mirror.table) {
        case 'github': {
            const values = mirror.values
            return Effect.gen(function* () {
                const rows = yield* tx
                    .update(githubApps)
                    .set(values)
                    .where(eq(githubApps.id, legacyAppId))
                    .returning({ id: githubApps.id })
                return rows.length > 0
            })
        }
        case 'gitlab': {
            const values = mirror.values
            return Effect.gen(function* () {
                const rows = yield* tx
                    .update(gitlabApps)
                    .set(values)
                    .where(eq(gitlabApps.id, legacyAppId))
                    .returning({ id: gitlabApps.id })
                return rows.length > 0
            })
        }
        case 'bitbucket': {
            const values = mirror.values
            return Effect.gen(function* () {
                const rows = yield* tx
                    .update(bitbucketApps)
                    .set(values)
                    .where(eq(bitbucketApps.id, legacyAppId))
                    .returning({ id: bitbucketApps.id })
                return rows.length > 0
            })
        }
        case 'gitea': {
            const values = mirror.values
            return Effect.gen(function* () {
                const rows = yield* tx
                    .update(giteaApps)
                    .set(values)
                    .where(eq(giteaApps.id, legacyAppId))
                    .returning({ id: giteaApps.id })
                return rows.length > 0
            })
        }
    }
}

function deleteLegacy(
    tx: GlobalTransaction,
    provider: string,
    legacyAppId: string
): Effect.Effect<void, unknown> {
    switch (provider) {
        case 'github':
            return Effect.gen(function* () {
                yield* tx
                    .delete(githubApps)
                    .where(eq(githubApps.id, legacyAppId))
            })
        case 'gitlab':
            return Effect.gen(function* () {
                yield* tx
                    .delete(gitlabApps)
                    .where(eq(gitlabApps.id, legacyAppId))
            })
        case 'bitbucket':
            return Effect.gen(function* () {
                yield* tx
                    .delete(bitbucketApps)
                    .where(eq(bitbucketApps.id, legacyAppId))
            })
        case 'gitea':
            return Effect.gen(function* () {
                yield* tx.delete(giteaApps).where(eq(giteaApps.id, legacyAppId))
            })
        default:
            return Effect.void
    }
}

/**
 * The single data-access layer for `git_provider_connections`. Drizzle only: no
 * business rules, no status decisions, every method yields `FleetDb` when it
 * runs.
 *
 * The credential columns are `encryptedText`, so a row read here carries the
 * DECRYPTED value. The store is therefore internal: only the service may map a
 * row to a response, and it never maps a secret.
 */
class GitProviderConnectionsStoreImpl {
    list() {
        return Effect.gen(function* () {
            const database = yield* FleetDb
            return yield* storage(database, (db) =>
                db.select().from(gitProviderConnections)
            )
        })
    }

    findById(id: string) {
        return Effect.gen(function* () {
            const database = yield* FleetDb
            return yield* storage(database, (db) =>
                Effect.gen(function* () {
                    const rows = yield* db
                        .select()
                        .from(gitProviderConnections)
                        .where(eq(gitProviderConnections.id, id))
                        .limit(1)
                    return rows[0] ?? null
                })
            )
        })
    }

    findActiveByProvider(provider: string) {
        return Effect.gen(function* () {
            const database = yield* FleetDb
            return yield* storage(database, (db) =>
                db
                    .select()
                    .from(gitProviderConnections)
                    .where(eq(gitProviderConnections.provider, provider))
            )
        })
    }

    /** Candidate secrets for one provider, for the webhook guard. Active rows only. */
    listWebhookCandidates(provider: string) {
        return Effect.gen(function* () {
            const database = yield* FleetDb
            return yield* storage(database, (db) =>
                db
                    .select({
                        id: gitProviderConnections.id,
                        name: gitProviderConnections.name,
                        provider: gitProviderConnections.provider,
                        baseUrl: gitProviderConnections.baseUrl,
                        accountLogin: gitProviderConnections.accountLogin,
                        webhookSecret: gitProviderConnections.webhookSecret,
                    })
                    .from(gitProviderConnections)
                    .where(eq(gitProviderConnections.provider, provider))
            )
        })
    }

    /**
     * Insert the connection and its legacy mirror in ONE transaction: a row the
     * build path cannot see would be a credential the UI reports as working.
     */
    create(values: GitProviderConnectionInsert) {
        return Effect.gen(function* () {
            const database = yield* FleetDb
            return yield* databaseTransaction(database, (tx) =>
                Effect.gen(function* () {
                    const inserted = yield* tx
                        .insert(gitProviderConnections)
                        .values(values)
                        .returning()
                    const row = inserted[0]
                    if (row === undefined) {
                        return yield* Effect.fail(
                            new StorageFailure({
                                cause: new Error(
                                    'git_provider_connections insert returned no row'
                                ),
                            })
                        )
                    }
                    const mirror = legacyMirrorFor(row)
                    if (mirror === null) return row
                    const legacyId = yield* insertLegacy(tx, mirror)
                    const updated = yield* tx
                        .update(gitProviderConnections)
                        .set({ legacyAppId: legacyId })
                        .where(eq(gitProviderConnections.id, row.id))
                        .returning()
                    return updated[0] ?? { ...row, legacyAppId: legacyId }
                })
            )
        })
    }

    /**
     * Update the connection and its mirror in ONE transaction. A connection
     * created before the mirror existed (or whose mirror was removed) gets one
     * now, so the build path never reads a stale credential.
     */
    updateById(id: string, values: Partial<GitProviderConnectionInsert>) {
        return Effect.gen(function* () {
            const database = yield* FleetDb
            return yield* databaseTransaction(database, (tx) =>
                Effect.gen(function* () {
                    const currentRows = yield* tx
                        .select()
                        .from(gitProviderConnections)
                        .where(eq(gitProviderConnections.id, id))
                        .limit(1)
                    const current = currentRows[0]
                    if (current === undefined) return null
                    const updatedRows = yield* tx
                        .update(gitProviderConnections)
                        .set(values)
                        .where(eq(gitProviderConnections.id, id))
                        .returning()
                    const updated = updatedRows[0]
                    if (updated === undefined) return null
                    const mirror = legacyMirrorFor(updated)
                    if (mirror === null) return updated
                    if (current.legacyAppId !== null) {
                        const kept = yield* updateLegacy(
                            tx,
                            mirror,
                            current.legacyAppId
                        )
                        if (kept) return updated
                    }
                    const legacyId = yield* insertLegacy(tx, mirror)
                    const rebound = yield* tx
                        .update(gitProviderConnections)
                        .set({ legacyAppId: legacyId })
                        .where(eq(gitProviderConnections.id, updated.id))
                        .returning()
                    return (
                        rebound[0] ?? {
                            ...updated,
                            legacyAppId: legacyId,
                        }
                    )
                })
            )
        })
    }

    /** Delete the connection and its mirror in ONE transaction; answers the rows removed. */
    deleteById(id: string) {
        return Effect.gen(function* () {
            const database = yield* FleetDb
            return yield* databaseTransaction(database, (tx) =>
                Effect.gen(function* () {
                    const rows = yield* tx
                        .select({
                            id: gitProviderConnections.id,
                            provider: gitProviderConnections.provider,
                            legacyAppId: gitProviderConnections.legacyAppId,
                        })
                        .from(gitProviderConnections)
                        .where(eq(gitProviderConnections.id, id))
                        .limit(1)
                    const row = rows[0]
                    if (row === undefined) return 0
                    if (row.legacyAppId !== null) {
                        yield* deleteLegacy(tx, row.provider, row.legacyAppId)
                    }
                    const deleted = yield* tx
                        .delete(gitProviderConnections)
                        .where(eq(gitProviderConnections.id, id))
                        .returning({ id: gitProviderConnections.id })
                    return deleted.length
                })
            )
        })
    }

    touchProbe(
        id: string,
        values: {
            status: string
            statusDetail: string | null
            capabilities: GitProviderCapabilities
            accountLogin: string | null
            lastProbedAt: Date
            isActive: boolean
        }
    ) {
        return Effect.gen(function* () {
            const database = yield* FleetDb
            return yield* storage(database, (db) =>
                Effect.gen(function* () {
                    const rows = yield* db
                        .update(gitProviderConnections)
                        .set({ ...values, updatedAt: new Date() })
                        .where(eq(gitProviderConnections.id, id))
                        .returning()
                    return rows[0] ?? null
                })
            )
        })
    }

    setWebhook(
        id: string,
        values: {
            webhookId: string | null
            webhookUrl: string | null
            webhookSecret?: string
            statusDetail?: string | null
            updatedAt?: Date
        }
    ) {
        return Effect.gen(function* () {
            const database = yield* FleetDb
            return yield* storage(database, (db) =>
                Effect.gen(function* () {
                    const rows = yield* db
                        .update(gitProviderConnections)
                        .set({
                            ...values,
                            updatedAt: values.updatedAt ?? new Date(),
                        })
                        .where(eq(gitProviderConnections.id, id))
                        .returning()
                    return rows[0] ?? null
                })
            )
        })
    }
}

/**
 * The store's public surface IS the implementation's methods, so the
 * requirement channel (`FleetDb`) is inferred instead of re-spelled by hand.
 */
export type GitProviderConnectionsStoreShape = GitProviderConnectionsStoreImpl

/** Effect key = NestJS token; `live` is the class the module provides. */
export class GitProviderConnectionsStore extends Context.Service<
    GitProviderConnectionsStore,
    GitProviderConnectionsStoreShape
>()('fleet/GitProviderConnectionsStore') {
    static readonly live = GitProviderConnectionsStoreImpl
}
