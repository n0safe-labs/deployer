import { Controller } from '@nestjs/common'
import { Implement } from '@orpc/nest'

import { accessDelegated, procedure } from '@deployer/nest-effect'
import { secretsProviderContract } from '@deployer/runtime-contracts/modules/secrets-providers'
import {
    requireAuth,
    requirePlatformRole,
} from '@deployer/shared/core/modules/auth/orpc/middlewares/middlewares'

import { SecretsProviders } from './secrets-provider.service'

/**
 * Registering an external secrets provider is an operational act: its token can
 * read every secret the platform's workloads reference. Reads stay available to
 * any authenticated caller; writes, credential rotation and the live test need
 * a platform operator.
 */
const SECRETS_PROVIDER_OPERATOR_ROLES = [
    'superAdmin',
    'admin',
    'operator',
] as const

const WRITE_DELEGATED =
    'the runtime owns the sealed provider document, the HTTP client and the reference guard; the BFF forwards the caller and re-checks the platform role'

const READ_DELEGATED =
    'the runtime owns the sealed provider document and the live probe; the BFF forwards the caller'

@Controller()
export class SecretsProvidersController {
    @Implement(secretsProviderContract.list)
    list() {
        return procedure(secretsProviderContract.list)
            .use(requireAuth())
            .use(accessDelegated(READ_DELEGATED))
            .effect(function* () {
                const providers = yield* SecretsProviders
                return yield* providers.list()
            })
    }

    @Implement(secretsProviderContract.get)
    get() {
        return procedure(secretsProviderContract.get)
            .use(requireAuth())
            .use(accessDelegated(READ_DELEGATED))
            .effect(function* ({ input }) {
                const providers = yield* SecretsProviders
                return yield* providers.get(input.params.provider)
            })
    }

    @Implement(secretsProviderContract.upsert)
    upsert() {
        return procedure(secretsProviderContract.upsert)
            .use(requireAuth())
            .use(requirePlatformRole([...SECRETS_PROVIDER_OPERATOR_ROLES]))
            .use(accessDelegated(WRITE_DELEGATED))
            .effect(function* ({ input, context }) {
                const providers = yield* SecretsProviders
                return yield* providers.upsert(
                    input.params.provider,
                    input.body,
                    context.auth.user.id
                )
            })
    }

    @Implement(secretsProviderContract.delete)
    delete() {
        return procedure(secretsProviderContract.delete)
            .use(requireAuth())
            .use(requirePlatformRole([...SECRETS_PROVIDER_OPERATOR_ROLES]))
            .use(accessDelegated(WRITE_DELEGATED))
            .effect(function* ({ input }) {
                const providers = yield* SecretsProviders
                return yield* providers.remove(input.params.provider)
            })
    }

    @Implement(secretsProviderContract.test)
    test() {
        return procedure(secretsProviderContract.test)
            .use(requireAuth())
            .use(requirePlatformRole([...SECRETS_PROVIDER_OPERATOR_ROLES]))
            .use(accessDelegated(WRITE_DELEGATED))
            .effect(function* ({ input }) {
                const providers = yield* SecretsProviders
                return yield* providers.test(input.params.provider)
            })
    }

    @Implement(secretsProviderContract.status)
    status() {
        return procedure(secretsProviderContract.status)
            .use(requireAuth())
            .use(requirePlatformRole([...SECRETS_PROVIDER_OPERATOR_ROLES]))
            .use(accessDelegated(READ_DELEGATED))
            .effect(function* ({ input }) {
                const providers = yield* SecretsProviders
                return yield* providers.status(input.params.provider)
            })
    }

    @Implement(secretsProviderContract.keys)
    keys() {
        return procedure(secretsProviderContract.keys)
            .use(requireAuth())
            .use(requirePlatformRole([...SECRETS_PROVIDER_OPERATOR_ROLES]))
            .use(accessDelegated(READ_DELEGATED))
            .effect(function* ({ input }) {
                const providers = yield* SecretsProviders
                return yield* providers.keys(
                    input.params.provider,
                    input.body.path
                )
            })
    }

    @Implement(secretsProviderContract.rotate)
    rotate() {
        return procedure(secretsProviderContract.rotate)
            .use(requireAuth())
            .use(requirePlatformRole([...SECRETS_PROVIDER_OPERATOR_ROLES]))
            .use(accessDelegated(WRITE_DELEGATED))
            .effect(function* ({ input, context }) {
                const providers = yield* SecretsProviders
                return yield* providers.rotate(
                    input.params.provider,
                    input.body,
                    context.auth.user.id
                )
            })
    }
}
