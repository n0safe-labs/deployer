import { NextResponse, type NextRequest } from 'next/server'

import { correlationIdFor } from '@/lib/api/api-proxy'
import { logger } from '@/lib/system/logger'

import { matcherHandler, type Matcher } from '../matcher/matcher'

/**
 * The proxy stack composer — ONE registration shape.
 *
 * A module is either a bare factory (unconditional) or a module object
 * `{ default, matcher?, config? }`. The archived bug — a matcher silently
 * ignored because the module was registered as a bare function — cannot
 * happen here: whichever shape is passed, its matcher (when present) is
 * honoured by this composer.
 *
 * Onion semantics: the first module in the list is outermost. A layer
 * short-circuits by returning a response without calling `next`; the
 * terminal handler is `NextResponse.next()`. A matcher miss skips the layer
 * straight to `next`. A throw in any layer becomes a plain 500 (archived
 * semantics) — the error is logged with the layer index, request pathname,
 * method, status, correlation id and the error name/message only, never
 * request data (cookies, authorization, URL/query, other headers or body),
 * and never the raw error object or stack.
 */
export type NextHandler = (
    req: NextRequest,
    ctx?: unknown
) => Promise<NextResponse>

export type MiddlewareFactory = (next: NextHandler) => NextHandler

export interface MiddlewareModule {
    default: MiddlewareFactory
    matcher?: Matcher | Matcher[]
    config?: { name?: string }
}

export type StackModule = MiddlewareFactory | MiddlewareModule

function pathnameOf(req: NextRequest): string {
    const nextUrl: URL | undefined = req.nextUrl
    if (nextUrl !== undefined && nextUrl !== null) return nextUrl.pathname
    return new URL(req.url).pathname
}

function requestLogFields(req: NextRequest): {
    pathname: string
    method: string
    status: number
    correlationId: string
} {
    return {
        pathname: pathnameOf(req),
        method: (req.method ?? 'GET').toUpperCase(),
        status: 500,
        correlationId: correlationIdFor(req.headers.get('x-request-id')),
    }
}

function normalize(mod: StackModule): {
    factory: MiddlewareFactory
    matcher?: Matcher | Matcher[]
} {
    if (typeof mod === 'function') return { factory: mod }
    return { factory: mod.default, matcher: mod.matcher }
}

/**
 * Compose modules outermost-first into a single proxy handler.
 */
export function stackMiddlewares(modules: StackModule[]): NextHandler {
    let handler: NextHandler = () => Promise.resolve(NextResponse.next())

    for (let i = modules.length - 1; i >= 0; i -= 1) {
        const entry = modules[i]
        if (entry === undefined) continue
        const { factory, matcher } = normalize(entry)
        const inner = handler
        let layer: NextHandler | undefined

        handler = async (req, ctx) => {
            try {
                if (
                    matcher !== undefined &&
                    !matcherHandler(pathnameOf(req), matcher)
                ) {
                    return inner(req, ctx)
                }
                layer ??= factory(inner)
                return await layer(req, ctx)
            } catch (err) {
                const errorName = err instanceof Error ? err.name : typeof err
                const errorMessage =
                    err instanceof Error ? err.message : String(err)
                logger.error('middleware layer failed', {
                    layer: i,
                    ...requestLogFields(req),
                    decision: 'error',
                    errorName,
                    errorMessage,
                })
                return new NextResponse('Internal Server Error', {
                    status: 500,
                })
            }
        }
    }

    return async (req, ctx) => {
        try {
            return await handler(req, ctx)
        } catch (err) {
            const errorName = err instanceof Error ? err.name : typeof err
            const errorMessage =
                err instanceof Error ? err.message : String(err)
            logger.error('middleware stack failed', {
                ...requestLogFields(req),
                errorName,
                errorMessage,
            })
            return new NextResponse('Internal Server Error', { status: 500 })
        }
    }
}
