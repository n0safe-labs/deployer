import { Controller } from '@nestjs/common'
import { Implement } from '@orpc/nest'
import { Effect } from 'effect'

import { accessDeferred, procedure } from '@deployer/nest-effect'
import { databaseContract } from '@deployer/runtime-contracts'
import { requireAuth } from '@deployer/shared/core/modules/auth/orpc/middlewares'
import { ProjectAccessService } from '@deployer/shared/core/modules/project/services/project-access.service'

import { RuntimeForbidden, RuntimeNotFound } from '../../../core/runtime.errors'
import { ManagedDatabaseStore } from '../repositories/managed-database.repository'
import { DatabaseBackupDrillService } from '../services/database-backup-drill.service'
import { DatabaseBackupService } from '../services/database-backup.service'
import { ManagedDatabaseService } from '../services/managed-database.service'

const READ_ROLES = ['owner', 'maintainer', 'deployer', 'member'] as const
const MANAGE_ROLES = ['owner', 'maintainer'] as const
const PLATFORM_OPERATOR_ROLES = ['superAdmin', 'admin', 'operator'] as const

type AuthContext = {
    readonly auth: {
        readonly user: { readonly id: string; readonly role?: unknown } | null
    }
}

function callerId(context: AuthContext): string {
    if (context.auth.user === null) {
        throw new RuntimeForbidden({
            reason: 'Authentication required',
        })
    }
    return context.auth.user.id
}

function isPlatformOperator(context: AuthContext): boolean {
    const role = context.auth.user?.role
    return (
        typeof role === 'string' &&
        (PLATFORM_OPERATOR_ROLES as readonly string[]).includes(role)
    )
}

