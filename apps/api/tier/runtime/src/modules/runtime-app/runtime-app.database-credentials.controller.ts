import { Controller } from '@nestjs/common'
import { Implement } from '@orpc/nest'
import { Effect } from 'effect'

import { accessDelegated, procedure } from '@deployer/nest-effect'
import {
    domainAppDatabaseConnectionDeliveryContract,
    domainAppDatabaseCredentialLeaseContract,
    domainAppDatabaseCredentialRedeemContract,
    domainAppDatabaseCredentialRevokeContract,
    domainAppDatabasesCredentialsListContract,
    runtimeDatabaseConnectionDeliveryQuerySchema,
    runtimeDatabaseCredentialLeaseInputSchema,
    runtimeDatabaseCredentialRedeemInputSchema,
    runtimeDatabaseCredentialRevokeInputSchema,
    runtimeDatabaseCredentialsListQuerySchema,
    type RuntimeDatabaseCredentialLeaseInput,
    type RuntimeDatabaseCredentialRedeemInput,
    type RuntimeDatabaseCredentialRevokeInput,
    type RuntimeDatabaseCredentialsListQuery,
    type RuntimeScope,
} from '@deployer/runtime-app-contracts'

import {
    G03_DELEGATED_REASON,
    authorizeG03Request,
    bodyOf,
    queryOf,
} from './runtime-app.g03.controller-helpers'
import {
    RuntimeAppG03InvalidArgumentError,
    mapRuntimeAppG03Error,
    type G03ErrorBuilders,
} from './runtime-app.g03.errors'
import {
    RuntimeAppDatabaseCredentialsService,
    normalizeDatabaseCredentialLeaseIdempotencyKey,
} from './runtime-app.database-credentials.service'

const DATABASE_READ_SCOPES = [
    'database.read',
] as const satisfies readonly RuntimeScope[]
const DATABASE_WRITE_SCOPES = [
    'database.write',
] as const satisfies readonly RuntimeScope[]

function headerOf(context: unknown, name: string): string | null {
    if (context === null || typeof context !== 'object') return null
    const request: unknown = Reflect.get(context, 'request')
    if (request === null || typeof request !== 'object') return null
    const headers: unknown = Reflect.get(request, 'headers')
    if (headers === null || headers === undefined) return null
    if (typeof (headers as { get?: unknown }).get === 'function') {
        const value = (headers as { get(name: string): string | null }).get(
            name
        )
        return typeof value === 'string' && value.length > 0 ? value : null
    }
    if (typeof headers !== 'object') return null
    const record = headers as Record<string, unknown>
    let value: unknown = record[name]
    if (value === undefined) value = record[name.toLowerCase()]
    if (value === undefined) {
        const matchingKey = Object.keys(record).find(
            (key) => key.toLowerCase() === name.toLowerCase()
        )
        if (matchingKey !== undefined) value = record[matchingKey]
    }
    if (Array.isArray(value)) value = value[0]
    return typeof value === 'string' && value.length > 0 ? value : null
}

/**
 * Runtime-app database credential lease routes (H03): lease, one-shot redeem,
 * revoke, list and password-free connection-delivery plan. Secrets are returned
 * only by redeem; audit and lease rows never carry plaintext or URLs.
 */
@Controller()
export class RuntimeAppDatabaseCredentialsController {
    @Implement(domainAppDatabasesCredentialsListContract)
    credentialsList() {
        return procedure(domainAppDatabasesCredentialsListContract)
            .use(accessDelegated(G03_DELEGATED_REASON))
            .effect(function* ({ input, context, errors }) {
                const claims = yield* authorizeG03Request(
                    context,
                    errors,
                    DATABASE_READ_SCOPES
                )
                const service = yield* RuntimeAppDatabaseCredentialsService
                const builders = errors as unknown as G03ErrorBuilders
                const raw = queryOf<Record<string, unknown>>(input, {})
                const parsed =
                    runtimeDatabaseCredentialsListQuerySchema.safeParse(raw)
                if (!parsed.success) {
                    return yield* Effect.fail(
                        mapRuntimeAppG03Error(
                            new RuntimeAppG03InvalidArgumentError(
                                'invalid_query',
                                'Database credential lease list query is invalid'
                            ),
                            claims,
                            builders
                        )
                    )
                }
                return yield* service
                    .list(
                        claims,
                        parsed.data as RuntimeDatabaseCredentialsListQuery
                    )
                    .pipe(
                        Effect.mapError((error) =>
                            mapRuntimeAppG03Error(error, claims, builders)
                        )
                    )
            })
    }

