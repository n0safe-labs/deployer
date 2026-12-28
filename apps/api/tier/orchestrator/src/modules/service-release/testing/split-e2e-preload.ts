/**
 * Harness-only Bun preload for the split-stack e2e spec.
 *
 * The BFF and split services dial each other by their compose/swarm service
 * names (`http://svc-identity:3102`, `http://svc-project:3103`, ...). On a
 * single test host those DNS names do not resolve, and there is no production
 * env override. This preload rewrites only the five known `svc-<service>`
 * hostnames to loopback on the catalog ports so real child processes exercise
 * their real fan-out code unchanged.
 */
const SERVICE_PORTS: Readonly<Record<string, number>> = {
    identity: 3102,
    project: 3103,
    runtime: 3105,
    fleet: 3104,
    health: 3101,
}

const rewriteUrl = (raw: string): string => {
    let url: URL
    try {
        url = new URL(raw)
    } catch {
        return raw
    }
    const match = /^svc-([a-z]+)$/.exec(url.hostname)
    if (match === null) return raw
    const service = match[1]
    if (service === undefined) return raw
    const port = SERVICE_PORTS[service]
    if (port === undefined) return raw
    url.hostname = '127.0.0.1'
    url.port = String(port)
    return url.toString()
}

const originalFetch = globalThis.fetch
globalThis.fetch = ((
    input: Parameters<typeof fetch>[0],
    init?: Parameters<typeof fetch>[1]
): ReturnType<typeof fetch> => {
    if (typeof input === 'string') {
        return originalFetch(rewriteUrl(input), init)
    }
    if (input instanceof URL) {
        return originalFetch(rewriteUrl(input.href), init)
    }
    if (input instanceof Request) {
        const rewritten = rewriteUrl(input.url)
        if (rewritten === input.url) return originalFetch(input, init)
        return originalFetch(new Request(rewritten, input), init)
    }
    return originalFetch(input, init)
}) as typeof fetch
