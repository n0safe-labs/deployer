import { Controller } from '@nestjs/common'
import { Implement } from '@orpc/nest'
import { Effect } from 'effect'

import { accessDeferred, procedure } from '@deployer/nest-effect'
import { databaseContract } from '@deployer/runtime-contracts'
import { requireAuth } from '@deployer/shared/core/modules/auth/orpc/middlewares/middlewares'
import { ProjectAccessService } from '@deployer/shared/core/modules/project/services/project-access.service'

import { RuntimeForbidden } from '../../../core/runtime.errors'
import { HaService } from '../services/ha/ha.service'
import { ManagedDatabaseService } from '../services/managed-database/managed-database.service'

const READ_ROLES = ['owner', 'maintainer', 'deployer', 'member'] as const
const MANAGE_ROLES = ['owner', 'maintainer'] as const

type AuthContext = {
    readonly auth: {
        readonly user: { readonly id: string } | null
    }
}

function callerId(context: AuthContext): string {
    if (context.auth.user === null) {
        throw new RuntimeForbidden({ reason: 'Authentication required' })
    }
    return context.auth.user.id
}

/** Prove manage access on the database's project. */
function assertManageAccess(databaseId: string, context: AuthContext) {
    return Effect.gen(function* () {
        const userId = callerId(context)
        const databases = yield* ManagedDatabaseService
        const access = yield* ProjectAccessService
        const database = yield* databases.findById(databaseId)
        yield* access.assertProjectAccess(database.projectId, userId, [
            ...MANAGE_ROLES,
        ])
    })
}

/** Prove read access on the database's project. */
function assertReadAccess(databaseId: string, context: AuthContext) {
    return Effect.gen(function* () {
        const userId = callerId(context)
        const databases = yield* ManagedDatabaseService
        const access = yield* ProjectAccessService
        const database = yield* databases.findById(databaseId)
        yield* access.assertProjectAccess(database.projectId, userId, [
            ...READ_ROLES,
        ])
    })
}

const READ_SCOPE_REASON =
    'the database service requires project membership before it reports HA state'

const MANAGE_SCOPE_REASON =
    'the database service checks project manage access before it changes the replica set or fails over'

/**
 * Streaming-replication HA (design 44, phase 4).
 *
 * Reads are project-member access; enable/disable are project-manage. A
 * failover is ALSO project-manage and additionally requires `confirm: true` in
 * the body, so a guessed or retried request cannot stop a primary. The service
 * refuses a promotion without the lease or without confirmed fencing.
 */
@Controller()
export class HaController {
    @Implement(databaseContract.haStatus)
    status() {
        return procedure(databaseContract.haStatus)
            .use(requireAuth())
            .use(accessDeferred(READ_SCOPE_REASON))
            .effect(function* ({ input, context }) {
                yield* assertReadAccess(input.params.id, context)
                const ha = yield* HaService
                return yield* ha.status(input.params.id)
            })
    }

    @Implement(databaseContract.haEnable)
    enable() {
        return procedure(databaseContract.haEnable)
            .use(requireAuth())
            .use(accessDeferred(MANAGE_SCOPE_REASON))
            .effect(function* ({ input, context }) {
                yield* assertManageAccess(input.params.id, context)
                const ha = yield* HaService
                return yield* ha.enable(input.params.id, input.body)
            })
    }

    @Implement(databaseContract.haDisable)
    disable() {
        return procedure(databaseContract.haDisable)
            .use(requireAuth())
            .use(accessDeferred(MANAGE_SCOPE_REASON))
            .effect(function* ({ input, context }) {
                yield* assertManageAccess(input.params.id, context)
                const ha = yield* HaService
                return yield* ha.disable(input.params.id)
            })
    }

    @Implement(databaseContract.haFailover)
    failover() {
        return procedure(databaseContract.haFailover)
            .use(requireAuth())
            .use(accessDeferred(MANAGE_SCOPE_REASON))
            .effect(function* ({ input, context }) {
                yield* assertManageAccess(input.params.id, context)
                const ha = yield* HaService
                return yield* ha.failover(
                    input.params.id,
                    input.body,
                    callerId(context)
                )
            })
    }

    @Implement(databaseContract.haUpdate)
    update() {
        return procedure(databaseContract.haUpdate)
            .use(requireAuth())
            .use(accessDeferred(MANAGE_SCOPE_REASON))
            .effect(function* ({ input, context }) {
                yield* assertManageAccess(input.params.id, context)
                const ha = yield* HaService
                return yield* ha.update(
                    input.params.id,
                    input.body ?? {},
                    callerId(context)
                )
            })
    }
}
