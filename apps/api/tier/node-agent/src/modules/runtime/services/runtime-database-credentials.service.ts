import { Context, Effect } from 'effect'

import {
    runtimeDatabaseConnectionDeliveryQuerySchema,
    runtimeDatabaseConnectionDeliverySchema,
    runtimeDatabaseCredentialLeaseInputSchema,
    runtimeDatabaseCredentialLeaseSchema,
    runtimeDatabaseCredentialRedeemInputSchema,
    runtimeDatabaseCredentialRedeemSchema,
    runtimeDatabaseCredentialRevokeInputSchema,
    runtimeDatabaseCredentialRevokeSchema,
    runtimeDatabaseCredentialsListQuerySchema,
    runtimeDatabaseCredentialsListSchema,
    type RuntimeDatabaseConnectionDelivery,
    type RuntimeDatabaseCredentialLease,
    type RuntimeDatabaseCredentialRedeem,
    type RuntimeDatabaseCredentialRevoke,
    type RuntimeDatabaseCredentialsList,
} from '@deployer/runtime-app-contracts'

import {
    RuntimeDomainGateway,
    RuntimeDomainInvalidArgumentError,
    type RuntimeDomainCall,
    type RuntimeDomainError,
} from './runtime-domain-gateway.service'

import type { NodeState } from '../../node/services/node-state/node-state.service'

export type RuntimeDatabaseCredentialsServiceShape = {
    readonly list: (
        call: RuntimeDomainCall,
        query: unknown
    ) => Effect.Effect<
        RuntimeDatabaseCredentialsList,
        RuntimeDomainError | RuntimeDomainInvalidArgumentError,
        RuntimeDomainGateway | NodeState
    >
    readonly lease: (
        call: RuntimeDomainCall,
        input: unknown
    ) => Effect.Effect<
        RuntimeDatabaseCredentialLease,
        RuntimeDomainError | RuntimeDomainInvalidArgumentError,
        RuntimeDomainGateway | NodeState
    >
    readonly redeem: (
        call: RuntimeDomainCall,
        input: unknown
    ) => Effect.Effect<
        RuntimeDatabaseCredentialRedeem,
        RuntimeDomainError | RuntimeDomainInvalidArgumentError,
        RuntimeDomainGateway | NodeState
    >
    readonly revoke: (
        call: RuntimeDomainCall,
        input: unknown
    ) => Effect.Effect<
        RuntimeDatabaseCredentialRevoke,
        RuntimeDomainError | RuntimeDomainInvalidArgumentError,
        RuntimeDomainGateway | NodeState
    >
    readonly connectionDelivery: (
        call: RuntimeDomainCall,
        query: unknown
    ) => Effect.Effect<
        RuntimeDatabaseConnectionDelivery,
        RuntimeDomainError | RuntimeDomainInvalidArgumentError,
        RuntimeDomainGateway | NodeState
    >
}

class RuntimeDatabaseCredentialsServiceImpl implements RuntimeDatabaseCredentialsServiceShape {
    list(
        call: RuntimeDomainCall,
        query: unknown
    ): ReturnType<RuntimeDatabaseCredentialsServiceShape['list']> {
        return Effect.gen(function* () {
            const parsed = runtimeDatabaseCredentialsListQuerySchema.safeParse(
                query ?? {}
            )
            if (!parsed.success) {
                return yield* Effect.fail(
                    new RuntimeDomainInvalidArgumentError(
                        'runtime',
                        'invalid_query'
                    )
                )
            }
            const gateway = yield* RuntimeDomainGateway
            return yield* gateway.requestDomainJson(call, 'runtime', {
                path: '/app/v1/runtime/databases/credentials',
                scopes: ['database.read'],
                schema: runtimeDatabaseCredentialsListSchema,
                query: {
                    limit: parsed.data.limit,
                    ...(parsed.data.cursor === undefined
                        ? {}
                        : { cursor: parsed.data.cursor }),
                    ...(parsed.data.status === undefined
                        ? {}
                        : { status: parsed.data.status }),
                },
            })
        })
    }

