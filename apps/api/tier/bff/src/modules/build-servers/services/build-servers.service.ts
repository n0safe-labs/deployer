import { Context, Effect } from 'effect'

import {
    buildServerContract,
    type BuildServerUpdate,
} from '@deployer/runtime-contracts'

import { BuildServersClientsPort } from '../build-servers.clients.port'

function runtime() {
    return Effect.gen(function* () {
        const clients = yield* BuildServersClientsPort
        return clients.bindEffect('runtime', buildServerContract)
    })
}

/**
 * The runtime's remote build-server configuration, status and live test.
 *
 * The runtime owns the `app_config` document, the sealed TLS material, the
 * dockerode client and the probe. This service forwards the caller's
 * credentials and the exact input; it never sees a decrypted secret and never
 * re-shapes a result.
 */
class BuildServersServiceImpl {
    get() {
        return Effect.gen(function* () {
            const buildServers = yield* runtime()
            return yield* buildServers.get({})
        })
    }

    update(input: BuildServerUpdate) {
        return Effect.gen(function* () {
            const buildServers = yield* runtime()
            return yield* buildServers.update(input)
        })
    }

    test() {
        return Effect.gen(function* () {
            const buildServers = yield* runtime()
            return yield* buildServers.test({})
        })
    }

    status() {
        return Effect.gen(function* () {
            const buildServers = yield* runtime()
            return yield* buildServers.status({})
        })
    }
}

export type BuildServersServiceShape = BuildServersServiceImpl

export class BuildServersService extends Context.Service<
    BuildServersService,
    BuildServersServiceShape
>()('bff/BuildServersService') {
    static readonly live = BuildServersServiceImpl
}
