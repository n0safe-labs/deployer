import { Context, Effect } from 'effect'

import { callIdentityInternal } from '../../platform-audit/repositories/platform-internal.client'
import type {
    ChatopsConnectionPatch,
    ChatopsConnectionRecord,
    ChatopsInvocationPatch,
    ChatopsInvocationRecord,
    ChatopsStoreReads,
    NewChatopsConnection,
    NewChatopsInvocation,
} from '../chatops.port'

const connectionPatchInput = (patch: ChatopsConnectionPatch) => ({
    ...(patch.name === undefined ? {} : { name: patch.name }),
    ...(patch.workspaceId === undefined
        ? {}
        : { workspaceId: patch.workspaceId }),
    ...(patch.appId === undefined ? {} : { appId: patch.appId }),
    ...(patch.signingSecret === undefined
        ? {}
        : { signingSecret: patch.signingSecret }),
    ...(patch.botToken === undefined ? {} : { botToken: patch.botToken }),
    ...(patch.publicKey === undefined ? {} : { publicKey: patch.publicKey }),
    ...(patch.status === undefined ? {} : { status: patch.status }),
    ...(patch.capabilities === undefined
        ? {}
        : { capabilities: [...patch.capabilities] }),
    ...(patch.userMappings === undefined
        ? {}
        : { userMappings: { ...patch.userMappings } }),
    ...(patch.isEnabled === undefined ? {} : { isEnabled: patch.isEnabled }),
})

const invocationPatchInput = (patch: ChatopsInvocationPatch) => ({
    ...(patch.status === undefined ? {} : { status: patch.status }),
    ...(patch.resultSummary === undefined
        ? {}
        : { resultSummary: patch.resultSummary }),
    ...(patch.error === undefined ? {} : { error: patch.error }),
})

/**
 * The ChatOps store adapter over identity's peer-only internal contract.
 * Identity owns `chatops_connections` and `chatops_invocations`; credentials are
 * only returned over that signed internal boundary for webhook verification.
 */
export class ChatopsRepository extends Context.Service<
    ChatopsRepository,
    ChatopsStoreReads
>()('bff/ChatopsStorePort') {
    static readonly live = class ChatopsRepositoryImpl implements ChatopsStoreReads {
        listConnections(
            organizationId: string
        ): ReturnType<ChatopsStoreReads['listConnections']> {
            return callIdentityInternal((client) =>
                client
                    .listChatopsConnections({ organizationId })
                    .pipe(Effect.map((result) => result.connections))
            )
        }

        findConnectionById(
            id: string,
            organizationId: string
        ): ReturnType<ChatopsStoreReads['findConnectionById']> {
            return callIdentityInternal((client) =>
                client.findChatopsConnection({ id, organizationId })
            )
        }

        findByProviderWorkspace(
            provider: Parameters<
                ChatopsStoreReads['findByProviderWorkspace']
            >[0],
            workspaceId: string,
            preferredOrganizationId: string
        ): ReturnType<ChatopsStoreReads['findByProviderWorkspace']> {
            return callIdentityInternal((client) =>
                client.findChatopsConnectionByProviderWorkspace({
                    provider,
                    workspaceId,
                    preferredOrganizationId,
                })
            )
        }

        createConnection(
            input: NewChatopsConnection
        ): ReturnType<ChatopsStoreReads['createConnection']> {
            return callIdentityInternal((client) =>
                client.createChatopsConnection({
                    ...input,
                    capabilities: [...input.capabilities],
                    userMappings: { ...input.userMappings },
                })
            )
        }

        updateConnection(
            id: string,
            organizationId: string,
            patch: ChatopsConnectionPatch
        ): ReturnType<ChatopsStoreReads['updateConnection']> {
            return callIdentityInternal((client) =>
                client.updateChatopsConnection({
                    id,
                    organizationId,
                    patch: connectionPatchInput(patch),
                })
            )
        }

        insertInvocation(
            input: NewChatopsInvocation
        ): ReturnType<ChatopsStoreReads['insertInvocation']> {
            return callIdentityInternal((client) =>
                client.createChatopsInvocation({
                    ...input,
                    payload:
                        input.payload === null ? null : { ...input.payload },
                })
            )
        }

        findInvocationByEvent(
            connectionId: string,
            providerEventId: string
        ): ReturnType<ChatopsStoreReads['findInvocationByEvent']> {
            return callIdentityInternal((client) =>
                client.findChatopsInvocationByEvent({
                    connectionId,
                    providerEventId,
                })
            )
        }

        updateInvocation(
            id: string,
            patch: ChatopsInvocationPatch
        ): ReturnType<ChatopsStoreReads['updateInvocation']> {
            return callIdentityInternal((client) =>
                client.updateChatopsInvocation({
                    id,
                    patch: invocationPatchInput(patch),
                })
            ).pipe(
                Effect.flatMap((row): Effect.Effect<ChatopsInvocationRecord> =>
                    row === null
                        ? Effect.die(
                              new Error(
                                  'chatops invocation update returned no row'
                              )
                          )
                        : Effect.succeed(row)
                )
            )
        }

        listInvocations(
            connectionId: string | undefined,
            limit: number
        ): ReturnType<ChatopsStoreReads['listInvocations']> {
            return callIdentityInternal((client) =>
                client
                    .listChatopsInvocations({
                        connectionId: connectionId ?? null,
                        limit,
                    })
                    .pipe(Effect.map((result) => result.invocations))
            )
        }
    }
}