/** The `eq` value of a list-filter entry, or undefined when the filter is absent/another operator. */
function eqValue<T>(entry: unknown): T | undefined {
    if (
        typeof entry === 'object' &&
        entry !== null &&
        'operator' in entry &&
        entry.operator === 'eq'
    ) {
        return (entry as { value?: T }).value
    }
    return undefined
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

function assertDatabaseListAccess(
    databaseId: string | undefined,
    context: AuthContext,
    roles: readonly ('owner' | 'maintainer' | 'deployer' | 'member')[]
) {
    return Effect.gen(function* () {
        if (databaseId === undefined) {
            if (!isPlatformOperator(context)) {
                return yield* Effect.fail(
                    new RuntimeForbidden({
                        reason: 'Name a database, or ask an operator: this list is not tenant-wide',
                    })
                )
            }
            return
        }
        const userId = callerId(context)
        const databases = yield* ManagedDatabaseService
        const access = yield* ProjectAccessService
        const database = yield* databases.findById(databaseId)
        yield* access.assertProjectAccess(database.projectId, userId, [
            ...roles,
        ])
    })
}

/**
 * Project membership lives in the project tier's collaborator rows, which this process cannot see: the handler resolves
 * it through `ProjectAccessService` beside the data, exactly as the deployment controller does (`SEC-010`, `AUTHZ-012`).
 */
const READ_SCOPE_REASON =
    'the database service requires project membership on the database or project it returns'

const MANAGE_SCOPE_REASON =
    'the database service checks project manage access before it starts, stops or removes anything'

/**
 * The database surface (FEAT-006) and its backups (FEAT-012).
 *
 * Every procedure needs a session and a project role: the runtime is the
 * executor, not the authorization authority, so it re-checks access with the
 * shared access service. A list without a project filter is operator-only —
 * returning every tenant's databases would be a data leak, not a convenience.
 */
@Controller()
export class DatabaseController {
    @Implement(databaseContract.list)
    list() {
        return procedure(databaseContract.list)
            .use(requireAuth())
            .use(accessDeferred(READ_SCOPE_REASON))
            .effect(function* ({ input, context }) {
                const filter = input.query.filter
                const projectId = eqValue<string>(filter?.projectId)
                yield* assertDatabaseListAccess(projectId, context, READ_ROLES)
                const databases = yield* ManagedDatabaseService
                return yield* databases.list(input.query)
            })
    }

    @Implement(databaseContract.create)
    create() {
        return procedure(databaseContract.create)
            .use(requireAuth())
            .use(accessDeferred(MANAGE_SCOPE_REASON))
            .effect(function* ({ input, context }) {
                const userId = callerId(context)
                const access = yield* ProjectAccessService
                yield* access.assertProjectAccess(input.projectId, userId, [
                    ...MANAGE_ROLES,
                ])
                const databases = yield* ManagedDatabaseService
                return yield* databases.create(input)
            })
    }

    @Implement(databaseContract.findById)
    findById() {
        return procedure(databaseContract.findById)
            .use(requireAuth())
            .use(accessDeferred(READ_SCOPE_REASON))
            .effect(function* ({ input, context }) {
                const userId = callerId(context)
                const databases = yield* ManagedDatabaseService
                const access = yield* ProjectAccessService
                const database = yield* databases.findById(input.params.id)
                yield* access.assertProjectAccess(database.projectId, userId, [
                    ...READ_ROLES,
                ])
                return database
            })
    }

    @Implement(databaseContract.delete)
    delete() {
        return procedure(databaseContract.delete)
            .use(requireAuth())
            .use(accessDeferred(MANAGE_SCOPE_REASON))
            .effect(function* ({ input, context }) {
                yield* assertManageAccess(input.params.id, context)
                const databases = yield* ManagedDatabaseService
                const removed = yield* databases.remove(input.params.id)
                return {
                    success: true,
                    message: `Database removed; volume ${removed.volumeName} was kept`,
                }
            })
    }

    @Implement(databaseContract.start)
    start() {
        return procedure(databaseContract.start)
            .use(requireAuth())
            .use(accessDeferred(MANAGE_SCOPE_REASON))
            .effect(function* ({ input, context }) {
                yield* assertManageAccess(input.params.id, context)
                const databases = yield* ManagedDatabaseService
                return yield* databases.start(input.params.id)
            })
    }

    @Implement(databaseContract.stop)
    stop() {
        return procedure(databaseContract.stop)
            .use(requireAuth())
            .use(accessDeferred(MANAGE_SCOPE_REASON))
            .effect(function* ({ input, context }) {
                yield* assertManageAccess(input.params.id, context)
                const databases = yield* ManagedDatabaseService
                return yield* databases.stop(input.params.id)
            })
    }

    @Implement(databaseContract.restart)
    restart() {
        return procedure(databaseContract.restart)
            .use(requireAuth())
            .use(accessDeferred(MANAGE_SCOPE_REASON))
            .effect(function* ({ input, context }) {
                yield* assertManageAccess(input.params.id, context)
                const databases = yield* ManagedDatabaseService
                return yield* databases.restart(input.params.id)
            })
    }

    @Implement(databaseContract.connectionString)
    connectionString() {
        return procedure(databaseContract.connectionString)
            .use(requireAuth())
            .use(accessDeferred(MANAGE_SCOPE_REASON))
            .effect(function* ({ input, context }) {
                yield* assertManageAccess(input.params.id, context)
                const databases = yield* ManagedDatabaseService
                return yield* databases.connectionString(input.params.id)
            })
    }

    @Implement(databaseContract.connectionHelper)
    connectionHelper() {
        return procedure(databaseContract.connectionHelper)
            .use(requireAuth())
            .use(accessDeferred(READ_SCOPE_REASON))
            .effect(function* ({ input, context }) {
                yield* assertDatabaseListAccess(
                    input.params.id,
                    context,
                    READ_ROLES
                )
                const databases = yield* ManagedDatabaseService
                return yield* databases.connectionHelper(input.params.id)
            })
    }

    // ── Backups ─────────────────────────────────────────────────────────────

    @Implement(databaseContract.backupScheduleList)
    backupScheduleList() {
        return procedure(databaseContract.backupScheduleList)
            .use(requireAuth())
            .use(accessDeferred(READ_SCOPE_REASON))
            .effect(function* ({ input, context }) {
                yield* assertDatabaseListAccess(
                    input.query.databaseId,
                    context,
                    READ_ROLES
                )
                const backups = yield* DatabaseBackupService
                return yield* backups.listSchedules(input.query.databaseId)
            })
    }

    @Implement(databaseContract.backupScheduleCreate)
    backupScheduleCreate() {
        return procedure(databaseContract.backupScheduleCreate)
            .use(requireAuth())
            .use(accessDeferred(MANAGE_SCOPE_REASON))
            .effect(function* ({ input, context }) {
                yield* assertManageAccess(input.databaseId, context)
                const backups = yield* DatabaseBackupService
                return yield* backups.createSchedule({
                    ...input,
                    createdBy: callerId(context),
                })
            })
    }

    @Implement(databaseContract.backupScheduleDelete)
    backupScheduleDelete() {
        return procedure(databaseContract.backupScheduleDelete)
            .use(requireAuth())
            .use(accessDeferred(MANAGE_SCOPE_REASON))
            .effect(function* ({ input, context }) {
                const store = yield* ManagedDatabaseStore
                const schedule = yield* store.findScheduleById(input.params.id)
                if (schedule === null)
                    return yield* Effect.fail(
                        new RuntimeNotFound({
                            reason: `Backup schedule "${input.params.id}" was not found`,
                        })
                    )
                yield* assertManageAccess(schedule.databaseId, context)
                const backups = yield* DatabaseBackupService
                yield* backups.deleteSchedule(schedule.id)
                return {
                    success: true,
                    message: 'Backup schedule deleted',
                }
            })
    }

    @Implement(databaseContract.backupExecutionList)
    backupExecutionList() {
        return procedure(databaseContract.backupExecutionList)
            .use(requireAuth())
            .use(accessDeferred(READ_SCOPE_REASON))
            .effect(function* ({ input, context }) {
                yield* assertDatabaseListAccess(
                    input.query.databaseId,
                    context,
                    READ_ROLES
                )
                const backups = yield* DatabaseBackupService
                return yield* backups.listExecutions(input.query)
            })
    }

    /**
     * A restore drill: checksum, decrypt, restore into a generated scratch
     * database, probe tables and rows, drop the scratch database. The result is
     * recorded on the execution row even when the drill fails, so the backups
     * history is the place the failure is read.
     */
    @Implement(databaseContract.backupDrill)
    backupDrill() {
        return procedure(databaseContract.backupDrill)
            .use(requireAuth())
            .use(accessDeferred(MANAGE_SCOPE_REASON))
            .effect(function* ({ input, context }) {
                yield* assertManageAccess(input.params.id, context)
                const drills = yield* DatabaseBackupDrillService
                return yield* drills.drillBackup({
                    databaseId: input.params.id,
                    executionId: input.body.executionId,
                })
            })
    }

    @Implement(databaseContract.backupRun)
    backupRun() {
        return procedure(databaseContract.backupRun)
            .use(requireAuth())
            .use(accessDeferred(MANAGE_SCOPE_REASON))
            .effect(function* ({ input, context }) {
                yield* assertManageAccess(input.params.id, context)
                const backups = yield* DatabaseBackupService
                return yield* backups.runBackup({
                    databaseId: input.params.id,
                    scheduleId: input.body.scheduleId,
                })
            })
    }
}
