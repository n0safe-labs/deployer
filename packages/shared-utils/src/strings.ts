/**
 * Strip ALL trailing slashes: `'/'` becomes `''`, `'http://e.com//'`
 * becomes `'http://e.com'`, and `'http://'` becomes `'http:'`.
 *
 * This is the canonical form. It deliberately does not stop at a bare
 * scheme or path root — callers that need a special case handle the result.
 */
export function trimTrailingSlash(value: string): string {
    return value.replace(/\/+$/, '')
}
