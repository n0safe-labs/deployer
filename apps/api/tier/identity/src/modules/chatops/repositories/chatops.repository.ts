import { and, desc, eq } from 'drizzle-orm'
import { Context, Effect } from 'effect'

import type {
    IdentityChatopsConnectionPatch,
    IdentityChatopsConnectionRow,
    IdentityChatopsConnectionWrite,
    IdentityChatopsInvocationPatch,
    IdentityChatopsInvocationRow,
    IdentityChatopsInvocationWrite,
} from '@deployer/identity-contracts'
import {
    chatopsConnections,
    chatopsInvocations,
} from '@deployer/schema/global/platform/chatops-connection'
import {
    DatabasePort,
    storage,
    type StorageFailure,
} from '@deployer/shared/core/modules/database/storage'

const toConnection = (
    row: typeof chatopsConnections.$inferSelect
): IdentityChatopsConnectionRow => ({
    id: row.id,
    organizationId: row.organizationId,
    scope: row.scope,
    projectId: row.projectId,
    provider: row.provider,
    name: row.name,
    workspaceId: row.workspaceId,
    signingSecret: row.signingSecret,
    botToken: row.botToken,
    publicKey: row.publicKey,
    appId: row.appId,
    status: row.status,
    capabilities: [...row.capabilities],
    userMappings: { ...row.userMappings },
    isEnabled: row.isEnabled,
    lastVerifiedAt: row.lastVerifiedAt,
    createdAt: row.createdAt,
    updatedAt: row.updatedAt,
})

const toInvocation = (
    row: typeof chatopsInvocations.$inferSelect
): IdentityChatopsInvocationRow => ({
    id: row.id,
    connectionId: row.connectionId,
    providerEventId: row.providerEventId,
    command: row.command,
    externalUserId: row.externalUserId,
    channelId: row.channelId,
    status: row.status,
    resultSummary: row.resultSummary,
    error: row.error,
    invokedAt: row.invokedAt,
})

const patchColumns = (
    patch: IdentityChatopsConnectionPatch
): Partial<typeof chatopsConnections.$inferInsert> => ({
    name: patch.name,
    workspaceId: patch.workspaceId,
    appId: patch.appId,
    signingSecret: patch.signingSecret,
    botToken: patch.botToken,
    publicKey: patch.publicKey,
    status: patch.status,
    capabilities:
        patch.capabilities === undefined ? undefined : [...patch.capabilities],
    userMappings:
        patch.userMappings === undefined
            ? undefined
            : { ...patch.userMappings },
    isEnabled: patch.isEnabled,
})

export type ChatopsRepositoryShape = {
    readonly listConnections: (
        organizationId: string
    ) => Effect.Effect<
        IdentityChatopsConnectionRow[],
        StorageFailure,
        DatabasePort
    >
    readonly findConnectionById: (
        id: string,
        organizationId: string
    ) => Effect.Effect<
        IdentityChatopsConnectionRow | null,
        StorageFailure,
        DatabasePort
    >
    readonly findByProviderWorkspace: (
        provider: IdentityChatopsConnectionRow['provider'],
        workspaceId: string,
        preferredOrganizationId: string
    ) => Effect.Effect<
        IdentityChatopsConnectionRow | null,
        StorageFailure,
        DatabasePort
    >
    readonly createConnection: (
        input: IdentityChatopsConnectionWrite
    ) => Effect.Effect<
        IdentityChatopsConnectionRow,
        StorageFailure,
        DatabasePort
    >
    readonly updateConnection: (
        id: string,
        organizationId: string,
        patch: IdentityChatopsConnectionPatch
    ) => Effect.Effect<
        IdentityChatopsConnectionRow | null,
        StorageFailure,
        DatabasePort
    >
    readonly insertInvocation: (
        input: IdentityChatopsInvocationWrite
    ) => Effect.Effect<
        IdentityChatopsInvocationRow,
        StorageFailure,
        DatabasePort
    >
    readonly findInvocationByEvent: (
        connectionId: string,
        providerEventId: string
    ) => Effect.Effect<
        IdentityChatopsInvocationRow | null,
        StorageFailure,
        DatabasePort
    >
    readonly updateInvocation: (
        id: string,
        patch: IdentityChatopsInvocationPatch
    ) => Effect.Effect<
        IdentityChatopsInvocationRow | null,
        StorageFailure,
        DatabasePort
    >
    readonly listInvocations: (
        connectionId: string | null,
        limit: number
    ) => Effect.Effect<
        IdentityChatopsInvocationRow[],
        StorageFailure,
        DatabasePort
    >
}

/** Identity owns ChatOps connections and the invocation ledger. */
export class ChatopsRepository extends Context.Service<
    ChatopsRepository,
    ChatopsRepositoryShape
