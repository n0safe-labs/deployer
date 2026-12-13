import { siteUrl } from '@/lib/api/site-url'

import type { MetadataRoute } from 'next'

/**
 * Only the unauthenticated entry points are crawlable. Everything behind the auth gate
 * is disallowed as a whole; the status pages a deployment publishes are allowed by prefix
 * because their slugs are created at runtime and cannot be enumerated at build time.
 */
export default function robots(): MetadataRoute.Robots {
    const base = siteUrl()
    return {
        rules: [
            {
                userAgent: '*',
                allow: ['/signin', '/status/', '/invite/', '/unavailable'],
                disallow: '/',
            },
        ],
        sitemap: new URL('/sitemap.xml', base).href,
        host: base.origin,
    }
}
