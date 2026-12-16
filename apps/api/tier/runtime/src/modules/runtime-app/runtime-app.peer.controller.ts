import { Controller } from '@nestjs/common'
import { Implement } from '@orpc/nest'
import { Effect } from 'effect'

import { accessDelegated, procedure } from '@deployer/nest-effect'
import {
    RUNTIME_REQUEST_ID_HEADER,
    RUNTIME_TRACEPARENT_HEADER,
    WORKLOAD_ASSERTION_HEADER,
    type RuntimeScope,
    type WorkloadAssertionClaims,
} from '@deployer/runtime-app-contracts'
import {
    runtimePeerDomainAssertionContract,
    runtimePeerDomainVerifyContract,
} from '@deployer/runtime-app-contracts/modules/peer/index'
import { PlatformSecret } from '@deployer/shared/core/modules/auth/orpc/secrets'

import {
    authenticateRuntimeAppRequest,
    failRuntimeAppAuth,
    type RuntimeAppAuthErrorBuilders,
} from './runtime-app.auth'
import {
    RuntimeAppPeerError,
    RuntimeAppPeerService,
} from './runtime-app.peer.service'

const DELEGATED_REASON =
    'the node agent signs the short-lived workload delegation assertion; this domain verifies its signature, audience, expiry, request/trace binding and required workload scope, then serves only peer grant-authorized assertion mint/verify for the workload\u2019s own tenant'

const DOMAIN_SCOPES = ['identity'] as const satisfies readonly RuntimeScope[]

type ErrorPayload = {
    readonly statusCode: number
    readonly code: RuntimeAppPeerError['code']
    readonly message: string
    readonly reason: string
    readonly orpcCode: string
    readonly requestId: string
    readonly details: Record<string, unknown>
}

type ContractErrorOptions = {
    readonly message: string
    readonly data: ErrorPayload
}

type PeerErrorBuilders = {
    readonly INVALID_ARGUMENT: (options: ContractErrorOptions) => unknown
    readonly UNAUTHENTICATED: (options: ContractErrorOptions) => unknown
    readonly PERMISSION_DENIED: (options: ContractErrorOptions) => unknown
    readonly FAILED_PRECONDITION: (options: ContractErrorOptions) => unknown
    readonly UNAVAILABLE: (options: ContractErrorOptions) => unknown
}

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

function authorizeRequest(
    context: unknown,
    errors: PeerErrorBuilders
): Effect.Effect<WorkloadAssertionClaims, unknown, PlatformSecret> {
    return Effect.gen(function* () {
        const platformSecret = yield* PlatformSecret
        const secrets = yield* platformSecret.accepted()
        const result = authenticateRuntimeAppRequest({
            header: headerOf(context, WORKLOAD_ASSERTION_HEADER),
            secrets,
            audience: 'runtime',
            requiredScopes: DOMAIN_SCOPES,
            headerRequestId: headerOf(context, RUNTIME_REQUEST_ID_HEADER),
            headerTraceparent: headerOf(context, RUNTIME_TRACEPARENT_HEADER),
        })
        if (!result.ok)
            return yield* failRuntimeAppAuth(
                errors as unknown as RuntimeAppAuthErrorBuilders,
                result
            )
        return result.claims
    })
}

function bodyOf<T>(input: T): T {
    return typeof input === 'object' &&
        input !== null &&
        'body' in input &&
        (input as { readonly body?: unknown }).body !== undefined
        ? (input as { readonly body: T }).body
        : input
}

function mapPeerError(
    error: unknown,
    claims: WorkloadAssertionClaims,
    errors: PeerErrorBuilders
): unknown {
    const failure =
        error instanceof RuntimeAppPeerError
            ? error
            : new RuntimeAppPeerError(
                  503,
                  'UNAVAILABLE',
                  'peer_unavailable',
                  'Peer authorization is unavailable'
              )
    const options: ContractErrorOptions = {
        message: failure.message,
        data: {
            statusCode: failure.statusCode,
            code: failure.code,
            message: failure.message,
            reason: failure.reason,
            orpcCode: failure.code,
            requestId: claims.requestId,
            details: {
                reason: failure.reason,
                ...failure.details,
                ...(claims.traceparent === null
                    ? {}
                    : { traceparent: claims.traceparent }),
            },
        },
    }
    switch (failure.code) {
        case 'INVALID_ARGUMENT':
            return errors.INVALID_ARGUMENT(options)
        case 'UNAUTHENTICATED':
            return errors.UNAUTHENTICATED(options)
        case 'PERMISSION_DENIED':
            return errors.PERMISSION_DENIED(options)
        case 'FAILED_PRECONDITION':
            return errors.FAILED_PRECONDITION(options)
        case 'UNAVAILABLE':
            return errors.UNAVAILABLE(options)
    }
}

/** Delegated runtime-domain peer assertion routes. */
@Controller()
export class RuntimeAppPeerController {
    @Implement(runtimePeerDomainAssertionContract)
    assertion() {
        return procedure(runtimePeerDomainAssertionContract)
            .use(accessDelegated(DELEGATED_REASON))
            .effect(function* ({ input, context, errors }) {
                const claims = yield* authorizeRequest(context, errors)
                const service = yield* RuntimeAppPeerService
                return yield* service
                    .mint(claims, bodyOf(input))
                    .pipe(
                        Effect.mapError((error) =>
                            mapPeerError(error, claims, errors)
                        )
                    )
            })
    }

    @Implement(runtimePeerDomainVerifyContract)
    verify() {
        return procedure(runtimePeerDomainVerifyContract)
            .use(accessDelegated(DELEGATED_REASON))
            .effect(function* ({ input, context, errors }) {
                const claims = yield* authorizeRequest(context, errors)
                const service = yield* RuntimeAppPeerService
                return yield* service
                    .verify(claims, bodyOf(input))
                    .pipe(
                        Effect.mapError((error) =>
                            mapPeerError(error, claims, errors)
                        )
                    )
            })
    }
}
