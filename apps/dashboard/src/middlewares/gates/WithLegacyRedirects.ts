import { NextResponse, type NextRequest } from 'next/server'

import type {
    MiddlewareFactory,
    MiddlewareModule,
    NextHandler,
} from '../utils/stackMiddlewares/stackMiddlewares'

/**
 * Legacy-redirect mechanism — with an EMPTY default table.
 *
 * The archived table targeted paths (`/dashboard/*`, `/auth/*`) that do not
 * exist in the new route tree, so none of it was retained: add an entry only
 * when BOTH the old source path and the new target route are evidenced in
 * the current tree. Until then this gate is a pass-through that costs one
 * exact-match scan of an empty list.
 *
 * Lookup is ONE hop: exact `from` entries win first (in table order), then
 * pattern entries (in table order). A target that itself matches another
 * entry is NOT re-processed. Hits redirect `308`; the original query string
 * is preserved only when the target carries no `?` of its own.
 */
export type LegacyRedirect =
    | { from: string; to: string }
    | {
          pattern: RegExp
          to: (match: RegExpMatchArray, pathname: string) => string
      }

/** The shipped table: empty, per the header comment above. */
export const LEGACY_REDIRECTS: readonly LegacyRedirect[] = []

/**
 * Pure lookup: exact entries first, then patterns in order. Returns the
 * target path, or `undefined` on a miss.
 */
export function legacyTargetFor(
    pathname: string,
    table: readonly LegacyRedirect[]
): string | undefined {
    for (const entry of table) {
        if ('from' in entry && entry.from === pathname) return entry.to
    }
    for (const entry of table) {
        if ('pattern' in entry) {
            entry.pattern.lastIndex = 0
            const match = pathname.match(entry.pattern)
            if (match !== null) return entry.to(match, pathname)
        }
    }
    return undefined
}

export function createLegacyRedirects(
    table: readonly LegacyRedirect[]
): MiddlewareFactory {
    return (next: NextHandler): NextHandler =>
        async (req: NextRequest, ctx?: unknown) => {
            const { pathname, search } = req.nextUrl
            const target = legacyTargetFor(pathname, table)
            if (target === undefined) return next(req, ctx)

            const destination = target.includes('?')
                ? target
                : `${target}${search}`
            return NextResponse.redirect(new URL(destination, req.url), 308)
        }
}

const withLegacyRedirectsModule: MiddlewareModule = {
    default: createLegacyRedirects(LEGACY_REDIRECTS),
    config: { name: 'legacy-redirects' },
}

export default withLegacyRedirectsModule
