import { Controller } from '@nestjs/common'
import { Implement } from '@orpc/nest'

import { bffContract } from '@deployer/bff-contracts'
import { accessDelegated, procedure } from '@deployer/nest-effect'

import { requireAuth } from '@deployer/shared/core/modules/auth/orpc/middlewares/middlewares'

import { SecretsService } from '../services/secrets.service'

const DELEGATED =
    'fleet decides who may read, rotate or retire the platform secrets and checks the step-up proof; the BFF forwards the credentials'

/**
 * Where each platform secret is held, and rotating or retiring a generation.
 *
 * Access is delegated: the capabilities (`platform.secret:read`, `:rotate`, `:retire`) and the
 * passkey proof are fleet's to check.
 */
@Controller()
export class SettingsSecretsController {
    @Implement(bffContract.settings.secretsGet)
    secretsGet() {
        return procedure(bffContract.settings.secretsGet)
            .use(requireAuth())
            .use(accessDelegated(DELEGATED))
            .effect(function* () {
                const secrets = yield* SecretsService
                return yield* secrets.overview()
            })
    }

    @Implement(bffContract.settings.secretsStored)
    secretsStored() {
        return procedure(bffContract.settings.secretsStored)
            .use(requireAuth())
            .use(accessDelegated(DELEGATED))
            .effect(function* () {
                const secrets = yield* SecretsService
                return yield* secrets.stored()
            })
    }

    @Implement(bffContract.settings.secretsRotate)
    secretsRotate() {
        return procedure(bffContract.settings.secretsRotate)
            .use(requireAuth())
            .use(accessDelegated(DELEGATED))
            .effect(function* () {
                const secrets = yield* SecretsService
                return yield* secrets.rotate()
            })
    }

    @Implement(bffContract.settings.secretsRetire)
    secretsRetire() {
        return procedure(bffContract.settings.secretsRetire)
            .use(requireAuth())
            .use(accessDelegated(DELEGATED))
            .effect(function* ({ input }) {
                const secrets = yield* SecretsService
                return yield* secrets.retire(input.generation)
            })
    }
}