>()('identity/ChatopsRepository') {
    static readonly live = class ChatopsRepositoryImpl implements ChatopsRepositoryShape {
        listConnections(
            organizationId: string
        ): ReturnType<ChatopsRepositoryShape['listConnections']> {
            return Effect.gen(function* () {
                const database = yield* DatabasePort
                const rows = yield* storage(database, (db) =>
                    db
                        .select()
                        .from(chatopsConnections)
                        .where(
                            eq(
                                chatopsConnections.organizationId,
                                organizationId
                            )
                        )
                        .orderBy(chatopsConnections.name)
                        .limit(200)
                )
                return rows.map(toConnection)
            })
        }

        findConnectionById(
            id: string,
            organizationId: string
        ): ReturnType<ChatopsRepositoryShape['findConnectionById']> {
            return Effect.gen(function* () {
                const database = yield* DatabasePort
                const [row] = yield* storage(database, (db) =>
                    db
                        .select()
                        .from(chatopsConnections)
                        .where(
                            and(
                                eq(chatopsConnections.id, id),
                                eq(
                                    chatopsConnections.organizationId,
                                    organizationId
                                )
                            )
                        )
                        .limit(1)
                )
                return row === undefined ? null : toConnection(row)
            })
        }

        findByProviderWorkspace(
            provider: IdentityChatopsConnectionRow['provider'],
            workspaceId: string,
            preferredOrganizationId: string
        ): ReturnType<ChatopsRepositoryShape['findByProviderWorkspace']> {
            return Effect.gen(function* () {
                if (workspaceId === '') return null
                const database = yield* DatabasePort
                const rows = yield* storage(database, (db) =>
                    db
                        .select()
                        .from(chatopsConnections)
                        .where(
                            and(
                                eq(chatopsConnections.provider, provider),
                                eq(chatopsConnections.workspaceId, workspaceId)
                            )
                        )
                        .limit(5)
                )
                if (rows.length === 0) return null
                const ranked = rows.map(toConnection).sort((a, b) => {
                    const score = (row: IdentityChatopsConnectionRow): number =>
                        (row.organizationId === preferredOrganizationId
                            ? 2
                            : 0) + (row.isEnabled ? 1 : 0)
                    return score(b) - score(a)
                })
                return ranked[0] ?? null
            })
        }

        createConnection(
            input: IdentityChatopsConnectionWrite
        ): ReturnType<ChatopsRepositoryShape['createConnection']> {
            return Effect.gen(function* () {
                const database = yield* DatabasePort
                const [row] = yield* storage(database, (db) =>
                    db
                        .insert(chatopsConnections)
                        .values({
                            organizationId: input.organizationId,
                            scope: input.scope,
                            projectId: input.projectId,
                            provider: input.provider,
                            name: input.name,
                            workspaceId: input.workspaceId,
                            signingSecret: input.signingSecret,
                            botToken: input.botToken,
                            publicKey: input.publicKey,
                            appId: input.appId,
                            status: input.status,
                            capabilities: [...input.capabilities],
                            userMappings: { ...input.userMappings },
                            isEnabled: input.isEnabled,
                            createdBy: input.createdBy,
                        })
                        .returning()
                )
                if (row === undefined) {
                    return yield* Effect.die(
                        new Error('chatops connection insert returned no row')
                    )
                }
                return toConnection(row)
            })
        }

        updateConnection(
            id: string,
            organizationId: string,
            patch: IdentityChatopsConnectionPatch
        ): ReturnType<ChatopsRepositoryShape['updateConnection']> {
            return Effect.gen(function* () {
                const database = yield* DatabasePort
                const [row] = yield* storage(database, (db) =>
                    db
                        .update(chatopsConnections)
                        .set({ ...patchColumns(patch), updatedAt: new Date() })
                        .where(
                            and(
                                eq(chatopsConnections.id, id),
                                eq(
                                    chatopsConnections.organizationId,
                                    organizationId
                                )
                            )
                        )
                        .returning()
                )
                return row === undefined ? null : toConnection(row)
            })
        }

        insertInvocation(
            input: IdentityChatopsInvocationWrite
        ): ReturnType<ChatopsRepositoryShape['insertInvocation']> {
            return Effect.gen(function* () {
                const database = yield* DatabasePort
                const [row] = yield* storage(database, (db) =>
                    db
                        .insert(chatopsInvocations)
                        .values({
                            connectionId: input.connectionId,
                            providerEventId: input.providerEventId,
                            command: input.command,
                            externalUserId: input.externalUserId,
                            channelId: input.channelId,
                            status: input.status,
                            payload: input.payload,
                        })
                        .returning()
                )
                if (row === undefined) {
                    return yield* Effect.die(
                        new Error('chatops invocation insert returned no row')
                    )
                }
                return toInvocation(row)
            })
        }

        findInvocationByEvent(
            connectionId: string,
            providerEventId: string
        ): ReturnType<ChatopsRepositoryShape['findInvocationByEvent']> {
            return Effect.gen(function* () {
                const database = yield* DatabasePort
                const [row] = yield* storage(database, (db) =>
                    db
                        .select()
                        .from(chatopsInvocations)
                        .where(
                            and(
                                eq(
                                    chatopsInvocations.connectionId,
                                    connectionId
                                ),
                                eq(
                                    chatopsInvocations.providerEventId,
                                    providerEventId
                                )
                            )
                        )
                        .limit(1)
                )
                return row === undefined ? null : toInvocation(row)
            })
        }

        updateInvocation(
            id: string,
            patch: IdentityChatopsInvocationPatch
        ): ReturnType<ChatopsRepositoryShape['updateInvocation']> {
            return Effect.gen(function* () {
                const database = yield* DatabasePort
                const [row] = yield* storage(database, (db) =>
                    db
                        .update(chatopsInvocations)
                        .set({
                            status: patch.status,
                            resultSummary: patch.resultSummary,
                            error: patch.error,
                        })
                        .where(eq(chatopsInvocations.id, id))
                        .returning()
                )
                return row === undefined ? null : toInvocation(row)
            })
        }

        listInvocations(
            connectionId: string | null,
            limit: number
        ): ReturnType<ChatopsRepositoryShape['listInvocations']> {
            return Effect.gen(function* () {
                const database = yield* DatabasePort
                const rows = yield* storage(database, (db) =>
                    db
                        .select()
                        .from(chatopsInvocations)
                        .where(
                            connectionId === null
                                ? undefined
                                : eq(
                                      chatopsInvocations.connectionId,
                                      connectionId
                                  )
                        )
                        .orderBy(desc(chatopsInvocations.createdAt))
                        .limit(Math.min(limit, 200))
                )
                return rows.map(toInvocation)
            })
        }
    }
}
