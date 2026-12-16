import { Controller } from '@nestjs/common'
import { Implement } from '@orpc/nest'
import { Effect } from 'effect'

import { accessDelegated, procedure } from '@deployer/nest-effect'
import {
    runtimeDomainAppContract,
    type RuntimeDatabaseBranchCreateInput,
    type RuntimeDatabaseBranchesListQuery,
    type RuntimeDatabaseRotateInput,
    type RuntimeScope,
} from '@deployer/runtime-app-contracts'

import {
    G03_DELEGATED_REASON,
    authorizeG03Request,
    bodyOf,
    paramsOf,
    queryOf,
} from './runtime-app.g03.controller-helpers'
import {
    RuntimeAppG03InvalidArgumentError,
    mapRuntimeAppG03Error,
    type G03ErrorBuilders,
} from './runtime-app.g03.errors'
import { RuntimeAppDatabasesService } from './runtime-app.databases.service'

const DATABASE_READ_SCOPES = [
    'database.read',
] as const satisfies readonly RuntimeScope[]
const DATABASE_WRITE_SCOPES = [
    'database.write',
] as const satisfies readonly RuntimeScope[]

/**
 * Runtime-app managed-database routes (G03): own bindings, connection helper,
 * credential rotation and workload-owned ephemeral branches. No route selects
 * or returns a password or connection URL credential.
 */
@Controller()
export class RuntimeAppDatabasesController {
    @Implement(runtimeDomainAppContract.databases)
    databases() {
        return procedure(runtimeDomainAppContract.databases)
            .use(accessDelegated(G03_DELEGATED_REASON))
            .effect(function* ({ context, errors }) {
                const claims = yield* authorizeG03Request(
                    context,
                    errors,
                    DATABASE_READ_SCOPES
                )
                const service = yield* RuntimeAppDatabasesService
                const builders = errors as unknown as G03ErrorBuilders
                return yield* service
                    .databasesList(claims)
                    .pipe(
                        Effect.mapError((error) =>
                            mapRuntimeAppG03Error(error, claims, builders)
                        )
                    )
            })
    }

    @Implement(runtimeDomainAppContract.databaseConnectionHelper)
    databaseConnectionHelper() {
        return procedure(runtimeDomainAppContract.databaseConnectionHelper)
            .use(accessDelegated(G03_DELEGATED_REASON))
            .effect(function* ({ input, context, errors }) {
                const claims = yield* authorizeG03Request(
                    context,
                    errors,
                    DATABASE_READ_SCOPES
                )
                const service = yield* RuntimeAppDatabasesService
                const builders = errors as unknown as G03ErrorBuilders
                const query = queryOf<{ readonly databaseId?: string }>(
                    input,
                    {}
                )
                return yield* service
                    .connectionHelper(claims, {
                        ...(query.databaseId === undefined
                            ? {}
                            : { databaseId: query.databaseId }),
                    })
                    .pipe(
                        Effect.mapError((error) =>
                            mapRuntimeAppG03Error(error, claims, builders)
                        )
                    )
            })
    }

    @Implement(runtimeDomainAppContract.databaseRotateCredentials)
    databaseRotateCredentials() {
        return procedure(runtimeDomainAppContract.databaseRotateCredentials)
            .use(accessDelegated(G03_DELEGATED_REASON))
            .effect(function* ({ input, context, errors }) {
                const claims = yield* authorizeG03Request(
                    context,
                    errors,
                    DATABASE_WRITE_SCOPES
                )
                const service = yield* RuntimeAppDatabasesService
                const builders = errors as unknown as G03ErrorBuilders
                const body = bodyOf(input) as RuntimeDatabaseRotateInput
                return yield* service
                    .rotateCredentials(claims, {
                        ...(body?.databaseId === undefined
                            ? {}
                            : { databaseId: body.databaseId }),
                    })
                    .pipe(
                        Effect.mapError((error) =>
                            mapRuntimeAppG03Error(error, claims, builders)
                        )
                    )
            })
    }

    @Implement(runtimeDomainAppContract.databaseBranchesList)
    databaseBranchesList() {
        return procedure(runtimeDomainAppContract.databaseBranchesList)
            .use(accessDelegated(G03_DELEGATED_REASON))
            .effect(function* ({ input, context, errors }) {
                const claims = yield* authorizeG03Request(
                    context,
                    errors,
                    DATABASE_READ_SCOPES
                )
                const service = yield* RuntimeAppDatabasesService
                const builders = errors as unknown as G03ErrorBuilders
                const query = queryOf<
                    Partial<RuntimeDatabaseBranchesListQuery>
                >(input, {})
                return yield* service
                    .branchesList(claims, {
                        ...(query.sourceDatabaseId === undefined
                            ? {}
                            : { sourceDatabaseId: query.sourceDatabaseId }),
                        ...(query.status === undefined
                            ? {}
                            : { status: query.status }),
                        ...(query.limit === undefined
                            ? {}
                            : { limit: query.limit }),
                    })
                    .pipe(
                        Effect.mapError((error) =>
                            mapRuntimeAppG03Error(error, claims, builders)
                        )
                    )
            })
    }

    @Implement(runtimeDomainAppContract.databaseBranchCreate)
    databaseBranchCreate() {
        return procedure(runtimeDomainAppContract.databaseBranchCreate)
            .use(accessDelegated(G03_DELEGATED_REASON))
            .effect(function* ({ input, context, errors }) {
                const claims = yield* authorizeG03Request(
                    context,
                    errors,
                    DATABASE_WRITE_SCOPES
                )
                const service = yield* RuntimeAppDatabasesService
                const builders = errors as unknown as G03ErrorBuilders
                const body = bodyOf(input) as RuntimeDatabaseBranchCreateInput
                return yield* service
                    .branchCreate(claims, body)
                    .pipe(
                        Effect.mapError((error) =>
                            mapRuntimeAppG03Error(error, claims, builders)
                        )
                    )
            })
    }

    @Implement(runtimeDomainAppContract.databaseBranchDelete)
    databaseBranchDelete() {
        return procedure(runtimeDomainAppContract.databaseBranchDelete)
            .use(accessDelegated(G03_DELEGATED_REASON))
            .effect(function* ({ input, context, errors }) {
                const claims = yield* authorizeG03Request(
                    context,
                    errors,
                    DATABASE_WRITE_SCOPES
                )
                const service = yield* RuntimeAppDatabasesService
                const builders = errors as unknown as G03ErrorBuilders
                const params = paramsOf<{ readonly branchId?: string }>(
                    input,
                    {}
                )
                if (
                    typeof params.branchId !== 'string' ||
                    params.branchId.trim() === ''
                ) {
                    return yield* Effect.fail(
                        mapRuntimeAppG03Error(
                            new RuntimeAppG03InvalidArgumentError(
                                'invalid_branch_id',
                                'Branch id is required'
                            ),
                            claims,
                            builders
                        )
                    )
                }
                return yield* service
                    .branchDelete(claims, params.branchId)
                    .pipe(
                        Effect.mapError((error) =>
                            mapRuntimeAppG03Error(error, claims, builders)
                        )
                    )
            })
    }
}
