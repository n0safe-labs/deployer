/**
 * A small glob: `*` is any run of characters, `?` is exactly one, everything else is literal.
 * Case-insensitive, because image references and service names are.
 *
 * Used for image patterns (`*postgres*`), service names (`api-*`) and hosts (`*.example.com`).
 */
export function globToRegExp(pattern: string): RegExp {
    let source = ''
    for (const char of pattern) {
        if (char === '*') source += '.*'
        else if (char === '?') source += '.'
        else source += char.replace(/[.+^${}()|[\]\\]/g, '\\$&')
    }
    return new RegExp(`^${source}$`, 'i')
}

export function globMatch(pattern: string, value: string): boolean {
    return globToRegExp(pattern).test(value)
}

export function matchesAny(
    patterns: readonly string[],
    value: string
): boolean {
    return patterns.some((pattern) => globMatch(pattern, value))
}

/** `registry.io/team/postgres:16-alpine` becomes `registry.io/team/postgres`. */
export function imageRepository(image: string): string {
    const withoutDigest = image.split('@')[0] ?? image
    const lastSlash = withoutDigest.lastIndexOf('/')
    const colon = withoutDigest.indexOf(':', lastSlash + 1)
    return colon === -1 ? withoutDigest : withoutDigest.slice(0, colon)
}
