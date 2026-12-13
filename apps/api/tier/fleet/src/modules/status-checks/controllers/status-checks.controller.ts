import { Controller } from '@nestjs/common'
import { Implement } from '@orpc/nest'

import { statusChecksContract } from '@deployer/fleet-contracts/modules/status-checks/contracts'
import { accessPublic, accessRequired, procedure } from '@deployer/nest-effect'
import {
    publicAccess,
    requireAuth,
    requirePlatformRole,
} from '@deployer/shared/core/modules/auth/orpc/middlewares/middlewares'

import { Edge } from '@/core/access/fleet.resources'

import { StatusChecksService } from '../services/status-checks/status-checks.service'

/** Probing published routes is an operational act; enabling the probe is an edge change. */
const PROBE_OPERATOR_ROLES = ['superAdmin', 'admin', 'operator']

/**
 * Synthetic status checks.
 *
 * Reads show the switch, the newest sample, three uptime windows and the certificate;
 * they never take a URL. A manual refresh probes the enabled services now (the scheduler
 * is the normal cadence); update flips one service's switch after resolving a published
 * target, so an enabled check cannot be a silent no-op.
 */
@Controller()
export class StatusChecksController {
    @Implement(statusChecksContract.list)
    list() {
        return procedure(statusChecksContract.list)
            .use(requireAuth())
            .use(accessRequired(Edge.can('read')))
            .effect(function* ({ input }) {
                const checks = yield* StatusChecksService
                return yield* checks.list(
                    input.serviceIds === undefined ||
                        input.serviceIds.length === 0
                        ? undefined
                        : input.serviceIds
                )
            })
    }

    @Implement(statusChecksContract.public)
    publicView() {
        return procedure(statusChecksContract.public)
            .use(publicAccess())
            .use(
                accessPublic(
                    'the BFF status page answers visitors with no session; this procedure is its redacted read of published check facts'
                )
            )
            .effect(function* ({ input }) {
                const checks = yield* StatusChecksService
                return yield* checks.publicView(
                    input.serviceIds === undefined ||
                        input.serviceIds.length === 0
                        ? undefined
                        : input.serviceIds
                )
            })
    }

    @Implement(statusChecksContract.refresh)
    refresh() {
        return procedure(statusChecksContract.refresh)
            .use(requireAuth())
            .use(accessRequired(Edge.can('read')))
            .use(requirePlatformRole(PROBE_OPERATOR_ROLES))
            .effect(function* ({ input }) {
                const checks = yield* StatusChecksService
                return yield* checks.refresh(
                    input.serviceIds === undefined ||
                        input.serviceIds.length === 0
                        ? undefined
                        : input.serviceIds
                )
            })
    }

    @Implement(statusChecksContract.update)
    update() {
        return procedure(statusChecksContract.update)
            .use(requireAuth())
            .use(accessRequired(Edge.can('manage')))
            .use(requirePlatformRole(PROBE_OPERATOR_ROLES))
            .effect(function* ({ input }) {
                const checks = yield* StatusChecksService
                return yield* checks.setEnabled(
                    input.params.serviceId,
                    input.body.enabled
                )
            })
    }
}
