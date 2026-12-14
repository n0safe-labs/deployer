/**
 * Same-origin redirect construction for the proxy stack.
 *
 * Every target fed to these helpers is an internal path built by our own
 * route decisions (or a request pathname + search taken from the request
 * itself). The one untrusted-shaped input is the `redirectTo` target, which
 * is validated here before it ever reaches a `Location` header: it must be a
 * single-slash path. `//evil.example`, `/\evil.example` and absolute URLs are
 * refused and fall back to `/`. WHATWG URL parsing treats `\` as `/` for
 * http(s) URLs, so a backslash anywhere is refused outright (the same rule
 * as `src/i18n/return-to.ts`).
 */

interface RequestLike {
    url: string
}

/**
 * Validate a candidate internal target path. Returns the path unchanged when
 * it is a safe single-slash path (path + optional query/hash), else `'/'`.
 */
export function safeSameOriginPath(target: unknown): string {
    if (typeof target !== 'string' || target === '') return '/'
    if (!target.startsWith('/')) return '/'
    if (target.startsWith('//') || target.startsWith('/\\')) return '/'
    if (target.includes('\\')) return '/'
    return target
}

/** Resolve an internal path against the request origin. */
export function redirectSameOrigin(req: RequestLike, path: string): URL {
    return new URL(path, req.url)
}

function baseUrlOf(reqOrUrl: RequestLike | URL | string): URL {
    if (reqOrUrl instanceof URL) return reqOrUrl
    if (typeof reqOrUrl === 'string') return new URL(reqOrUrl)
    return new URL(reqOrUrl.url)
}

/**
 * Build `/signin?redirectTo=<encoded path+search>` on the request origin.
 * `targetPath` is validated by {@link safeSameOriginPath}; an unsafe target
 * falls back to `/` rather than ever becoming an open redirect.
 */
export function signInRedirectUrl(
    reqOrUrl: RequestLike | URL | string,
    targetPath: string
): URL {
    const url = new URL('/signin', baseUrlOf(reqOrUrl))
    const safeTarget = safeSameOriginPath(targetPath)
    url.searchParams.set('redirectTo', safeTarget)
    return url
}
