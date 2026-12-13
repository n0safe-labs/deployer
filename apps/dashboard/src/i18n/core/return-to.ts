/**
 * The only place a form-supplied redirect target becomes a path.
 *
 * ── WHY THE BACKSLASH CHECK IS SEPARATE FROM THE `//` CHECK ────────────────
 * WHATWG URL parsing treats `\` as `/` for http(s) URLs, so `/\evil.com` parses
 * as `//evil.com` and would redirect to another host. A `startsWith('//')` test
 * alone misses that spelling, so the raw backslash is refused before parsing.
 *
 * The resolved path is checked again for a leading `//`: path normalisation turns
 * `/..//evil.com` into the same-origin pathname `//evil.com`, and returning that
 * string would be protocol-relative on the NEXT resolution (the route resolves the
 * result against the request URL).
 */
export function safeReturnTo(value: unknown, origin: string): string {
    const home = '/'
    if (typeof value !== 'string' || value === '' || !value.startsWith('/')) {
        return home
    }
    if (value.startsWith('//') || value.includes('\\')) return home

    try {
        // `origin` is the request URL at the call site, so compare against its origin.
        const base = new URL(origin)
        const url = new URL(value, base)
        if (url.origin !== base.origin) return home

        const path = `${url.pathname}${url.search}${url.hash}`
        if (!path.startsWith('/') || path.startsWith('//')) return home
        return path
    } catch {
        return home
    }
}
