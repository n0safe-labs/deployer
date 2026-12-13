import { siteUrl } from '@/lib/api/site-url'
import { Signin, Unavailable } from '@/routes'

import type { MetadataRoute } from 'next'

/**
 * The public URLs this build can name. Published status pages live under
 * `/status/<slug>` and their slugs belong to a deployment, so they are reachable from
 * the product but are not guessed here; the sitemap lists the stable public entry
 * points only.
 */
export default function sitemap(): MetadataRoute.Sitemap {
    const base = siteUrl()
    return [
        {
            url: new URL(Signin(), base).href,
            changeFrequency: 'yearly',
            priority: 0.4,
        },
        {
            url: new URL(Unavailable(), base).href,
            changeFrequency: 'yearly',
            priority: 0.1,
        },
    ]
}
