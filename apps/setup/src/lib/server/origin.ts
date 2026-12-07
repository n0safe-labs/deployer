/**
 * The origin the BROWSER used to reach this app, rebuilt from the request headers.
 *
 * Behind the ingress this process only sees its own address, but the browser's host travels in
 * `X-Forwarded-Host` (or the `Host` header Traefik leaves untouched) and its scheme in
 * `X-Forwarded-Proto`. A redirect needs an ABSOLUTE URL (Next's proxy layer re-parses a
 * `Location` header and throws `Invalid URL` on a relative one), and it must point at that public
 * origin, not at the container's.
 *
 * Both forwarded headers may carry a comma-separated chain; the first entry is the client's.
 * A value that is not a plausible host (empty, or containing a path or whitespace) is ignored, so
 * a hostile header cannot steer the redirect off-origin by smuggling a URL into it.
 */
export function publicOrigin(
    headers: { get(name: string): string | null },
    fallbackOrigin: string
): string {
    const first = (value: string | null): string | null => {
        const head = value?.split(',')[0]?.trim() ?? ''
        return head === '' ? null : head
    }
    const host =
        first(headers.get('x-forwarded-host')) ?? first(headers.get('host'))
    if (host === null || !/^[A-Za-z0-9.-]+(:\d{1,5})?$/.test(host))
        return fallbackOrigin

    const proto = first(headers.get('x-forwarded-proto'))
    const scheme =
        proto === 'https' || proto === 'http'
            ? proto
            : new URL(fallbackOrigin).protocol.replace(':', '')
    return `${scheme}://${host}`
}

/** An absolute URL for a same-origin path such as `/` or `/?tab=2`, on the public origin. */
export function absoluteOnOrigin(
    path: string,
    headers: { get(name: string): string | null },
    fallbackOrigin: string
): URL {
    return new URL(path, publicOrigin(headers, fallbackOrigin))
}
