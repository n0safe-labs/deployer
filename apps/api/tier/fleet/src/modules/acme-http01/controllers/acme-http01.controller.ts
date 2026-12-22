import { Controller } from '@nestjs/common'
import { Implement } from '@orpc/nest'

import { acmeHttp01Contract } from '@deployer/fleet-contracts/modules/acme-http01/contracts'
import { accessRequired, procedure } from '@deployer/nest-effect'
import {
    requireAuth,
    requirePlatformRole,
} from '@deployer/shared/core/modules/auth/orpc/middlewares/middlewares'

import { Edge } from '@/core/access/fleet.resources'

import { AcmeHttp01Service } from '../acme-http01.service'

/** Issuing a certificate is an admin act, matching existing certificate issuance. */
const HTTP01_ADMIN_ROLES = ['superAdmin', 'admin']
const HTTP01_READ_ROLES = ['superAdmin', 'admin', 'operator']

@Controller()
export class AcmeHttp01Controller {
    @Implement(acmeHttp01Contract.start)
    start() {
        return procedure(acmeHttp01Contract.start)
            .use(requireAuth())
            .use(accessRequired(Edge.can('manage')))
            .use(requirePlatformRole(HTTP01_ADMIN_ROLES))
            .effect(function* ({ input, context }) {
                const service = yield* AcmeHttp01Service
                return yield* service.start(input, {
                    actorId: context.auth.user.id,
                })
            })
    }

    @Implement(acmeHttp01Contract.resume)
    resume() {
        return procedure(acmeHttp01Contract.resume)
            .use(requireAuth())
            .use(accessRequired(Edge.can('manage')))
            .use(requirePlatformRole(HTTP01_ADMIN_ROLES))
            .effect(function* ({ input, context }) {
                const service = yield* AcmeHttp01Service
                return yield* service.resume(input.params.id, {
                    actorId: context.auth.user.id,
                })
            })
    }

    @Implement(acmeHttp01Contract.get)
    get() {
        return procedure(acmeHttp01Contract.get)
            .use(requireAuth())
            .use(accessRequired(Edge.can('read')))
            .use(requirePlatformRole(HTTP01_READ_ROLES))
            .effect(function* ({ input }) {
                const service = yield* AcmeHttp01Service
                return yield* service.get(input.params.id)
            })
    }

    @Implement(acmeHttp01Contract.list)
    list() {
        return procedure(acmeHttp01Contract.list)
            .use(requireAuth())
            .use(accessRequired(Edge.can('read')))
            .use(requirePlatformRole(HTTP01_READ_ROLES))
            .effect(function* ({ input }) {
                const service = yield* AcmeHttp01Service
                return yield* service.list(input.query ?? {})
            })
    }

    @Implement(acmeHttp01Contract.cancel)
    cancel() {
        return procedure(acmeHttp01Contract.cancel)
            .use(requireAuth())
            .use(accessRequired(Edge.can('manage')))
            .use(requirePlatformRole(HTTP01_ADMIN_ROLES))
            .effect(function* ({ input, context }) {
                const service = yield* AcmeHttp01Service
                return yield* service.cancel(input.params.id, input.body, {
                    actorId: context.auth.user.id,
                })
            })
    }

    @Implement(acmeHttp01Contract.retry)
    retry() {
        return procedure(acmeHttp01Contract.retry)
            .use(requireAuth())
            .use(accessRequired(Edge.can('manage')))
            .use(requirePlatformRole(HTTP01_ADMIN_ROLES))
            .effect(function* ({ input, context }) {
                const service = yield* AcmeHttp01Service
                return yield* service.retry(input.params.id, {
                    actorId: context.auth.user.id,
                })
            })
    }

    @Implement(acmeHttp01Contract.attempts)
    attempts() {
        return procedure(acmeHttp01Contract.attempts)
            .use(requireAuth())
            .use(accessRequired(Edge.can('read')))
            .use(requirePlatformRole(HTTP01_READ_ROLES))
            .effect(function* ({ input }) {
                const service = yield* AcmeHttp01Service
                return yield* service.attempts(input.params.id)
            })
    }
}
