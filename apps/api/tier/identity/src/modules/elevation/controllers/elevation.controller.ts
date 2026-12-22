import { Controller } from '@nestjs/common'
import { Implement } from '@orpc/nest'

import {
    elevationActivateContract,
    elevationGetContract,
    elevationListContract,
    elevationRequestContract,
    elevationRevokeContract,
} from '@deployer/identity-contracts/modules/elevation/index'
import { accessSelf, procedure } from '@deployer/nest-effect'
import { requireAuth } from '@deployer/shared/core/modules/auth/orpc/middlewares/middlewares'

import { ElevationService } from '../elevation.service'

const SELF_REQUEST =
    'the elevation is bound to the signed-in requester and the active tenant; the service scopes every read'
const SELF_LIST =
    'the service returns only the caller’s own elevations unless the caller is a tenant approver'
const SELF_READ =
    'the service allows only the requester or an approver to read one elevation'
const SELF_ACTIVATE =
    'only the requester activates their own elevation after step-up and exact approval'
const SELF_REVOKE =
    'the requester or an approver cuts off the elevation; the service enforces which'

/** JIT access elevation / break-glass (`I04` F2). */
@Controller()
export class ElevationController {
    @Implement(elevationRequestContract)
    request() {
        return procedure(elevationRequestContract)
            .use(requireAuth())
            .use(
                accessSelf(SELF_REQUEST, ({ context }) => context.auth.user.id)
            )
            .effect(function* ({ input }) {
                const elevations = yield* ElevationService
                return yield* elevations.request(input)
            })
    }

    @Implement(elevationListContract)
    list() {
        return procedure(elevationListContract)
            .use(requireAuth())
            .use(accessSelf(SELF_LIST, ({ context }) => context.auth.user.id))
            .effect(function* ({ input }) {
                const elevations = yield* ElevationService
                const data = yield* elevations.list(input.query)
                return { data }
            })
    }

    @Implement(elevationGetContract)
    get() {
        return procedure(elevationGetContract)
            .use(requireAuth())
            .use(accessSelf(SELF_READ, ({ context }) => context.auth.user.id))
            .effect(function* ({ input }) {
                const elevations = yield* ElevationService
                return yield* elevations.get(input.params.id)
            })
    }

    @Implement(elevationActivateContract)
    activate() {
        return procedure(elevationActivateContract)
            .use(requireAuth())
            .use(
                accessSelf(SELF_ACTIVATE, ({ context }) => context.auth.user.id)
            )
            .effect(function* ({ input }) {
                const elevations = yield* ElevationService
                return yield* elevations.activate(input.params.id)
            })
    }

    @Implement(elevationRevokeContract)
    revoke() {
        return procedure(elevationRevokeContract)
            .use(requireAuth())
            .use(accessSelf(SELF_REVOKE, ({ context }) => context.auth.user.id))
            .effect(function* ({ input }) {
                const elevations = yield* ElevationService
                return yield* elevations.revoke(input.params.id)
            })
    }
}