    @Implement(domainAppDatabaseCredentialLeaseContract)
    credentialLease() {
        return procedure(domainAppDatabaseCredentialLeaseContract)
            .use(accessDelegated(G03_DELEGATED_REASON))
            .effect(function* ({ input, context, errors }) {
                const claims = yield* authorizeG03Request(
                    context,
                    errors,
                    DATABASE_WRITE_SCOPES
                )
                const service = yield* RuntimeAppDatabaseCredentialsService
                const builders = errors as unknown as G03ErrorBuilders
                const keyResult =
                    normalizeDatabaseCredentialLeaseIdempotencyKey(
                        headerOf(context, 'idempotency-key')
                    )
                if (!keyResult.ok) {
                    return yield* Effect.fail(
                        mapRuntimeAppG03Error(
                            new RuntimeAppG03InvalidArgumentError(
                                keyResult.reason,
                                keyResult.message
                            ),
                            claims,
                            builders
                        )
                    )
                }
                const parsed =
                    runtimeDatabaseCredentialLeaseInputSchema.safeParse(
                        bodyOf(input) ?? {}
                    )
                if (!parsed.success) {
                    return yield* Effect.fail(
                        mapRuntimeAppG03Error(
                            new RuntimeAppG03InvalidArgumentError(
                                'invalid_lease_input',
                                'Database credential lease request is invalid'
                            ),
                            claims,
                            builders
                        )
                    )
                }
                return yield* service
                    .lease(
                        claims,
                        parsed.data as RuntimeDatabaseCredentialLeaseInput,
                        { idempotencyKey: keyResult.value }
                    )
                    .pipe(
                        Effect.mapError((error) =>
                            mapRuntimeAppG03Error(error, claims, builders)
                        )
                    )
            })
    }

    @Implement(domainAppDatabaseCredentialRedeemContract)
    credentialRedeem() {
        return procedure(domainAppDatabaseCredentialRedeemContract)
            .use(accessDelegated(G03_DELEGATED_REASON))
            .effect(function* ({ input, context, errors }) {
                const claims = yield* authorizeG03Request(
                    context,
                    errors,
                    DATABASE_READ_SCOPES
                )
                const service = yield* RuntimeAppDatabaseCredentialsService
                const builders = errors as unknown as G03ErrorBuilders
                const parsed =
                    runtimeDatabaseCredentialRedeemInputSchema.safeParse(
                        bodyOf(input) ?? {}
                    )
                if (!parsed.success) {
                    return yield* Effect.fail(
                        mapRuntimeAppG03Error(
                            new RuntimeAppG03InvalidArgumentError(
                                'invalid_redeem_input',
                                'Database credential redeem request is invalid'
                            ),
                            claims,
                            builders
                        )
                    )
                }
                return yield* service
                    .redeem(
                        claims,
                        parsed.data as RuntimeDatabaseCredentialRedeemInput
                    )
                    .pipe(
                        Effect.mapError((error) =>
                            mapRuntimeAppG03Error(error, claims, builders)
                        )
                    )
            })
    }

    @Implement(domainAppDatabaseCredentialRevokeContract)
    credentialRevoke() {
        return procedure(domainAppDatabaseCredentialRevokeContract)
            .use(accessDelegated(G03_DELEGATED_REASON))
            .effect(function* ({ input, context, errors }) {
                const claims = yield* authorizeG03Request(
                    context,
                    errors,
                    DATABASE_WRITE_SCOPES
                )
                const service = yield* RuntimeAppDatabaseCredentialsService
                const builders = errors as unknown as G03ErrorBuilders
                const parsed =
                    runtimeDatabaseCredentialRevokeInputSchema.safeParse(
                        bodyOf(input) ?? {}
                    )
                if (!parsed.success) {
                    return yield* Effect.fail(
                        mapRuntimeAppG03Error(
                            new RuntimeAppG03InvalidArgumentError(
                                'invalid_revoke_input',
                                'Database credential revoke request is invalid'
                            ),
                            claims,
                            builders
                        )
                    )
                }
                return yield* service
                    .revoke(
                        claims,
                        parsed.data as RuntimeDatabaseCredentialRevokeInput
                    )
                    .pipe(
                        Effect.mapError((error) =>
                            mapRuntimeAppG03Error(error, claims, builders)
                        )
                    )
            })
    }

    @Implement(domainAppDatabaseConnectionDeliveryContract)
    connectionDelivery() {
        return procedure(domainAppDatabaseConnectionDeliveryContract)
            .use(accessDelegated(G03_DELEGATED_REASON))
            .effect(function* ({ input, context, errors }) {
                const claims = yield* authorizeG03Request(
                    context,
                    errors,
                    DATABASE_READ_SCOPES
                )
                const service = yield* RuntimeAppDatabaseCredentialsService
                const builders = errors as unknown as G03ErrorBuilders
                const raw = queryOf<Record<string, unknown>>(input, {})
                const parsed =
                    runtimeDatabaseConnectionDeliveryQuerySchema.safeParse(raw)
                if (!parsed.success) {
                    return yield* Effect.fail(
                        mapRuntimeAppG03Error(
                            new RuntimeAppG03InvalidArgumentError(
                                'invalid_query',
                                'Database connection delivery query is invalid'
                            ),
                            claims,
                            builders
                        )
                    )
                }
                return yield* service
                    .connectionDelivery(claims, {
                        ...(parsed.data.databaseId === undefined
                            ? {}
                            : { databaseId: parsed.data.databaseId }),
                    })
                    .pipe(
                        Effect.mapError((error) =>
                            mapRuntimeAppG03Error(error, claims, builders)
                        )
                    )
            })
    }
}
