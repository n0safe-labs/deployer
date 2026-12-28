import { Context, Effect } from 'effect'

import {
    secretsProviderContract,
    type SecretsProviderKeyPreviewBody,
    type SecretsProviderKind,
    type SecretsProviderRotate,
    type SecretsProviderUpdate,
} from '@deployer/bff-contracts/modules/secrets-providers'

import { SecretsProvidersClientsPort } from '../secrets-providers.clients.port'

function runtime() {
    return Effect.gen(function* () {
        const clients = yield* SecretsProvidersClientsPort
        return clients.bindEffect('runtime', secretsProviderContract)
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
}

export type SecretsProvidersServiceShape = SecretsProvidersServiceImpl

export class SecretsProvidersService extends Context.Service<
    SecretsProvidersService,
    SecretsProvidersServiceShape
>()('bff/SecretsProvidersService') {
    static readonly live = SecretsProvidersServiceImpl
}
