import { NextResponse, type NextRequest } from 'next/server'

import { matcherHandler, type Matcher } from './matcher'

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
 * semantics) — the error is never logged with request headers/cookies, and
 * this layer deliberately imports no logger (the dashboard logger is owned
 * elsewhere; see the proxy report).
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
    let handler: NextHandler = async () => NextResponse.next()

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
            } catch {
                return new NextResponse('Internal Server Error', {
                    status: 500,
                })
            }
        }
    }

    return async (req, ctx) => {
        try {
            return await handler(req, ctx)
        } catch {
            return new NextResponse('Internal Server Error', { status: 500 })
        }
    }
}
