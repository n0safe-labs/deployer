import { Inject } from '@nestjs/common'
import { Effect } from 'effect'

import type {
    UnixContext,
    UnixContextBuilderShape,
    UnixRequest,
} from '@deployer/effect-unix'
import { EffectHost, type EffectHostShape } from '@deployer/nest-effect'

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
    constructor(@Inject(EffectHost) private readonly host: EffectHostShape) {}

    build(request: UnixRequest) {
        const host = this.host
        return Effect.gen(function* () {
            const ctx = yield* Effect.promise(() => host.context())
            return {
                workload: request.workload,
                request: { headers: request.headers },
                requestId: request.requestId,
                'effect/context': ctx,
            } satisfies UnixContext
        })
    }
}
