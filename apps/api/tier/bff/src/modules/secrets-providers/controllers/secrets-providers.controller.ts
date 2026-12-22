import { Controller } from '@nestjs/common'
import { Implement } from '@orpc/nest'

import { secretsProvidersContract } from '@deployer/bff-contracts/modules/secrets-providers'
import {
    accessDelegated,
    accessRequired,
    procedure,
} from '@deployer/nest-effect'
import {
    requireAuth,
    requirePlatformRole,
} from '@deployer/shared/core/modules/auth/orpc/middlewares/middlewares'

import { PlatformSecretAccess } from '../secrets-providers.access'
import { SecretsProvidersService } from '../services/secrets-providers.service'

/** Provider credentials can read every referenced secret; writes are operator-only. */
const SECRETS_PROVIDER_OPERATOR_ROLES = [
    'superAdmin',
    'admin',
    'operator',
] as const

const READ_DELEGATED =
    'the runtime owns the sealed provider document and the live probe; the BFF forwards the credentials'

const WRITE_DELEGATED =
    'the runtime owns the sealed credentials, the reference guard and the probe; the BFF forwards the credentials and re-checks the platform role'

const PLATFORM_SECRET_REVEAL_ROLES = ['superAdmin', 'admin'] as const
const PLATFORM_SECRET_DELEGATED =
    'the runtime owns the tenant-scoped named-secret store, sealed versions, reveal and audit ledger; the BFF forwards the caller, forwards the step-up status and re-checks the platform role'

const contract = secretsProvidersContract

/**
 * `/settings/secrets/providers` — Vault and Infisical as external secret sources.
 *
 * Reads are authenticated; saving, deleting, testing and rotating credentials
 * require a platform operator role on both sides of the boundary. No procedure
 * polls: the status read is a live probe when the screen opens, and every
 * mutation invalidates the small scope.
 */
@Controller()
export class SecretsProvidersController {
    @Implement(contract.list)
    list() {
        return procedure(contract.list)
            .use(requireAuth())
            .use(accessDelegated(READ_DELEGATED))
            .effect(function* () {
                const providers = yield* SecretsProvidersService
                return yield* providers.list()
            })
    }

    @Implement(contract.get)
    get() {
        return procedure(contract.get)
            .use(requireAuth())
            .use(accessDelegated(READ_DELEGATED))
            .effect(function* ({ input }) {
                const providers = yield* SecretsProvidersService
                return yield* providers.get(input.params.provider)
            })
    }

    @Implement(contract.upsert)
    upsert() {
        return procedure(contract.upsert)
            .use(requireAuth())
            .use(requirePlatformRole([...SECRETS_PROVIDER_OPERATOR_ROLES]))
            .use(accessDelegated(WRITE_DELEGATED))
            .effect(function* ({ input }) {
                const providers = yield* SecretsProvidersService
                return yield* providers.upsert(
                    input.params.provider,
                    input.body
                )
            })
    }

    @Implement(contract.delete)
    delete() {
        return procedure(contract.delete)
            .use(requireAuth())
            .use(requirePlatformRole([...SECRETS_PROVIDER_OPERATOR_ROLES]))
            .use(accessDelegated(WRITE_DELEGATED))
            .effect(function* ({ input }) {
                const providers = yield* SecretsProvidersService
                return yield* providers.remove(input.params.provider)
            })
    }

    @Implement(contract.test)
    test() {
        return procedure(contract.test)
            .use(requireAuth())
            .use(requirePlatformRole([...SECRETS_PROVIDER_OPERATOR_ROLES]))
            .use(accessDelegated(WRITE_DELEGATED))
            .effect(function* ({ input }) {
                const providers = yield* SecretsProvidersService
                return yield* providers.test(input.params.provider)
            })
    }

    @Implement(contract.status)
    status() {
        return procedure(contract.status)
            .use(requireAuth())
            .use(requirePlatformRole([...SECRETS_PROVIDER_OPERATOR_ROLES]))
            .use(accessDelegated(READ_DELEGATED))
            .effect(function* ({ input }) {
                const providers = yield* SecretsProvidersService
                return yield* providers.status(input.params.provider)
            })
    }

    @Implement(contract.keys)
    keys() {
        return procedure(contract.keys)
            .use(requireAuth())
            .use(requirePlatformRole([...SECRETS_PROVIDER_OPERATOR_ROLES]))
            .use(accessDelegated(READ_DELEGATED))
            .effect(function* ({ input }) {
                const providers = yield* SecretsProvidersService
                return yield* providers.keys(input.params.provider, input.body)
            })
    }

