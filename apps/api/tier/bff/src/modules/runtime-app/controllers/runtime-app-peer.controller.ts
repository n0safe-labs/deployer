import { Controller } from '@nestjs/common'
import { Implement } from '@orpc/nest'

import { runtimeAppPeerContract } from '@deployer/bff-contracts/modules/runtime-app/peer'
import { accessDelegated, procedure } from '@deployer/nest-effect'
import {
    requireAuth,
    requirePlatformRole,
} from '@deployer/shared/core/modules/auth/orpc/middlewares/middlewares'

import { RuntimeAppPeerService } from '../services/runtime-app-peer.service'

const RUNTIME_APP_PEER_ROLES = ['superAdmin', 'admin'] as const

const DELEGATED =
    'the BFF owns peer grant rows, audience bindings, revocations and the audit actor; the platform role is re-checked here before any read or write, and the tenant comes from the request context'

/** `/runtime-app/peer-grants`: platform-admin peer workload grant config. */
@Controller()
export class RuntimeAppPeerController {
    @Implement(runtimeAppPeerContract.list)
    list() {
        return procedure(runtimeAppPeerContract.list)
            .use(requireAuth())
            .use(requirePlatformRole([...RUNTIME_APP_PEER_ROLES]))
            .use(accessDelegated(DELEGATED))
            .effect(function* ({ input }) {
                const grants = yield* RuntimeAppPeerService
                return yield* grants.list(input.query ?? {})
            })
    }

    @Implement(runtimeAppPeerContract.create)
    create() {
        return procedure(runtimeAppPeerContract.create)
            .use(requireAuth())
            .use(requirePlatformRole([...RUNTIME_APP_PEER_ROLES]))
            .use(accessDelegated(DELEGATED))
            .effect(function* ({ context, input }) {
                const grants = yield* RuntimeAppPeerService
                return yield* grants.create(
                    context.auth.requireAuth().user.id,
                    input
                )
            })
    }

    @Implement(runtimeAppPeerContract.revoke)
    revoke() {
        return procedure(runtimeAppPeerContract.revoke)
            .use(requireAuth())
            .use(requirePlatformRole([...RUNTIME_APP_PEER_ROLES]))
            .use(accessDelegated(DELEGATED))
            .effect(function* ({ context, input }) {
                const grants = yield* RuntimeAppPeerService
                return yield* grants.revoke(
                    context.auth.requireAuth().user.id,
                    input.params.id,
                    input.body
                )
            })
    }

    @Implement(runtimeAppPeerContract.keys.list)
    keysList() {
        return procedure(runtimeAppPeerContract.keys.list)
            .use(requireAuth())
            .use(requirePlatformRole([...RUNTIME_APP_PEER_ROLES]))
            .use(accessDelegated(DELEGATED))
            .effect(function* ({ input }) {
                const grants = yield* RuntimeAppPeerService
                return yield* grants.listKeys(
                    input.params.id,
                    input.query ?? {}
                )
            })
    }

    @Implement(runtimeAppPeerContract.keys.rotate)
    keysRotate() {
        return procedure(runtimeAppPeerContract.keys.rotate)
            .use(requireAuth())
            .use(requirePlatformRole([...RUNTIME_APP_PEER_ROLES]))
            .use(accessDelegated(DELEGATED))
            .effect(function* ({ context, input }) {
                const grants = yield* RuntimeAppPeerService
                return yield* grants.rotateKey(
                    context.auth.requireAuth().user.id,
                    input.params.id,
                    input.body ?? {}
                )
            })
    }

    @Implement(runtimeAppPeerContract.keys.retire)
    keysRetire() {
        return procedure(runtimeAppPeerContract.keys.retire)
            .use(requireAuth())
            .use(requirePlatformRole([...RUNTIME_APP_PEER_ROLES]))
            .use(accessDelegated(DELEGATED))
            .effect(function* ({ context, input }) {
                const grants = yield* RuntimeAppPeerService
                return yield* grants.retireKey(
                    context.auth.requireAuth().user.id,
                    input.params.id,
                    input.params.keyId,
                    input.body ?? {}
                )
            })
    }

    @Implement(runtimeAppPeerContract.keys.revoke)
    keysRevoke() {
        return procedure(runtimeAppPeerContract.keys.revoke)
            .use(requireAuth())
            .use(requirePlatformRole([...RUNTIME_APP_PEER_ROLES]))
            .use(accessDelegated(DELEGATED))
            .effect(function* ({ context, input }) {
                const grants = yield* RuntimeAppPeerService
                return yield* grants.revokeKey(
                    context.auth.requireAuth().user.id,
                    input.params.id,
                    input.params.keyId,
                    input.body ?? {}
                )
            })
    }
}
