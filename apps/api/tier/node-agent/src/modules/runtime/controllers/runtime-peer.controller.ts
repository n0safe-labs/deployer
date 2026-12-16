import { Controller } from '@nestjs/common'
import { Effect } from 'effect'

import type { UnixContext } from '@deployer/effect-unix'
import { procedure } from '@deployer/nest-effect'
import {
    PEER_ASSERT_SCOPE,
    PEER_FEATURE,
    PEER_VERIFY_SCOPE,
    runtimePeerAssertionContract,
    runtimePeerVerifyContract,
} from '@deployer/runtime-app-contracts'

import {
    RuntimePeerGatewayError,
    type RuntimePeerCall,
} from '../services/runtime-peer-gateway.service'
import { RuntimePeerService } from '../services/runtime-peer.service'
import { RuntimeService } from '../services/runtime.service'

type RuntimeErrorCode =
    | 'INVALID_ARGUMENT'
    | 'UNAUTHENTICATED'
    | 'PERMISSION_DENIED'
    | 'NOT_FOUND'
    | 'CONFLICT'
    | 'FAILED_PRECONDITION'
    | 'UNAVAILABLE'

type ContractErrorOptions = {
    readonly message: string
    readonly data: {
        readonly statusCode: number
        readonly code: RuntimeErrorCode
        readonly message: string
        readonly reason: string
        readonly orpcCode: string
        readonly requestId: string
        readonly details: Record<string, unknown>
    }
}

type PeerErrorBuilders = {
    readonly INVALID_ARGUMENT: (options: ContractErrorOptions) => unknown
    readonly UNAUTHENTICATED: (options: ContractErrorOptions) => unknown
    readonly PERMISSION_DENIED: (options: ContractErrorOptions) => unknown
    readonly NOT_FOUND: (options: ContractErrorOptions) => unknown
    readonly CONFLICT: (options: ContractErrorOptions) => unknown
    readonly FAILED_PRECONDITION: (options: ContractErrorOptions) => unknown
    readonly UNAVAILABLE: (options: ContractErrorOptions) => unknown
}

function traceparentOf(context: UnixContext): string | null {
    const value = (context as UnixContext & { readonly traceparent?: string })
        .traceparent
    return typeof value === 'string' && value.trim() !== '' ? value : null
}

function bodyOf<T>(input: T): T {
    return typeof input === 'object' &&
        input !== null &&
        'body' in input &&
        (input as { readonly body?: unknown }).body !== undefined
        ? (input as { readonly body: T }).body
        : input
}

function callOf(context: UnixContext): RuntimePeerCall {
    return {
        workload: context.workload,
        requestId: context.requestId,
        traceparent: traceparentOf(context),
    }
}

function errorOptions(
    context: UnixContext,
    statusCode: number,
    code: RuntimeErrorCode,
    message: string,
    reason: string,
    details: Record<string, unknown> = {}
): ContractErrorOptions {
    const traceparent = traceparentOf(context)
    return {
        message,
        data: {
            statusCode,
            code,
            message,
            reason,
            orpcCode: code,
            requestId: context.requestId,
            details: {
                reason,
                ...details,
                ...(traceparent === null ? {} : { traceparent }),
            },
        },
    }
}

function gate(
    context: UnixContext,
    info: { readonly features: readonly string[] },
    errors: PeerErrorBuilders,
    feature: string,
    scope: string
): Effect.Effect<void, unknown> {
    if (!info.features.includes(feature)) {
        return Effect.fail(
            errors.FAILED_PRECONDITION(
                errorOptions(
                    context,
                    412,
                    'FAILED_PRECONDITION',
                    `Runtime feature ${feature} is not enabled on this agent`,
                    'feature_unsupported',
                    { feature }
                )
            )
        )
    }
    if (!context.workload.scopes.includes(scope)) {
        return Effect.fail(
            errors.PERMISSION_DENIED(
                errorOptions(
                    context,
                    403,
                    'PERMISSION_DENIED',
                    `Workload token lacks required scope: ${scope}`,
                    'scope_missing',
                    { scope }
                )
            )
        )
    }
    return Effect.void
}

function mapPeerError(
    error: unknown,
    context: UnixContext,
    errors: PeerErrorBuilders
): unknown {
    const failure =
        error instanceof RuntimePeerGatewayError
            ? error
            : new RuntimePeerGatewayError(
                  'UNAVAILABLE',
                  503,
                  'peer_unavailable',
                  'Peer authorization is unavailable'
              )
    const options = errorOptions(
        context,
        failure.statusCode,
        failure.code,
        failure.message,
        failure.reason,
        failure.details
    )
    switch (failure.code) {
        case 'INVALID_ARGUMENT':
            return errors.INVALID_ARGUMENT(options)
        case 'UNAUTHENTICATED':
            return errors.UNAUTHENTICATED(options)
        case 'PERMISSION_DENIED':
            return errors.PERMISSION_DENIED(options)
        case 'NOT_FOUND':
            return errors.NOT_FOUND(options)
        case 'CONFLICT':
            return errors.CONFLICT(options)
        case 'FAILED_PRECONDITION':
            return errors.FAILED_PRECONDITION(options)
        case 'UNAVAILABLE':
            return errors.UNAVAILABLE(options)
    }
}

/** Workload runtime door: `/v1/auth/peer-assertion` and `/v1/auth/peer/verify`. */
@Controller()
export class RuntimePeerController {
    peerAssertion() {
        return procedure(runtimePeerAssertionContract)
            .$context<UnixContext>()
            .effect(function* ({ input, context, errors }) {
                const runtime = yield* RuntimeService
                const info = yield* runtime.info()
                yield* gate(
                    context,
                    info,
                    errors,
                    PEER_FEATURE,
                    PEER_ASSERT_SCOPE
                )
                const service = yield* RuntimePeerService
                return yield* service
                    .mint(callOf(context), bodyOf(input))
                    .pipe(
                        Effect.mapError((error) =>
                            mapPeerError(error, context, errors)
                        )
                    )
            })
    }

    peerVerify() {
        return procedure(runtimePeerVerifyContract)
            .$context<UnixContext>()
            .effect(function* ({ input, context, errors }) {
                const runtime = yield* RuntimeService
                const info = yield* runtime.info()
                yield* gate(
                    context,
                    info,
                    errors,
                    PEER_FEATURE,
                    PEER_VERIFY_SCOPE
                )
                const service = yield* RuntimePeerService
                return yield* service
                    .verify(callOf(context), bodyOf(input))
                    .pipe(
                        Effect.mapError((error) =>
                            mapPeerError(error, context, errors)
                        )
                    )
            })
    }
}
