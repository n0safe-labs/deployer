import { Inject, Optional } from '@nestjs/common'
import { Effect } from 'effect'

import type {
    UnixContext,
    UnixContextBuilderShape,
    UnixRequest,
} from '@deployer/effect-unix'
import { EffectHost, type EffectHostShape } from '@deployer/nest-effect'

import {
    RuntimeTraceRegistry,
    resolveRequestTraceparent,
} from '../../../observability/runtime-trace'

import { RuntimeQuotaPolicyService } from './runtime-quota-policy.service'

/**
 * Best-effort quota policy sync uses the same remote-policy gate as
 * `RuntimePolicyService`: disabled when explicitly false, or in test with no
 * runtime origin configured.
 */
function remoteQuotaPolicySyncEnabled(): boolean {
    // eslint-disable-next-line turbo/no-undeclared-env-vars -- runtime policy remote gate
    const flag = process.env.NODE_AGENT_RUNTIME_POLICY_REMOTE
    if (flag === 'true') return true
    if (flag === 'false') return false
    return (
        // eslint-disable-next-line turbo/no-undeclared-env-vars -- runtime origin input
        (process.env.DEPLOYER_APP_ORIGIN_RUNTIME ?? '') !== '' ||
        process.env.NODE_ENV !== 'test'
    )
}

/**
 * Builds the per-request oRPC context for the workload runtime door.
 *
 * WHY a class: Golden Rule 0 — services are classes, never `make*`/factory
 * helpers that build a service shape behind a closure (the
 * `@deployer/effect-unix` `LiveUnixContextBuilder` precedent is a class).
 *
 * WHY `Effect.promise`: `host.context()` is async (it resolves the app-wide
 * Effect context), and `build` must return an Effect, so the promise is
 * lifted at this edge.
 *
 * WHY app-wide: the transport builds this context before routing, so there
 * is no per-controller module scope to resolve against on this door — every
 * procedure on the socket receives the whole app context. The default
 * `LiveUnixContextBuilder` would set `'effect/context'` to `undefined` and
 * break `procedure().effect()` service resolution.
 */
export class RuntimeContextBuilder implements UnixContextBuilderShape {
    constructor(
        @Inject(EffectHost) private readonly host: EffectHostShape,
        @Optional()
        @Inject(RuntimeTraceRegistry)
        private readonly traceRegistry?: RuntimeTraceRegistry['Service'],
        @Optional()
        @Inject(RuntimeQuotaPolicyService)
        private readonly quotaPolicy?: RuntimeQuotaPolicyService['Service']
    ) {}

    build(
        request: UnixRequest
    ): Effect.Effect<UnixContext & { readonly traceparent: string }> {
        const host = this.host
        const traceRegistry = this.traceRegistry
        const quotaPolicy = this.quotaPolicy
        return Effect.gen(function* () {
            const ctx = yield* Effect.promise(() => host.context())
            const traceparent = resolveRequestTraceparent({
                headers: request.headers,
                requestId: request.requestId,
                ...(traceRegistry === undefined
                    ? {}
                    : { registry: traceRegistry }),
            })
            if (quotaPolicy !== undefined && remoteQuotaPolicySyncEnabled()) {
                // Best effort: quota resolution falls back (or fails closed)
                // according to the policy service's failureMode.
                yield* Effect.promise(() =>
                    host
                        .run(
                            quotaPolicy
                                .syncIfNeeded({
                                    workload: request.workload,
                                    requestId: request.requestId,
                                    traceparent,
                                })
                                .pipe(
                                    Effect.catchCause(() =>
                                        Effect.succeed(null)
                                    )
                                )
                        )
                        .then(
                            () => undefined,
                            () => undefined
                        )
                )
            }
            return {
                workload: request.workload,
                request: { headers: request.headers },
                requestId: request.requestId,
                'effect/context': ctx,
                traceparent,
            }
        })
    }
}
