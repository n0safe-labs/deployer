import { Controller } from '@nestjs/common'
import { Implement } from '@orpc/nest'

import { cdnContract } from '@deployer/bff-contracts/modules/cdn'
import { accessDelegated, procedure } from '@deployer/nest-effect'

import {
    requireAuth,
    requirePlatformRole,
} from '@deployer/shared/core/modules/auth/orpc/middlewares/middlewares'

import { CdnService } from '../services/cdn.service'

/** CDN configuration is platform-operator work. */
const CDN_ROLES = ['superAdmin', 'admin', 'operator'] as const

const DELEGATED =
    'the runtime owns the configuration rows, the published-host fact and the purge provider call; the BFF forwards the caller credentials and re-checks the platform role'

/**
 * `/edge` CDN section.
 *
 * The runtime re-checks the platform role and project access on the leg it
 * receives. The BFF gates first, then forwards the caller unchanged. A
 * `refused` purge is a typed result and reaches the screen as one.
 */
@Controller()
export class CdnController {
    @Implement(cdnContract.list)
    list() {
        return procedure(cdnContract.list)
            .use(requireAuth())
            .use(requirePlatformRole([...CDN_ROLES]))
            .use(accessDelegated(DELEGATED))
            .effect(function* ({ input }) {
                const cdn = yield* CdnService
                return yield* cdn.list(input.query)
            })
    }

    @Implement(cdnContract.get)
    get() {
        return procedure(cdnContract.get)
            .use(requireAuth())
            .use(requirePlatformRole([...CDN_ROLES]))
            .use(accessDelegated(DELEGATED))
            .effect(function* ({ input }) {
                const cdn = yield* CdnService
                return yield* cdn.get(input.params.id)
            })
    }

    @Implement(cdnContract.create)
    create() {
        return procedure(cdnContract.create)
            .use(requireAuth())
            .use(requirePlatformRole([...CDN_ROLES]))
            .use(accessDelegated(DELEGATED))
            .effect(function* ({ input }) {
                const cdn = yield* CdnService
                return yield* cdn.create(input)
            })
    }

    @Implement(cdnContract.update)
    update() {
        return procedure(cdnContract.update)
            .use(requireAuth())
            .use(requirePlatformRole([...CDN_ROLES]))
            .use(accessDelegated(DELEGATED))
            .effect(function* ({ input }) {
                const cdn = yield* CdnService
                return yield* cdn.update(input.params.id, input.body)
            })
    }

    @Implement(cdnContract.delete)
    delete() {
        return procedure(cdnContract.delete)
            .use(requireAuth())
            .use(requirePlatformRole([...CDN_ROLES]))
            .use(accessDelegated(DELEGATED))
            .effect(function* ({ input }) {
                const cdn = yield* CdnService
                return yield* cdn.remove(input.params.id)
            })
    }

    @Implement(cdnContract.purge)
    purge() {
        return procedure(cdnContract.purge)
            .use(requireAuth())
            .use(requirePlatformRole([...CDN_ROLES]))
            .use(accessDelegated(DELEGATED))
            .effect(function* ({ input }) {
                const cdn = yield* CdnService
                return yield* cdn.purge(input.params.id, input.body)
            })
    }

    @Implement(cdnContract.purges)
    purges() {
        return procedure(cdnContract.purges)
            .use(requireAuth())
            .use(requirePlatformRole([...CDN_ROLES]))
            .use(accessDelegated(DELEGATED))
            .effect(function* ({ input }) {
                const cdn = yield* CdnService
                return yield* cdn.purges(input.params.id, input.query.limit)
            })
    }

    @Implement(cdnContract.status)
    status() {
        return procedure(cdnContract.status)
            .use(requireAuth())
            .use(requirePlatformRole([...CDN_ROLES]))
            .use(accessDelegated(DELEGATED))
            .effect(function* () {
                const cdn = yield* CdnService
                return yield* cdn.status()
            })
    }
}
