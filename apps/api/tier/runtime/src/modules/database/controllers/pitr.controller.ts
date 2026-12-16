import { Controller } from '@nestjs/common'
import { Implement } from '@orpc/nest'
import { Effect } from 'effect'

import { accessDeferred, procedure } from '@deployer/nest-effect'
import { databaseContract } from '@deployer/runtime-contracts'
import { requireAuth } from '@deployer/shared/core/modules/auth/orpc/middlewares/middlewares'
import { ProjectAccessService } from '@deployer/shared/core/modules/project/services/project-access.service'

import { RuntimeForbidden } from '../../../core/runtime.errors'
import { ManagedDatabaseService } from '../services/managed-database/managed-database.service'
import { PitrService } from '../services/pitr/pitr.service'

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
    'the database service requires project membership before it reports PITR state'

const MANAGE_SCOPE_REASON =
    'the database service checks project manage access before it changes PITR state or restores'

/**
 * Point-in-time recovery (design 44, phases 1–2).
 *
 * A read is project-member access; enabling, disabling, taking a base backup
 * and restoring are project-manage operations. A restore ALSO requires
 * `confirm: true` in the body — the service refuses without it — so a retried
 * or guessed request can never overwrite a live database by accident.
 */
@Controller()
export class PitrController {
    @Implement(databaseContract.pitrStatus)
    status() {
        return procedure(databaseContract.pitrStatus)
            .use(requireAuth())
            .use(accessDeferred(READ_SCOPE_REASON))
            .effect(function* ({ input, context }) {
                yield* assertReadAccess(input.params.id, context)
                const pitr = yield* PitrService
                return yield* pitr.status(input.params.id)
            })
    }

    @Implement(databaseContract.pitrEnable)
    enable() {
        return procedure(databaseContract.pitrEnable)
            .use(requireAuth())
            .use(accessDeferred(MANAGE_SCOPE_REASON))
            .effect(function* ({ input, context }) {
                yield* assertManageAccess(input.params.id, context)
                const pitr = yield* PitrService
                return yield* pitr.enable(input.params.id, input.body)
            })
    }

    @Implement(databaseContract.pitrDisable)
    disable() {
        return procedure(databaseContract.pitrDisable)
            .use(requireAuth())
            .use(accessDeferred(MANAGE_SCOPE_REASON))
            .effect(function* ({ input, context }) {
                yield* assertManageAccess(input.params.id, context)
                const pitr = yield* PitrService
                return yield* pitr.disable(input.params.id)
            })
    }

    @Implement(databaseContract.pitrBaseBackup)
    baseBackup() {
        return procedure(databaseContract.pitrBaseBackup)
            .use(requireAuth())
            .use(accessDeferred(MANAGE_SCOPE_REASON))
            .effect(function* ({ input, context }) {
                yield* assertManageAccess(input.params.id, context)
                const pitr = yield* PitrService
                return yield* pitr.startBaseBackup(input.params.id)
            })
    }

    @Implement(databaseContract.pitrRestorePlan)
    restorePlan() {
        return procedure(databaseContract.pitrRestorePlan)
            .use(requireAuth())
            .use(accessDeferred(MANAGE_SCOPE_REASON))
            .effect(function* ({ input, context }) {
                yield* assertManageAccess(input.params.id, context)
                const pitr = yield* PitrService
                return yield* pitr.planRestore(input.params.id, {
                    targetTime: input.body.targetTime,
                })
            })
    }

    @Implement(databaseContract.pitrRestore)
    restore() {
        return procedure(databaseContract.pitrRestore)
            .use(requireAuth())
            .use(accessDeferred(MANAGE_SCOPE_REASON))
            .effect(function* ({ input, context }) {
                yield* assertManageAccess(input.params.id, context)
                const pitr = yield* PitrService
                return yield* pitr.executeRestore(input.params.id, {
                    targetTime: input.body.targetTime,
                    confirm: input.body.confirm,
                })
            })
    }

    @Implement(databaseContract.pitrWal)
    wal() {
        return procedure(databaseContract.pitrWal)
            .use(requireAuth())
            .use(accessDeferred(READ_SCOPE_REASON))
            .effect(function* ({ input, context }) {
                yield* assertReadAccess(input.params.id, context)
                const pitr = yield* PitrService
                return yield* pitr.walStatus(input.params.id)
            })
    }

    @Implement(databaseContract.pitrRestoreHistory)
    restoreHistory() {
        return procedure(databaseContract.pitrRestoreHistory)
            .use(requireAuth())
            .use(accessDeferred(READ_SCOPE_REASON))
            .effect(function* ({ input, context }) {
                yield* assertReadAccess(input.params.id, context)
                const pitr = yield* PitrService
                return yield* pitr.restoreHistory(
                    input.params.id,
                    input.query.limit
                )
            })
    }

    @Implement(databaseContract.pitrRollback)
    rollback() {
        return procedure(databaseContract.pitrRollback)
            .use(requireAuth())
            .use(accessDeferred(MANAGE_SCOPE_REASON))
            .effect(function* ({ input, context }) {
                yield* assertManageAccess(input.params.id, context)
                const pitr = yield* PitrService
                return yield* pitr.rollback(input.params.id, {
                    ...(input.body.restorePointId === undefined
                        ? {}
                        : { restorePointId: input.body.restorePointId }),
                    confirm: input.body.confirm,
                    actor: callerId(context),
                })
            })
    }
}
