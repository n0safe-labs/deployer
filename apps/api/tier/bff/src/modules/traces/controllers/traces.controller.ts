import { Controller } from '@nestjs/common'
import { Implement } from '@orpc/nest'

import { tracesContract } from '@deployer/bff-contracts/modules/traces/traces'
import {
    accessRequired as strictAccessRequired,
    procedure,
    type AnyRequirement,
} from '@deployer/nest-effect'
import { requireAuth } from '@deployer/shared/core/modules/auth/orpc/middlewares/middlewares'

import { PlatformAnalytics } from '../../platform-metrics/domain/platform-metrics.access'
import { TracesService } from '../traces.service'

import type { Middleware } from '@orpc/server'

type WidenInput<M> =
    M extends Middleware<
        infer CtxIn,
        infer CtxOut,
        infer _Input,
        infer Out,
        infer Err
    >
        ? Middleware<CtxIn, CtxOut, unknown, Out, Err>
        : never

/**
 * `traces.status` declares an optional input (`z.object({}).optional()`), and
 * `accessRequired` is typed against a required object input. The platform
 * `analytics:read` requirement does not read the input, so accepting any input
 * is sound and lets the status route keep the same access gate as search/get.
 */
function accessRequired<const Rs extends readonly AnyRequirement[]>(
    ...requirements: Rs
): WidenInput<ReturnType<typeof strictAccessRequired<Rs>>> {
    const middleware = strictAccessRequired(...requirements)
    return middleware as unknown as WidenInput<
        ReturnType<typeof strictAccessRequired<Rs>>
    >
}

/**
 * Persisted OTLP trace explorer (`/traces/*`).
 *
 * Every procedure requires an authenticated session and `analytics:read`, the
 * same capability the platform trace explorer uses. The repository scopes reads
 * to the active organization; store failures fail typed for search/detail and
 * are reported honestly by status.
 */
@Controller()
export class TracesController {
    @Implement(tracesContract.search)
    search() {
        return procedure(tracesContract.search)
            .use(requireAuth())
            .use(accessRequired(PlatformAnalytics.can('read')))
            .effect(function* ({ input }) {
                const traces = yield* TracesService
                return yield* traces.search(input)
            })
    }

    @Implement(tracesContract.status)
    status() {
        return procedure(tracesContract.status)
            .use(requireAuth())
            .use(accessRequired(PlatformAnalytics.can('read')))
            .effect(function* () {
                const traces = yield* TracesService
                return yield* traces.status()
            })
    }

    @Implement(tracesContract.get)
    get() {
        return procedure(tracesContract.get)
            .use(requireAuth())
            .use(accessRequired(PlatformAnalytics.can('read')))
            .effect(function* ({ input }) {
                const traces = yield* TracesService
                return yield* traces.get(input.params.traceId)
            })
    }
}
