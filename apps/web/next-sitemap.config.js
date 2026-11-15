/**
 * Private console: only the public landing is indexable. Everything behind the
 * login wall stays out of both robots.txt and the sitemap.
 */
const PRIVATE_ROUTES = [
    '/dashboard',
    '/manage',
    '/auth',
    '/device',
    '/settings',
    '/profile',
    '/setup',
    '/invite',
]

// Reserved TLD (RFC 2606): unmistakably a placeholder, never localhost.
const FALLBACK_SITE_URL = 'https://deployer.invalid'

const envSiteUrl = process.env.NEXT_PUBLIC_APP_URL || process.env.APP_URL

if (!envSiteUrl) {
    console.warn(
        `[next-sitemap] NEXT_PUBLIC_APP_URL is unset; falling back to ${FALLBACK_SITE_URL}. Production sitemaps need a real deployment URL.`
    )
}

/** @type {import('next-sitemap').IConfig} */
module.exports = {
    siteUrl: envSiteUrl || FALLBACK_SITE_URL,
    generateRobotsTxt: true,
    exclude: [
        // Wildcards so `/dashboard` itself and `/dashboard/*` are both skipped.
        ...PRIVATE_ROUTES.map((route) => `${route}*`),
        '/api/*',
        '/~offline',
        '/middleware/*',
    ],
    robotsTxtOptions: {
        policies: [
            {
                userAgent: '*',
                allow: '/',
                disallow: [...PRIVATE_ROUTES, '/api'],
            },
        ],
    },
}