    lease(
        call: RuntimeDomainCall,
        input: unknown
    ): ReturnType<RuntimeDatabaseCredentialsServiceShape['lease']> {
        return Effect.gen(function* () {
            const parsed = runtimeDatabaseCredentialLeaseInputSchema.safeParse(
                input ?? {}
            )
            if (!parsed.success) {
                return yield* Effect.fail(
                    new RuntimeDomainInvalidArgumentError(
                        'runtime',
                        'invalid_lease_input'
                    )
                )
            }
            const gateway = yield* RuntimeDomainGateway
            return yield* gateway.requestDomainJson(call, 'runtime', {
                path: '/app/v1/runtime/databases/credentials/lease',
                method: 'POST',
                scopes: ['database.write'],
                schema: runtimeDatabaseCredentialLeaseSchema,
                body: parsed.data,
            })
        })
    }

    redeem(
        call: RuntimeDomainCall,
        input: unknown
    ): ReturnType<RuntimeDatabaseCredentialsServiceShape['redeem']> {
        return Effect.gen(function* () {
            const parsed =
                runtimeDatabaseCredentialRedeemInputSchema.safeParse(input)
            if (!parsed.success) {
                return yield* Effect.fail(
                    new RuntimeDomainInvalidArgumentError(
                        'runtime',
                        'invalid_redeem_input'
                    )
                )
            }
            const gateway = yield* RuntimeDomainGateway
            return yield* gateway.requestDomainJson(call, 'runtime', {
                path: '/app/v1/runtime/databases/credentials/redeem',
                method: 'POST',
                scopes: ['database.read'],
                schema: runtimeDatabaseCredentialRedeemSchema,
                body: parsed.data,
            })
        })
    }

    revoke(
        call: RuntimeDomainCall,
        input: unknown
    ): ReturnType<RuntimeDatabaseCredentialsServiceShape['revoke']> {
        return Effect.gen(function* () {
            const parsed =
                runtimeDatabaseCredentialRevokeInputSchema.safeParse(input)
            if (!parsed.success) {
                return yield* Effect.fail(
                    new RuntimeDomainInvalidArgumentError(
                        'runtime',
                        'invalid_revoke_input'
                    )
                )
            }
            const gateway = yield* RuntimeDomainGateway
            return yield* gateway.requestDomainJson(call, 'runtime', {
                path: '/app/v1/runtime/databases/credentials/revoke',
                method: 'POST',
                scopes: ['database.write'],
                schema: runtimeDatabaseCredentialRevokeSchema,
                body: parsed.data,
            })
        })
    }

    connectionDelivery(
        call: RuntimeDomainCall,
        query: unknown
    ): ReturnType<
        RuntimeDatabaseCredentialsServiceShape['connectionDelivery']
    > {
        return Effect.gen(function* () {
            const parsed =
                runtimeDatabaseConnectionDeliveryQuerySchema.safeParse(
                    query ?? {}
                )
            if (!parsed.success) {
                return yield* Effect.fail(
                    new RuntimeDomainInvalidArgumentError(
                        'runtime',
                        'invalid_query'
                    )
                )
            }
            const gateway = yield* RuntimeDomainGateway
            return yield* gateway.requestDomainJson(call, 'runtime', {
                path: '/app/v1/runtime/databases/connection-delivery',
                scopes: ['database.read'],
                schema: runtimeDatabaseConnectionDeliverySchema,
                ...(parsed.data.databaseId === undefined
                    ? {}
                    : { query: { databaseId: parsed.data.databaseId } }),
            })
        })
    }
}

export class RuntimeDatabaseCredentialsService extends Context.Service<
    RuntimeDatabaseCredentialsService,
    RuntimeDatabaseCredentialsServiceShape
>()('node-agent/RuntimeDatabaseCredentialsService') {
    static readonly live = RuntimeDatabaseCredentialsServiceImpl
}
