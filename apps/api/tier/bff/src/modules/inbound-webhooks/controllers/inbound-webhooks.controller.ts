import { Controller } from '@nestjs/common'
import { Implement } from '@orpc/nest'

import { inboundWebhooksContract } from '@deployer/bff-contracts/modules/webhooks/inbound-webhooks'
import { accessDelegated, procedure } from '@deployer/nest-effect'
import {
    requireAuth,
    requirePlatformRole,
} from '@deployer/shared/core/modules/auth/orpc/middlewares/middlewares'

import { platformAuditActor } from '../../platform-audit/platform-audit.actor'
import { InboundWebhooksService } from '../services/inbound-webhooks.service'

/** Writes and reads are platform configuration: only platform admins may manage them. */
export const INBOUND_WEBHOOK_ADMIN_ROLES = ['superAdmin', 'admin'] as const

const DELEGATED =
    'the BFF resolves the tenant from the authenticated session, scopes every endpoint/event row to it, keeps secrets write-only and validates runbook bindings against the runtime; platform admins only'

const contract = inboundWebhooksContract

/**
 * `/inbound-webhooks` admin surface. The public receiver is the sibling plain
 * controller: endpoint id + shared secret authenticate it, so it is not an oRPC
 * procedure and carries no access declaration.
 */
@Controller()
export class InboundWebhooksController {
    @Implement(contract.list)
    list() {
        return procedure(contract.list)
            .use(requireAuth())
            .use(requirePlatformRole([...INBOUND_WEBHOOK_ADMIN_ROLES]))
            .use(accessDelegated(DELEGATED))
            .effect(function* () {
                const service = yield* InboundWebhooksService
                return yield* service.list()
            })
    }

    @Implement(contract.get)
    get() {
        return procedure(contract.get)
            .use(requireAuth())
            .use(requirePlatformRole([...INBOUND_WEBHOOK_ADMIN_ROLES]))
            .use(accessDelegated(DELEGATED))
            .effect(function* ({ input }) {
                const service = yield* InboundWebhooksService
                return yield* service.get(input.params.id)
            })
    }

    @Implement(contract.create)
    create() {
        return procedure(contract.create)
            .use(requireAuth())
            .use(requirePlatformRole([...INBOUND_WEBHOOK_ADMIN_ROLES]))
            .use(accessDelegated(DELEGATED))
            .effect(function* ({ context, input }) {
                const service = yield* InboundWebhooksService
                return yield* service.create(
                    platformAuditActor(context.auth.requireAuth().user),
                    input
                )
            })
    }

    @Implement(contract.update)
    update() {
        return procedure(contract.update)
            .use(requireAuth())
            .use(requirePlatformRole([...INBOUND_WEBHOOK_ADMIN_ROLES]))
            .use(accessDelegated(DELEGATED))
            .effect(function* ({ context, input }) {
                const service = yield* InboundWebhooksService
                return yield* service.update(
                    platformAuditActor(context.auth.requireAuth().user),
                    input.params.id,
                    input.body
                )
            })
    }

    @Implement(contract.enable)
    enable() {
        return procedure(contract.enable)
            .use(requireAuth())
            .use(requirePlatformRole([...INBOUND_WEBHOOK_ADMIN_ROLES]))
            .use(accessDelegated(DELEGATED))
            .effect(function* ({ context, input }) {
                const service = yield* InboundWebhooksService
                return yield* service.enable(
                    platformAuditActor(context.auth.requireAuth().user),
                    input.params.id,
                    input.body
                )
            })
    }

    @Implement(contract.disable)
    disable() {
        return procedure(contract.disable)
            .use(requireAuth())
            .use(requirePlatformRole([...INBOUND_WEBHOOK_ADMIN_ROLES]))
            .use(accessDelegated(DELEGATED))
            .effect(function* ({ context, input }) {
                const service = yield* InboundWebhooksService
                return yield* service.disable(
                    platformAuditActor(context.auth.requireAuth().user),
                    input.params.id,
                    input.body
                )
            })
    }

    @Implement(contract.rotateSecret)
    rotateSecret() {
        return procedure(contract.rotateSecret)
            .use(requireAuth())
            .use(requirePlatformRole([...INBOUND_WEBHOOK_ADMIN_ROLES]))
            .use(accessDelegated(DELEGATED))
            .effect(function* ({ context, input }) {
                const service = yield* InboundWebhooksService
                return yield* service.rotateSecret(
                    platformAuditActor(context.auth.requireAuth().user),
                    input.params.id,
                    input.body
                )
            })
    }

    @Implement(contract.delete)
    delete() {
        return procedure(contract.delete)
            .use(requireAuth())
            .use(requirePlatformRole([...INBOUND_WEBHOOK_ADMIN_ROLES]))
            .use(accessDelegated(DELEGATED))
            .effect(function* ({ context, input }) {
                const service = yield* InboundWebhooksService
                return yield* service.remove(
                    platformAuditActor(context.auth.requireAuth().user),
                    input.params.id
                )
            })
    }

    @Implement(contract.test)
    test() {
        return procedure(contract.test)
            .use(requireAuth())
            .use(requirePlatformRole([...INBOUND_WEBHOOK_ADMIN_ROLES]))
            .use(accessDelegated(DELEGATED))
            .effect(function* ({ context, input }) {
                const service = yield* InboundWebhooksService
                return yield* service.test(
                    platformAuditActor(context.auth.requireAuth().user),
                    input.params.id
                )
            })
    }

    @Implement(contract.listEvents)
    listEvents() {
        return procedure(contract.listEvents)
            .use(requireAuth())
            .use(requirePlatformRole([...INBOUND_WEBHOOK_ADMIN_ROLES]))
            .use(accessDelegated(DELEGATED))
            .effect(function* ({ input }) {
                const service = yield* InboundWebhooksService
                return yield* service.listEvents(input.query)
            })
    }

    @Implement(contract.getEvent)
    getEvent() {
        return procedure(contract.getEvent)
            .use(requireAuth())
            .use(requirePlatformRole([...INBOUND_WEBHOOK_ADMIN_ROLES]))
            .use(accessDelegated(DELEGATED))
            .effect(function* ({ input }) {
                const service = yield* InboundWebhooksService
                return yield* service.getEvent(input.params.eventId)
            })
    }
}
