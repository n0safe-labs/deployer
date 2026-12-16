import { Context, Effect } from 'effect'

import {
    secretsProviderContract,
    type PlatformSecretCreate,
    type PlatformSecretListQuery,
    type PlatformSecretRotate,
    type PlatformSecretUpdate,
    type SecretsProviderKeyPreviewBody,
    type SecretsProviderKind,
    type SecretsProviderRotate,
    type SecretsProviderUpdate,
} from '@deployer/bff-contracts/modules/secrets-providers'
import { stepUpContract } from '@deployer/identity-contracts'
import { platformSecretsContract as runtimePlatformSecretsContract } from '@deployer/runtime-contracts/modules/secrets-providers'

import {
    SecretRotationStepUpRequired,
    SecretRotationStepUpUnavailable,
} from '../../secret-rotation/secret-rotation.errors'
import { SecretsProvidersClientsPort } from '../secrets-providers.clients.port'

function runtime() {
    return Effect.gen(function* () {
        const clients = yield* SecretsProvidersClientsPort
        return clients.effectFor('runtime', secretsProviderContract)
    })
}

function runtimePlatformSecrets() {
    return Effect.gen(function* () {
        const clients = yield* SecretsProvidersClientsPort
        return clients.effectFor('runtime', runtimePlatformSecretsContract)
    })
}

/**
 * The runtime's external secrets providers.
 *
 * The runtime owns the `app_config` documents, the sealed credentials, the HTTP
 * clients, key previews, the delete guard and the live probe. This service
 * forwards the caller's credentials and the exact input; it never sees a
 * decrypted secret and never re-shapes a result.
 */
class SecretsProvidersServiceImpl {
    list() {
        return Effect.gen(function* () {
            const providers = yield* runtime()
            return yield* providers.list({})
        })
    }

    get(provider: SecretsProviderKind) {
        return Effect.gen(function* () {
            const providers = yield* runtime()
            return yield* providers.get({ params: { provider } })
        })
    }

    upsert(provider: SecretsProviderKind, body: SecretsProviderUpdate) {
        return Effect.gen(function* () {
            const providers = yield* runtime()
            return yield* providers.upsert({ params: { provider }, body })
        })
    }

    remove(provider: SecretsProviderKind) {
        return Effect.gen(function* () {
            const providers = yield* runtime()
            return yield* providers.delete({ params: { provider } })
        })
    }

    test(provider: SecretsProviderKind) {
        return Effect.gen(function* () {
            const providers = yield* runtime()
            return yield* providers.test({ params: { provider } })
        })
    }

    status(provider: SecretsProviderKind) {
        return Effect.gen(function* () {
            const providers = yield* runtime()
            return yield* providers.status({ params: { provider } })
        })
    }

    keys(provider: SecretsProviderKind, body: SecretsProviderKeyPreviewBody) {
        return Effect.gen(function* () {
            const providers = yield* runtime()
            return yield* providers.keys({ params: { provider }, body })
        })
    }

    rotate(provider: SecretsProviderKind, body: SecretsProviderRotate) {
        return Effect.gen(function* () {
            const providers = yield* runtime()
            return yield* providers.rotate({ params: { provider }, body })
        })
    }

    listPlatformSecrets(query: PlatformSecretListQuery) {
        return Effect.gen(function* () {
            const secrets = yield* runtimePlatformSecrets()
            return yield* secrets.list({ query })
        })
    }

    createPlatformSecret(input: PlatformSecretCreate) {
        return Effect.gen(function* () {
            const secrets = yield* runtimePlatformSecrets()
            return yield* secrets.create(input)
        })
    }

    getPlatformSecret(secretId: string) {
        return Effect.gen(function* () {
            const secrets = yield* runtimePlatformSecrets()
            return yield* secrets.get({ params: { secretId } })
        })
    }

    updatePlatformSecret(secretId: string, input: PlatformSecretUpdate) {
        return Effect.gen(function* () {
            const secrets = yield* runtimePlatformSecrets()
            return yield* secrets.update({
                params: { secretId },
                body: input,
            })
        })
    }

    rotatePlatformSecret(secretId: string, input: PlatformSecretRotate) {
        return Effect.gen(function* () {
            const secrets = yield* runtimePlatformSecrets()
            return yield* secrets.rotate({
                params: { secretId },
                body: input,
            })
        })
    }

    historyPlatformSecret(secretId: string) {
        return Effect.gen(function* () {
            const secrets = yield* runtimePlatformSecrets()
            return yield* secrets.history({ params: { secretId } })
        })
    }

    removePlatformSecret(secretId: string) {
        return Effect.gen(function* () {
            const secrets = yield* runtimePlatformSecrets()
            return yield* secrets.delete({ params: { secretId } })
        })
    }

    revealPlatformSecret(secretId: string) {
        return Effect.gen(function* () {
            const clients = yield* SecretsProvidersClientsPort
            const stepUp = yield* clients
                .effectFor('identity', stepUpContract)
                .status({})
                .pipe(
                    Effect.catchCause(() =>
                        Effect.fail(new SecretRotationStepUpUnavailable({}))
                    )
                )
            if (!stepUp.critical) {
                return yield* new SecretRotationStepUpRequired({})
            }
            const secrets = yield* runtimePlatformSecrets()
            return yield* secrets.reveal({ params: { secretId } })
        })
    }
}

export type SecretsProvidersServiceShape = SecretsProvidersServiceImpl

export class SecretsProvidersService extends Context.Service<
    SecretsProvidersService,
    SecretsProvidersServiceShape
>()('bff/SecretsProvidersService') {
    static readonly live = SecretsProvidersServiceImpl
}
