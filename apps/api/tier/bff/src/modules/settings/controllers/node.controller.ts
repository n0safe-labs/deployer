import { Controller } from '@nestjs/common'
import { Implement } from '@orpc/nest'

import { bffContract } from '@deployer/bff-contracts'
import { accessDelegated, procedure } from '@deployer/nest-effect'
import { requireAuth } from '@deployer/shared/core/modules/auth/orpc/middlewares/middlewares'

import { NodeService } from '../services/node.service'

const DELEGATED =
    'fleet decides what this caller may read or change on the node; the BFF forwards the credentials'

/**
 * This node: the managed web app, the mesh agent, the app instances and the configuration file.
 *
 * Access is delegated: fleet enforces its own capabilities on each leg and refuses what the
 * caller may not do. The read names a refused leg `denied` instead of failing the screen.
 */
@Controller()
export class SettingsNodeController {
    @Implement(bffContract.settings.nodeGet)
    nodeGet() {
        return procedure(bffContract.settings.nodeGet)
            .use(requireAuth())
            .use(accessDelegated(DELEGATED))
            .effect(function* () {
                const node = yield* NodeService
                return yield* node.overview()
            })
    }

    @Implement(bffContract.settings.nodeConfigUpdate)
    nodeConfigUpdate() {
        return procedure(bffContract.settings.nodeConfigUpdate)
            .use(requireAuth())
            .use(accessDelegated(DELEGATED))
            .effect(function* ({ input }) {
                const node = yield* NodeService
                return yield* node.updateConfig(input.nodeId, input)
            })
    }

    @Implement(bffContract.settings.databaseTest)
    databaseTest() {
        return procedure(bffContract.settings.databaseTest)
            .use(requireAuth())
            .use(accessDelegated(DELEGATED))
            .effect(function* ({ input }) {
                const node = yield* NodeService
                return yield* node.testDatabase(input.nodeId, input.databaseUrl)
            })
    }

    @Implement(bffContract.settings.managedWebToggle)
    managedWebToggle() {
        return procedure(bffContract.settings.managedWebToggle)
            .use(requireAuth())
            .use(accessDelegated(DELEGATED))
            .effect(function* () {
                const node = yield* NodeService
                return yield* node.toggleManagedWeb()
            })
    }

    @Implement(bffContract.settings.managedWebRestart)
    managedWebRestart() {
        return procedure(bffContract.settings.managedWebRestart)
            .use(requireAuth())
            .use(accessDelegated(DELEGATED))
            .effect(function* () {
                const node = yield* NodeService
                return yield* node.restartManagedWeb()
            })
    }

    @Implement(bffContract.settings.managedWebOrigin)
    managedWebOrigin() {
        return procedure(bffContract.settings.managedWebOrigin)
            .use(requireAuth())
            .use(accessDelegated(DELEGATED))
            .effect(function* ({ input }) {
                const node = yield* NodeService
                return yield* node.setManagedWebOrigin(input.origin)
            })
    }

    @Implement(bffContract.settings.managedWebTunnelEnable)
    managedWebTunnelEnable() {
        return procedure(bffContract.settings.managedWebTunnelEnable)
            .use(requireAuth())
            .use(accessDelegated(DELEGATED))
            .effect(function* ({ input }) {
                const node = yield* NodeService
                return yield* node.enableManagedWebTunnel(input.hostname)
            })
    }

    @Implement(bffContract.settings.managedWebTunnelDisable)
    managedWebTunnelDisable() {
        return procedure(bffContract.settings.managedWebTunnelDisable)
            .use(requireAuth())
            .use(accessDelegated(DELEGATED))
            .effect(function* () {
                const node = yield* NodeService
                return yield* node.disableManagedWebTunnel()
            })
    }

    @Implement(bffContract.settings.appInstanceRevoke)
    appInstanceRevoke() {
        return procedure(bffContract.settings.appInstanceRevoke)
            .use(requireAuth())
            .use(accessDelegated(DELEGATED))
            .effect(function* ({ input }) {
                const node = yield* NodeService
                return yield* node.revokeAppInstance(input.instanceId)
            })
    }

    @Implement(bffContract.settings.appInstanceRotate)
    appInstanceRotate() {
        return procedure(bffContract.settings.appInstanceRotate)
            .use(requireAuth())
            .use(accessDelegated(DELEGATED))
            .effect(function* ({ input }) {
                const node = yield* NodeService
                return yield* node.rotateAppInstance(input.instanceId)
            })
    }
}
