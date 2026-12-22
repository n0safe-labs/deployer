/**
 * The public origin used by metadata routes (robots, sitemap, canonical URLs).
 *
 * This is build-time configuration, not business data: the dashboard is served on
 * whichever domain the deployment owns, and Next must be able to write absolute URLs
 * into `robots.txt` and `sitemap.xml`. `NEXT_PUBLIC_APP_URL` is the same public URL
 * the platform writes for the web ingress. The fallback keeps a bare `bun dev` working.
 */
const FALLBACK = 'http://localhost:3100'

export function siteUrl(): URL {
    const configured = process.env.NEXT_PUBLIC_APP_URL?.trim()
    if (configured === undefined || configured === '') return new URL(FALLBACK)
    try {
        return new URL(configured)
    } catch {
        return new URL(FALLBACK)
    }
}

/** The docs portal origin, or undefined when docs links should stay hidden. */
export function docsUrl(): string | undefined {
    const raw = process.env.NEXT_PUBLIC_DOC_URL?.trim()
    return raw === undefined || raw === '' ? undefined : raw
}
