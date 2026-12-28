import { Controller } from '@nestjs/common'
import { Implement } from '@orpc/nest'
import { Effect } from 'effect'

import { accessDelegated, procedure } from '@deployer/nest-effect'
import { databaseBranchContract } from '@deployer/runtime-contracts/modules/database/branching'
import { requireAuth } from '@deployer/shared/core/modules/auth/orpc/middlewares/middlewares'
import { ProjectAccessService } from '@deployer/shared/core/modules/project/services/project-access.service'

import {
    RuntimeForbidden,
    RuntimeInvalid,
} from '../../../../core/runtime.errors'
import { ManagedDatabaseService } from '../../../database/services/managed-database/managed-database.service'
import { DatabaseBranchService } from '../services/database-branch.service'

const READ_ROLES = ['owner', 'maintainer', 'deployer', 'member'] as const
const MANAGE_ROLES = ['owner', 'maintainer'] as const
const PLATFORM_OPERATOR_ROLES = ['superAdmin', 'admin', 'operator'] as const

type AuthContext = {
    readonly auth: {
        readonly user: {
            readonly id: string
            readonly role?: unknown
        } | null
    }
}

function callerId(context: AuthContext): string {
    if (context.auth.user === null) {
        throw new RuntimeForbidden({ reason: 'Authentication required' })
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

const READ_SCOPE_REASON =
    'the database branching service requires project membership before it reports branch rows'

const MANAGE_SCOPE_REASON =
    'the database branching service checks project manage access before it creates, clones or drops a branch'

/**
 * Managed-database branches (B06).
 *
 * The controller proves the caller's project role, exactly as the managed
 * database controller does; the service owns the dump/restore and the honest
 * status model. A branch's connection REF never contains a password, and a
 * failed restore is returned as a `failed` row rather than reported as ready.
 */
@Controller()
export class DatabaseBranchController {
    @Implement(databaseBranchContract.list)
    list() {
        return procedure(databaseBranchContract.list)
            .use(requireAuth())
            .use(accessDelegated(READ_SCOPE_REASON))
            .effect(function* ({ input, context }) {
                const userId = callerId(context)
                const access = yield* ProjectAccessService
                const databases = yield* ManagedDatabaseService
                const query = input.query
                if (query.sourceDatabaseId !== undefined) {
                    const source = yield* databases.findById(
                        query.sourceDatabaseId
                    )
                    if (
                        query.projectId !== undefined &&
                        query.projectId !== source.projectId
                    ) {
                        return yield* Effect.fail(
                            new RuntimeInvalid({
                                reason: 'The source database does not belong to the named project',
                            })
                        )
                    }
                    yield* access.assertProjectAccess(
                        source.projectId,
                        userId,
                        [...READ_ROLES]
                    )
                } else if (query.projectId !== undefined) {
                    yield* access.assertProjectAccess(query.projectId, userId, [
                        ...READ_ROLES,
                    ])
                } else if (!isPlatformOperator(context)) {
                    return yield* Effect.fail(
                        new RuntimeForbidden({
                            reason: 'Name a project or source database, or ask an operator: this list is not tenant-wide',
                        })
                    )
                }
                const branches = yield* DatabaseBranchService
                return yield* branches.list(query)
            })
    }

    @Implement(databaseBranchContract.listForSource)
    listForSource() {
        return procedure(databaseBranchContract.listForSource)
            .use(requireAuth())
            .use(accessDelegated(READ_SCOPE_REASON))
            .effect(function* ({ input, context }) {
                const userId = callerId(context)
                const access = yield* ProjectAccessService
                const databases = yield* ManagedDatabaseService
                const source = yield* databases.findById(input.params.id)
                yield* access.assertProjectAccess(source.projectId, userId, [
                    ...READ_ROLES,
                ])
                const branches = yield* DatabaseBranchService
                return yield* branches.listForSource(
                    input.params.id,
                    input.query
                )
            })
    }

    @Implement(databaseBranchContract.create)
    create() {
        return procedure(databaseBranchContract.create)
            .use(requireAuth())
            .use(accessDelegated(MANAGE_SCOPE_REASON))
            .effect(function* ({ input, context }) {
                const userId = callerId(context)
                const access = yield* ProjectAccessService
                const databases = yield* ManagedDatabaseService
                const source = yield* databases.findById(input.params.id)
                yield* access.assertProjectAccess(source.projectId, userId, [
                    ...MANAGE_ROLES,
                ])
                const branches = yield* DatabaseBranchService
                return yield* branches.create({
                    ...input.body,
                    projectId: source.projectId,
                    sourceDatabaseId: source.id,
                    createdBy: userId,
                })
            })
    }

    @Implement(databaseBranchContract.get)
    get() {
        return procedure(databaseBranchContract.get)
            .use(requireAuth())
            .use(accessDelegated(READ_SCOPE_REASON))
            .effect(function* ({ input, context }) {
                const userId = callerId(context)
                const access = yield* ProjectAccessService
                const branches = yield* DatabaseBranchService
                const branch = yield* branches.findById(input.params.branchId)
                yield* access.assertProjectAccess(branch.projectId, userId, [
                    ...READ_ROLES,
                ])
                return yield* branches.get(input.params.branchId)
            })
    }

    @Implement(databaseBranchContract.delete)
    delete() {
        return procedure(databaseBranchContract.delete)
            .use(requireAuth())
            .use(accessDelegated(MANAGE_SCOPE_REASON))
            .effect(function* ({ input, context }) {
                const userId = callerId(context)
                const access = yield* ProjectAccessService
                const branches = yield* DatabaseBranchService
                const branch = yield* branches.findById(input.params.branchId)
                yield* access.assertProjectAccess(branch.projectId, userId, [
                    ...MANAGE_ROLES,
                ])
                return yield* branches.remove(input.params.branchId)
            })
    }

    @Implement(databaseBranchContract.clone)
    clone() {
        return procedure(databaseBranchContract.clone)
            .use(requireAuth())
            .use(accessDelegated(MANAGE_SCOPE_REASON))
            .effect(function* ({ input, context }) {
                const userId = callerId(context)
                const access = yield* ProjectAccessService
                const branches = yield* DatabaseBranchService
                const branch = yield* branches.findById(input.params.branchId)
                yield* access.assertProjectAccess(branch.projectId, userId, [
                    ...MANAGE_ROLES,
                ])
                return yield* branches.clone(input.params.branchId, {
                    ...input.body,
                    createdBy: userId,
                })
            })
    }

    @Implement(databaseBranchContract.expire)
    expire() {
        return procedure(databaseBranchContract.expire)
            .use(requireAuth())
            .use(accessDelegated(MANAGE_SCOPE_REASON))
            .effect(function* ({ input, context }) {
                const userId = callerId(context)
                const access = yield* ProjectAccessService
                const databases = yield* ManagedDatabaseService
                const source = yield* databases.findById(input.params.id)
                yield* access.assertProjectAccess(source.projectId, userId, [
                    ...MANAGE_ROLES,
                ])
                const branches = yield* DatabaseBranchService
                return yield* branches.expireDue({
                    sourceDatabaseId: source.id,
                    now: new Date(),
                })
            })
    }
}
