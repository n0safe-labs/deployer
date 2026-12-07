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
export function postSetupRedirect(input: {
    hostname: string
    protocol: string
    search: string
}): string {
    const params = new URLSearchParams(input.search)

    // What the gate captured before bouncing into setup: a path on the WEB app.
    const captured = params.get('redirectTo')?.trim() ?? ''
    const target =
        captured === '' ||
        !captured.startsWith('/') ||
        captured.startsWith('//')
            ? '/'
            : captured

    if (!input.hostname.startsWith('setup.')) return target

    const webOrigin = `${input.protocol}//${input.hostname.replace(/^setup\./, 'web.')}`
    return new URL(target, webOrigin).toString()
}

export function resolvePostSetupRedirect(): string {
    if (typeof window === 'undefined') return '/'
    return postSetupRedirect(window.location)
}