    @Implement(contract.rotate)
    rotate() {
        return procedure(contract.rotate)
            .use(requireAuth())
            .use(requirePlatformRole([...SECRETS_PROVIDER_OPERATOR_ROLES]))
            .use(accessDelegated(WRITE_DELEGATED))
            .effect(function* ({ input }) {
                const providers = yield* SecretsProvidersService
                return yield* providers.rotate(
                    input.params.provider,
                    input.body
                )
            })
    }

    @Implement(contract.platformSecrets.list)
    listPlatformSecrets() {
        return procedure(contract.platformSecrets.list)
            .use(requireAuth())
            .use(requirePlatformRole([...SECRETS_PROVIDER_OPERATOR_ROLES]))
            .use(accessDelegated(PLATFORM_SECRET_DELEGATED))
            .effect(function* ({ input }) {
                const providers = yield* SecretsProvidersService
                return yield* providers.listPlatformSecrets(input.query)
            })
    }

    @Implement(contract.platformSecrets.create)
    createPlatformSecret() {
        return procedure(contract.platformSecrets.create)
            .use(requireAuth())
            .use(requirePlatformRole([...SECRETS_PROVIDER_OPERATOR_ROLES]))
            .use(accessDelegated(PLATFORM_SECRET_DELEGATED))
            .effect(function* ({ input }) {
                const providers = yield* SecretsProvidersService
                return yield* providers.createPlatformSecret(input)
            })
    }

    @Implement(contract.platformSecrets.get)
    getPlatformSecret() {
        return procedure(contract.platformSecrets.get)
            .use(requireAuth())
            .use(requirePlatformRole([...SECRETS_PROVIDER_OPERATOR_ROLES]))
            .use(accessDelegated(PLATFORM_SECRET_DELEGATED))
            .effect(function* ({ input }) {
                const providers = yield* SecretsProvidersService
                return yield* providers.getPlatformSecret(input.params.secretId)
            })
    }

    @Implement(contract.platformSecrets.update)
    updatePlatformSecret() {
        return procedure(contract.platformSecrets.update)
            .use(requireAuth())
            .use(requirePlatformRole([...SECRETS_PROVIDER_OPERATOR_ROLES]))
            .use(accessDelegated(PLATFORM_SECRET_DELEGATED))
            .effect(function* ({ input }) {
                const providers = yield* SecretsProvidersService
                return yield* providers.updatePlatformSecret(
                    input.params.secretId,
                    input.body ?? {}
                )
            })
    }

    @Implement(contract.platformSecrets.rotate)
    rotatePlatformSecret() {
        return procedure(contract.platformSecrets.rotate)
            .use(requireAuth())
            .use(requirePlatformRole([...SECRETS_PROVIDER_OPERATOR_ROLES]))
            .use(accessDelegated(PLATFORM_SECRET_DELEGATED))
            .effect(function* ({ input }) {
                const providers = yield* SecretsProvidersService
                return yield* providers.rotatePlatformSecret(
                    input.params.secretId,
                    input.body
                )
            })
    }

    @Implement(contract.platformSecrets.reveal)
    revealPlatformSecret() {
        return procedure(contract.platformSecrets.reveal)
            .use(requireAuth())
            .use(requirePlatformRole([...PLATFORM_SECRET_REVEAL_ROLES]))
            .use(accessRequired(PlatformSecretAccess.can('reveal')))
            .effect(function* ({ input }) {
                const providers = yield* SecretsProvidersService
                return yield* providers.revealPlatformSecret(
                    input.params.secretId
                )
            })
    }

    @Implement(contract.platformSecrets.history)
    historyPlatformSecret() {
        return procedure(contract.platformSecrets.history)
            .use(requireAuth())
            .use(requirePlatformRole([...SECRETS_PROVIDER_OPERATOR_ROLES]))
            .use(accessDelegated(PLATFORM_SECRET_DELEGATED))
            .effect(function* ({ input }) {
                const providers = yield* SecretsProvidersService
                return yield* providers.historyPlatformSecret(
                    input.params.secretId
                )
            })
    }

    @Implement(contract.platformSecrets.delete)
    deletePlatformSecret() {
        return procedure(contract.platformSecrets.delete)
            .use(requireAuth())
            .use(requirePlatformRole([...SECRETS_PROVIDER_OPERATOR_ROLES]))
            .use(accessDelegated(PLATFORM_SECRET_DELEGATED))
            .effect(function* ({ input }) {
                const providers = yield* SecretsProvidersService
                return yield* providers.removePlatformSecret(
                    input.params.secretId
                )
            })
    }
}
