import { Controller } from '@nestjs/common'
import { Implement } from '@orpc/nest'
import { Effect } from 'effect'

import { accessDelegated, procedure } from '@deployer/nest-effect'
import { databaseContract } from '@deployer/runtime-contracts'
import { requireAuth } from '@deployer/shared/core/modules/auth/orpc/middlewares/middlewares'
import { ProjectAccessService } from '@deployer/shared/core/modules/project/services/project-access.service'

import { RuntimeForbidden } from '../../../core/runtime.errors'
import { DatabaseImportService } from '../services/database-import/database-import.service'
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

function assertDatabaseAccess(
    databaseId: string,
    context: AuthContext,
    roles: readonly ('owner' | 'maintainer' | 'deployer' | 'member')[]
) {
    return Effect.gen(function* () {
        const userId = callerId(context)
        const databases = yield* ManagedDatabaseService
        const access = yield* ProjectAccessService
        const database = yield* databases.findById(databaseId)
        yield* access.assertProjectAccess(database.projectId, userId, [
            ...roles,
        ])
    })
}

const IMPORT_SCOPE_REASON =
    'the database import service loads files into a project database only after the caller is proven a project manager'

const READ_SCOPE_REASON =
    'the database import history is read only for a project member'

/**
 * Dump import (FEAT-007, phase 1).
 *
 * The runtime owns the engine rules, the one-shot container, the temp volume
 * cleanup and the safe ledger. This controller proves project access and passes
 * the caller id so the ledger names who asked; it never touches the dump.
 */
@Controller()
export class DatabaseImportController {
    @Implement(databaseContract.importDump)
    importDump() {
        return procedure(databaseContract.importDump)
            .use(requireAuth())
            .use(accessDelegated(IMPORT_SCOPE_REASON))
            .effect(function* ({ input, context }) {
                yield* assertDatabaseAccess(
                    input.params.id,
                    context,
                    MANAGE_ROLES
                )
                const imports = yield* DatabaseImportService
                return yield* imports.importDump({
                    ...input.body,
                    databaseId: input.params.id,
                })
            })
    }

    @Implement(databaseContract.importExecutionList)
    importExecutionList() {
        return procedure(databaseContract.importExecutionList)
            .use(requireAuth())
            .use(accessDelegated(READ_SCOPE_REASON))
            .effect(function* ({ input, context }) {
                yield* assertDatabaseAccess(
                    input.params.id,
                    context,
                    READ_ROLES
                )
                const imports = yield* DatabaseImportService
                return yield* imports.listExecutions({
                    databaseId: input.params.id,
                    limit: input.query.limit,
                })
            })
    }

    /**
     * One ledger row, for a screen that reloaded after accepting a job: the
     * stream follows a running import, this read is the durable answer.
     */
    @Implement(databaseContract.importExecutionGet)
    importExecutionGet() {
        return procedure(databaseContract.importExecutionGet)
            .use(requireAuth())
            .use(accessDelegated(READ_SCOPE_REASON))
            .effect(function* ({ input, context }) {
                yield* assertDatabaseAccess(
                    input.params.id,
                    context,
                    READ_ROLES
                )
                const imports = yield* DatabaseImportService
                return yield* imports.getExecution(
                    input.params.id,
                    input.params.executionId
                )
            })
    }

    /**
     * The accepted job's row as it changes. Authorization is checked when the
     * stream opens, exactly like the history read; the service also verifies
     * the execution belongs to this database.
     */
    @Implement(databaseContract.importExecutionStream)
    importExecutionStream() {
        return procedure(databaseContract.importExecutionStream)
            .use(requireAuth())
            .use(accessDelegated(READ_SCOPE_REASON))
            .effect(function* ({ input, context }) {
                yield* assertDatabaseAccess(
                    input.params.id,
                    context,
                    READ_ROLES
                )
                const imports = yield* DatabaseImportService
                return yield* imports.streamExecution(
                    input.params.id,
                    input.params.executionId
                )
            })
    }
}
