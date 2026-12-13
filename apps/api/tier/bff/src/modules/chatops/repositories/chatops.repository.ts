import { and, desc, eq } from 'drizzle-orm'
import { Effect } from 'effect'

import {
    chatopsConnections,
    chatopsInvocations,
    type ChatOpsConnectionRow,
    type ChatOpsInvocationRow,
} from '@deployer/schema/global/platform/chatops-connection'
import {
    DatabasePort,
    storage,
} from '@deployer/shared/core/modules/database/storage'

import type {
    ChatopsConnectionPatch,
    ChatopsConnectionRecord,
    ChatopsInvocationPatch,
    ChatopsInvocationRecord,
    ChatopsStoreReads,
    NewChatopsConnection,
    NewChatopsInvocation,
} from '../chatops.port'

/**
 * The ChatOps store: connections and the invocation ledger.
 *
 * Secret columns are `encryptedText`, so a row read back through Drizzle is
 * already decrypted for verification and already ciphertext everywhere else;
 * the mapping below is the only place plaintext exists in-process, and it
 * stops at the port. The audit trail is append-mostly: invocations are
 * inserted once and settled by id, never deleted.
 */

const toConnection = (row: ChatOpsConnectionRow): ChatopsConnectionRecord => ({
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
    capabilities: row.capabilities,
    userMappings: row.userMappings,
    isEnabled: row.isEnabled,
    lastVerifiedAt: row.lastVerifiedAt,
    createdAt: row.createdAt,
    updatedAt: row.updatedAt,
})

const toInvocation = (row: ChatOpsInvocationRow): ChatopsInvocationRecord => ({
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
    patch: ChatopsConnectionPatch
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

class ChatopsRepositoryImpl implements ChatopsStoreReads {
    listConnections(
        organizationId: string
    ): ReturnType<ChatopsStoreReads['listConnections']> {
        return Effect.gen(function* () {
            const database = yield* DatabasePort
            const rows = yield* storage(database, (db) =>
                db
                    .select()
                    .from(chatopsConnections)
                    .where(
                        eq(chatopsConnections.organizationId, organizationId)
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
    ): ReturnType<ChatopsStoreReads['findConnectionById']> {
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
        provider: Parameters<ChatopsStoreReads['findByProviderWorkspace']>[0],
        workspaceId: string,
        preferredOrganizationId: string
    ): ReturnType<ChatopsStoreReads['findByProviderWorkspace']> {
        return Effect.gen(function* () {
            const database = yield* DatabasePort
            if (workspaceId === '') return null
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
                const score = (row: ChatopsConnectionRecord): number =>
                    (row.organizationId === preferredOrganizationId ? 2 : 0) +
                    (row.isEnabled ? 1 : 0)
                return score(b) - score(a)
            })
            return ranked[0] ?? null
        })
    }

    createConnection(
        input: NewChatopsConnection
    ): ReturnType<ChatopsStoreReads['createConnection']> {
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
        patch: ChatopsConnectionPatch
    ): ReturnType<ChatopsStoreReads['updateConnection']> {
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
        input: NewChatopsInvocation
    ): ReturnType<ChatopsStoreReads['insertInvocation']> {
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
    ): ReturnType<ChatopsStoreReads['findInvocationByEvent']> {
        return Effect.gen(function* () {
            const database = yield* DatabasePort
            const [row] = yield* storage(database, (db) =>
                db
                    .select()
                    .from(chatopsInvocations)
                    .where(
                        and(
                            eq(chatopsInvocations.connectionId, connectionId),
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
        patch: ChatopsInvocationPatch
    ): ReturnType<ChatopsStoreReads['updateInvocation']> {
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
            if (row === undefined) {
                return yield* Effect.die(
                    new Error('chatops invocation update returned no row')
                )
            }
            return toInvocation(row)
        })
    }

    listInvocations(
        connectionId: string | undefined,
        limit: number
    ): ReturnType<ChatopsStoreReads['listInvocations']> {
        return Effect.gen(function* () {
            const database = yield* DatabasePort
            const rows = yield* storage(database, (db) =>
                db
                    .select()
                    .from(chatopsInvocations)
                    .where(
                        connectionId === undefined
                            ? undefined
                            : eq(chatopsInvocations.connectionId, connectionId)
                    )
                    .orderBy(desc(chatopsInvocations.createdAt))
                    .limit(Math.min(limit, 200))
            )
            return rows.map(toInvocation)
        })
    }
}

export class ChatopsRepository {
    static readonly live = ChatopsRepositoryImpl
}
