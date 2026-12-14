import { Controller } from '@nestjs/common'
import { Implement } from '@orpc/nest'

import { bffContract } from '@deployer/bff-contracts'
import { accessDelegated, procedure } from '@deployer/nest-effect'

import { requireAuth } from '@deployer/shared/core/modules/auth/orpc/middlewares/middlewares'

import { ConfigService } from '../services/config.service'

const DELEGATED =
    'the fleet and ingress services own the configuration and decide what this caller may read or change; the BFF forwards the credentials and never writes node_config itself'

/**
 * The config facade: read the effective document, read one key, diff against
 * defaults, export (already redacted), and apply a single writable key through
 * its owner.
 *
 * No `--include-secrets`: there is no raw database URL in any answer.
 */
@Controller()
export class ConfigController {
    @Implement(bffContract.config.effective)
    effective() {
        return procedure(bffContract.config.effective)
            .use(requireAuth())
            .use(accessDelegated(DELEGATED))
            .effect(function* () {
                const config = yield* ConfigService
                return yield* config.effective()
            })
    }

    @Implement(bffContract.config.get)
    get() {
        return procedure(bffContract.config.get)
            .use(requireAuth())
            .use(accessDelegated(DELEGATED))
            .effect(function* ({ input }) {
                const config = yield* ConfigService
                return yield* config.get(input.query.key)
            })
    }

    @Implement(bffContract.config.set)
    set() {
        return procedure(bffContract.config.set)
            .use(requireAuth())
            .use(accessDelegated(DELEGATED))
            .effect(function* ({ input }) {
                const config = yield* ConfigService
                return yield* config.set(input.key, input.value)
            })
    }

    @Implement(bffContract.config.export)
    export() {
        return procedure(bffContract.config.export)
            .use(requireAuth())
            .use(accessDelegated(DELEGATED))
            .effect(function* () {
                const config = yield* ConfigService
                return yield* config.export()
            })
    }

    @Implement(bffContract.config.diff)
    diff() {
        return procedure(bffContract.config.diff)
            .use(requireAuth())
            .use(accessDelegated(DELEGATED))
            .effect(function* () {
                const config = yield* ConfigService
                return yield* config.diff()
            })
    }
}
