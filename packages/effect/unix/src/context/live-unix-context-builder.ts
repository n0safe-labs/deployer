import { Effect } from 'effect'

import type { UnixContext, UnixRequest } from '../unix-transport.options'
import type { UnixContextBuilderShape } from './unix-context-builder'

/**
 * The default context builder: the shape this package documents, with no
 * Effect runtime attached. A host that needs real services provides its own
 * `UnixContextBuilder` implementation instead of this one.
 */
export class LiveUnixContextBuilder implements UnixContextBuilderShape {
    build(request: UnixRequest): Effect.Effect<UnixContext> {
        return Effect.succeed({
            workload: request.workload,
            request: { headers: request.headers },
            requestId: request.requestId,
            'effect/context': undefined,
        })
    }
}
