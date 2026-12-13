/**
 * Where a completed setup hands the operator over.
 *
 * THE RULE:
 *   - a SAME-ORIGIN destination is a relative path (`/`), so the browser resolves it against the
 *     origin it already reached, which is by definition reachable;
 *   - an ABSOLUTE URL is produced ONLY for the one genuinely cross-origin case: the wizard runs on
 *     the SETUP surface (`setup.<domain>`) while the dashboard lives on the WEB surface
 *     (`web.<domain>`).
 *
 * Replace the service label, keep the rest of the hostname, so a prefixed deployment
 * (`setup.acme.deployer.localhost`) resolves to `web.acme.deployer.localhost` without any
 * prefix-specific logic. The pattern is anchored to the START of the hostname so a domain that
 * merely CONTAINS "setup." is not mistaken for the setup surface.
 *
 * This is only the FALLBACK: the server's own answer (`getPostSetupDestination`) wins whenever it
 * is available, because only the platform knows whether a dashboard exists.
 */
/**
 * Accept only a value that stays on the origin we are about to navigate to.
 *
 * A single leading slash is NOT enough: browsers treat `\` as `/` in special
 * URLs, so `/\evil.test` is protocol-relative and `new URL('/\evil.test', base)`
 * resolves to `http://evil.test/`. Parse the value against a sentinel origin and
 * reject anything whose parsed origin differs. The returned pathname/search/hash
 * is the normalized same-origin form, so the caller never forwards the raw text.
 */
function sameOriginPath(value: string): string {
    if (value === '' || !value.startsWith('/')) return '/'

    const sentinel = 'http://same-origin.invalid'
    try {
        const parsed = new URL(value, sentinel)
        if (parsed.origin !== sentinel) return '/'
        return `${parsed.pathname}${parsed.search}${parsed.hash}`
    } catch {
        return '/'
    }
}

export function postSetupRedirect(input: {
    hostname: string
    protocol: string
    search: string
}): string {
    const params = new URLSearchParams(input.search)

    // What the gate captured before bouncing into setup: a path on the WEB app.
    const captured = params.get('redirectTo')?.trim() ?? ''
    const target = sameOriginPath(captured)

    if (!input.hostname.startsWith('setup.')) return target

    const webOrigin = `${input.protocol}//${input.hostname.replace(/^setup\./, 'web.')}`
    return new URL(target, webOrigin).toString()
}

export function resolvePostSetupRedirect(): string {
    if (typeof window === 'undefined') return '/'
    return postSetupRedirect(window.location)
}
