/**
 * PlatformManagedWebController — ORPC ops powering the BEAUTIFUL managed web
 * console inside the web app (the visual Traefik routes `/manage/web-app` to
 * when the web app is enabled).
 *
 * `state` stays public (like the HTML console it parallels): the URL must keep
 * answering logged-out, and the query doubles as the "is the web app down?"
 * fallback status. It carries only the public shape; the reach points live on
 * the admin-only `access` read. Every MUTATION is platform-administrator only — stopping the
 * web app or opening a tunnel is an administrative act, not a diagnostic read.
 * All logic delegates to PlatformManagedWebService through the `.effect()` boundary.
 */

import { Controller } from '@nestjs/common'
import { Implement } from '@orpc/nest'

import { platformContract } from '@deployer/fleet-contracts'
import { accessPublic, accessRequired, procedure } from '@deployer/nest-effect'
import {
    requireAuth,
    requirePlatformRole,
} from '@deployer/shared/core/modules/auth/orpc/middlewares/middlewares'

import { Settings } from '@/core/access/fleet.resources'

import { PlatformManagedWebService } from '../services/platform-managed-web.service'

@Controller()
export class PlatformManagedWebController {
    @Implement(platformContract.getManagedWebState)
    state() {
        return procedure(platformContract.getManagedWebState)
            .use(
                accessPublic(
                    'the managed web URL must answer logged-out and doubles as the "is the web app down?" status; it carries only the public shape (no hostname, origin or tunnel)'
                )
            )
            .effect(function* () {
                const managedWeb = yield* PlatformManagedWebService
                return yield* managedWeb.publicState()
            })
    }

    @Implement(platformContract.getManagedWebAccess)
    access() {
        return procedure(platformContract.getManagedWebAccess)
            .use(requireAuth())
            .use(accessRequired(Settings.can('manage')))
            .use(requirePlatformRole(['superAdmin', 'admin']))
            .effect(function* () {
                const managedWeb = yield* PlatformManagedWebService
                return yield* managedWeb.access()
            })
    }

    @Implement(platformContract.toggleManagedWeb)
    toggle() {
        return procedure(platformContract.toggleManagedWeb)
            .use(requireAuth())
            .use(accessRequired(Settings.can('manage')))
            .use(requirePlatformRole(['superAdmin', 'admin']))
            .effect(function* () {
                const managedWeb = yield* PlatformManagedWebService
                const state = yield* managedWeb.toggle()
                return { status: 201 as const, body: { state } }
            })
    }

    @Implement(platformContract.restartManagedWeb)
    restart() {
        return procedure(platformContract.restartManagedWeb)
            .use(requireAuth())
            .use(accessRequired(Settings.can('manage')))
            .use(requirePlatformRole(['superAdmin', 'admin']))
            .effect(function* () {
                const managedWeb = yield* PlatformManagedWebService
                const state = yield* managedWeb.restart()
                return { status: 201 as const, body: { state } }
            })
    }

    @Implement(platformContract.setManagedWebOrigin)
    setOrigin() {
        return procedure(platformContract.setManagedWebOrigin)
            .use(requireAuth())
            .use(accessRequired(Settings.can('manage')))
            .use(requirePlatformRole(['superAdmin', 'admin']))
            .effect(function* ({ input }) {
                const managedWeb = yield* PlatformManagedWebService
                const state = yield* managedWeb.setOrigin(input.origin)
                return { status: 201 as const, body: { state } }
            })
    }

    @Implement(platformContract.enableManagedWebTunnel)
    enableTunnel() {
        return procedure(platformContract.enableManagedWebTunnel)
            .use(requireAuth())
            .use(accessRequired(Settings.can('manage')))
            .use(requirePlatformRole(['superAdmin', 'admin']))
            .effect(function* ({ input }) {
                const managedWeb = yield* PlatformManagedWebService
                const state = yield* managedWeb.enableTunnel(input.hostname)
                return { status: 201 as const, body: { state } }
            })
    }

    @Implement(platformContract.disableManagedWebTunnel)
    disableTunnel() {
        return procedure(platformContract.disableManagedWebTunnel)
            .use(requireAuth())
            .use(accessRequired(Settings.can('manage')))
            .use(requirePlatformRole(['superAdmin', 'admin']))
            .effect(function* () {
                const managedWeb = yield* PlatformManagedWebService
                const state = yield* managedWeb.disableTunnel()
                return { status: 201 as const, body: { state } }
            })
    }
}
