import { Controller } from '@nestjs/common'
import { Implement } from '@orpc/nest'

import { connectorsContract } from '@deployer/bff-contracts/modules/connectors/connectors'
import { accessDelegated, procedure } from '@deployer/nest-effect'
import {
    requireAuth,
    requirePlatformRole,
} from '@deployer/shared/core/modules/auth/orpc/middlewares/middlewares'

import { ConnectorsService } from '../services/connectors.service'

/** Reads, connectivity probes and read-only queries: platform operators and admins. */
export const CONNECTOR_READ_ROLES = ['operator', 'admin', 'superAdmin'] as const

/** Connector definitions and sealed credentials: platform admins only. */
export const CONNECTOR_WRITE_ROLES = ['admin', 'superAdmin'] as const

const READ_DELEGATED =
    'database connector reads, connectivity tests and read-only queries are gated to platform operators/admins; the BFF resolves the tenant from the authenticated session, scopes rows to it, and never returns sealed credentials'

const WRITE_DELEGATED =
    'database connector definitions and sealed credentials are managed by platform admins; the BFF resolves the tenant from the authenticated session and never returns the secret'

const contract = connectorsContract

/**
 * External database connectors and the read-only query console (H08 feature 2).
 *
 * Every procedure declares exactly one access middleware (`accessDelegated`):
 * list/get/history/query/test require a platform operator/admin/superAdmin;
 * create/update/delete require admin/superAdmin. Tenant scoping is server-side
 * inside the service (`currentOrganizationId()`), never from a caller field.
 */
@Controller()
export class ConnectorsController {
    @Implement(contract.list)
    list() {
        return procedure(contract.list)
            .use(requireAuth())
            .use(requirePlatformRole([...CONNECTOR_READ_ROLES]))
            .use(accessDelegated(READ_DELEGATED))
            .effect(function* ({ input }) {
                const connectors = yield* ConnectorsService
                return yield* connectors.list(input.query ?? {})
            })
    }

    @Implement(contract.get)
    get() {
        return procedure(contract.get)
            .use(requireAuth())
            .use(requirePlatformRole([...CONNECTOR_READ_ROLES]))
            .use(accessDelegated(READ_DELEGATED))
            .effect(function* ({ input }) {
                const connectors = yield* ConnectorsService
                return yield* connectors.get(input.params.id)
            })
    }

    @Implement(contract.create)
    create() {
        return procedure(contract.create)
            .use(requireAuth())
            .use(requirePlatformRole([...CONNECTOR_WRITE_ROLES]))
            .use(accessDelegated(WRITE_DELEGATED))
            .effect(function* ({ context, input }) {
                const connectors = yield* ConnectorsService
                const { user } = context.auth.requireAuth()
                return yield* connectors.create(user.id, input)
            })
    }

    @Implement(contract.update)
    update() {
        return procedure(contract.update)
            .use(requireAuth())
            .use(requirePlatformRole([...CONNECTOR_WRITE_ROLES]))
            .use(accessDelegated(WRITE_DELEGATED))
            .effect(function* ({ context, input }) {
                const connectors = yield* ConnectorsService
                const { user } = context.auth.requireAuth()
                return yield* connectors.update(
                    user.id,
                    input.params.id,
                    input.body
                )
            })
    }

    @Implement(contract.delete)
    delete() {
        return procedure(contract.delete)
            .use(requireAuth())
            .use(requirePlatformRole([...CONNECTOR_WRITE_ROLES]))
            .use(accessDelegated(WRITE_DELEGATED))
            .effect(function* ({ context, input }) {
                const connectors = yield* ConnectorsService
                const { user } = context.auth.requireAuth()
                return yield* connectors.remove(
                    user.id,
                    input.params.id,
                    input.query ?? {}
                )
            })
    }

    @Implement(contract.test)
    test() {
        return procedure(contract.test)
            .use(requireAuth())
            .use(requirePlatformRole([...CONNECTOR_READ_ROLES]))
            .use(accessDelegated(READ_DELEGATED))
            .effect(function* ({ context, input }) {
                const connectors = yield* ConnectorsService
                const { user } = context.auth.requireAuth()
                return yield* connectors.test(user.id, input.params.id)
            })
    }

    @Implement(contract.query)
    query() {
        return procedure(contract.query)
            .use(requireAuth())
            .use(requirePlatformRole([...CONNECTOR_READ_ROLES]))
            .use(accessDelegated(READ_DELEGATED))
            .effect(function* ({ context, input }) {
                const connectors = yield* ConnectorsService
                const { user } = context.auth.requireAuth()
                return yield* connectors.query(
                    user.id,
                    input.params.id,
                    input.body
                )
            })
    }

    @Implement(contract.history)
    history() {
        return procedure(contract.history)
            .use(requireAuth())
            .use(requirePlatformRole([...CONNECTOR_READ_ROLES]))
            .use(accessDelegated(READ_DELEGATED))
            .effect(function* ({ input }) {
                const connectors = yield* ConnectorsService
                return yield* connectors.history(input.params.id, input.query)
            })
    }
}
