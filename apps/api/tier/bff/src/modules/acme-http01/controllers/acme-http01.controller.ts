import { Controller } from '@nestjs/common'
import { Implement } from '@orpc/nest'

import { bffAcmeHttp01Contract } from '@deployer/bff-contracts/modules/acme-http01/acme-http01'
import { accessDelegated, procedure } from '@deployer/nest-effect'
import { requireAuth } from '@deployer/shared/core/modules/auth/orpc/middlewares/middlewares'

import { AcmeHttp01Service } from '../acme-http01.service'

const DELEGATED =
    'the fleet service owns ACME HTTP-01 accounts, orders, encryption, role/capability checks and tenant scoping; the BFF forwards the caller credentials and organization selection'

/**
 * ACME HTTP-01 solver screen procedures. Every procedure requires auth and
 * declares exactly one delegated access middleware; fleet re-checks the
 * operator/admin ceiling and tenant from the forwarded principal.
 */
@Controller()
export class AcmeHttp01Controller {
    @Implement(bffAcmeHttp01Contract.start)
    start() {
        return procedure(bffAcmeHttp01Contract.start)
            .use(requireAuth())
            .use(accessDelegated(DELEGATED))
            .effect(function* ({ input }) {
                const service = yield* AcmeHttp01Service
                return yield* service.start(input)
            })
    }

    @Implement(bffAcmeHttp01Contract.resume)
    resume() {
        return procedure(bffAcmeHttp01Contract.resume)
            .use(requireAuth())
            .use(accessDelegated(DELEGATED))
            .effect(function* ({ input }) {
                const service = yield* AcmeHttp01Service
                return yield* service.resume(input.params.id)
            })
    }

    @Implement(bffAcmeHttp01Contract.status)
    status() {
        return procedure(bffAcmeHttp01Contract.status)
            .use(requireAuth())
            .use(accessDelegated(DELEGATED))
            .effect(function* ({ input }) {
                const service = yield* AcmeHttp01Service
                return yield* service.status(input.params.id)
            })
    }

    @Implement(bffAcmeHttp01Contract.list)
    list() {
        return procedure(bffAcmeHttp01Contract.list)
            .use(requireAuth())
            .use(accessDelegated(DELEGATED))
            .effect(function* ({ input }) {
                const service = yield* AcmeHttp01Service
                return yield* service.list(input.query ?? {})
            })
    }

    @Implement(bffAcmeHttp01Contract.cancel)
    cancel() {
        return procedure(bffAcmeHttp01Contract.cancel)
            .use(requireAuth())
            .use(accessDelegated(DELEGATED))
            .effect(function* ({ input }) {
                const service = yield* AcmeHttp01Service
                return yield* service.cancel(input.params.id, input.body)
            })
    }

    @Implement(bffAcmeHttp01Contract.retry)
    retry() {
        return procedure(bffAcmeHttp01Contract.retry)
            .use(requireAuth())
            .use(accessDelegated(DELEGATED))
            .effect(function* ({ input }) {
                const service = yield* AcmeHttp01Service
                return yield* service.retry(input.params.id)
            })
    }

    @Implement(bffAcmeHttp01Contract.attempts)
    attempts() {
        return procedure(bffAcmeHttp01Contract.attempts)
            .use(requireAuth())
            .use(accessDelegated(DELEGATED))
            .effect(function* ({ input }) {
                const service = yield* AcmeHttp01Service
                return yield* service.attempts(input.params.id)
            })
    }
}
