import { Controller } from '@nestjs/common'
import { Implement } from '@orpc/nest'

import { identityInternalContract } from '@deployer/identity-contracts'
import { accessDelegated, procedure } from '@deployer/nest-effect'
import { requireSystemActor } from '@deployer/shared/core/modules/auth/orpc/middlewares/middlewares'

import { ChatopsRepository } from '../repositories/chatops.repository'

const DELEGATED_REASON =
    'identity owns chatops_connections and chatops_invocations; the BFF verified its caller and delegates connection/invocation reads and writes. Credentials remain peer-only and are never logged.'

@Controller()
export class ChatopsInternalController {
    @Implement(identityInternalContract.listChatopsConnections)
    listChatopsConnections() {
        return procedure(identityInternalContract.listChatopsConnections)
            .use(requireSystemActor('identity'))
            .use(accessDelegated(DELEGATED_REASON))
            .effect(function* ({ input }) {
                const repository = yield* ChatopsRepository
                return {
                    connections: yield* repository.listConnections(
                        input.organizationId
                    ),
                }
            })
    }

    @Implement(identityInternalContract.findChatopsConnection)
    findChatopsConnection() {
        return procedure(identityInternalContract.findChatopsConnection)
            .use(requireSystemActor('identity'))
            .use(accessDelegated(DELEGATED_REASON))
            .effect(function* ({ input }) {
                const repository = yield* ChatopsRepository
                return yield* repository.findConnectionById(
                    input.id,
                    input.organizationId
                )
            })
    }

    @Implement(
        identityInternalContract.findChatopsConnectionByProviderWorkspace
    )
    findChatopsConnectionByProviderWorkspace() {
        return procedure(
            identityInternalContract.findChatopsConnectionByProviderWorkspace
        )
            .use(requireSystemActor('identity'))
            .use(accessDelegated(DELEGATED_REASON))
            .effect(function* ({ input }) {
                const repository = yield* ChatopsRepository
                return yield* repository.findByProviderWorkspace(
                    input.provider,
                    input.workspaceId,
                    input.preferredOrganizationId
                )
            })
    }

    @Implement(identityInternalContract.createChatopsConnection)
    createChatopsConnection() {
        return procedure(identityInternalContract.createChatopsConnection)
            .use(requireSystemActor('identity'))
            .use(accessDelegated(DELEGATED_REASON))
            .effect(function* ({ input }) {
                const repository = yield* ChatopsRepository
                return yield* repository.createConnection(input)
            })
    }

    @Implement(identityInternalContract.updateChatopsConnection)
    updateChatopsConnection() {
        return procedure(identityInternalContract.updateChatopsConnection)
            .use(requireSystemActor('identity'))
            .use(accessDelegated(DELEGATED_REASON))
            .effect(function* ({ input }) {
                const repository = yield* ChatopsRepository
                return yield* repository.updateConnection(
                    input.id,
                    input.organizationId,
                    input.patch
                )
            })
    }

    @Implement(identityInternalContract.createChatopsInvocation)
    createChatopsInvocation() {
        return procedure(identityInternalContract.createChatopsInvocation)
            .use(requireSystemActor('identity'))
            .use(accessDelegated(DELEGATED_REASON))
            .effect(function* ({ input }) {
                const repository = yield* ChatopsRepository
                return yield* repository.insertInvocation(input)
            })
    }

    @Implement(identityInternalContract.findChatopsInvocationByEvent)
    findChatopsInvocationByEvent() {
        return procedure(identityInternalContract.findChatopsInvocationByEvent)
            .use(requireSystemActor('identity'))
            .use(accessDelegated(DELEGATED_REASON))
            .effect(function* ({ input }) {
                const repository = yield* ChatopsRepository
                return yield* repository.findInvocationByEvent(
                    input.connectionId,
                    input.providerEventId
                )
            })
    }

    @Implement(identityInternalContract.updateChatopsInvocation)
    updateChatopsInvocation() {
        return procedure(identityInternalContract.updateChatopsInvocation)
            .use(requireSystemActor('identity'))
            .use(accessDelegated(DELEGATED_REASON))
            .effect(function* ({ input }) {
                const repository = yield* ChatopsRepository
                return yield* repository.updateInvocation(input.id, input.patch)
            })
    }

    @Implement(identityInternalContract.listChatopsInvocations)
    listChatopsInvocations() {
        return procedure(identityInternalContract.listChatopsInvocations)
            .use(requireSystemActor('identity'))
            .use(accessDelegated(DELEGATED_REASON))
            .effect(function* ({ input }) {
                const repository = yield* ChatopsRepository
                return {
                    invocations: yield* repository.listInvocations(
                        input.connectionId,
                        input.limit
                    ),
                }
            })
    }
}
