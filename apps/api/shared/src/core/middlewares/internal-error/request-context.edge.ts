import { edgeUse, type HttpEdgeEntry } from '../../../server/http-edge/http-edge'

import {
    ensureInternalErrorRequestContext,
    type InternalErrorRequestContext,
} from './internal-error-context'

import type { RequestHandler } from 'express'

/**
 * Gives every request an id (the caller's `x-request-id` when it sent one) and records what an error report needs to say
 * where it came from; the id is echoed on the response so a client can quote it.
 *
 * A plain function, not a Nest middleware: see `server/http-edge.ts`.
 */
export function requestContext(): RequestHandler {
    return (req, res, next) => {
        const context: InternalErrorRequestContext =
            ensureInternalErrorRequestContext(req)

        res.setHeader('x-request-id', context.requestId)
        res.setHeader('x-correlation-id', context.correlationId)
        next()
    }
}

export const requestContextEdge = (): HttpEdgeEntry =>
    edgeUse('request-context', requestContext())
