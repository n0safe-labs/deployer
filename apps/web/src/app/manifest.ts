import type { MetadataRoute } from 'next'

/**
 * The installed app is Deployer, not the template.
 *
 * `start_url` is the console (`/dashboard`) instead of `/`, which is only a
 * redirect: an installed app that starts on a router paints a blank shell and
 * loses the launch. `scope` stays `/` so public links (`/auth`, `/invite`) open
 * inside the window instead of a second browser chrome.
 *
 * `orientation` is deliberately `any`: a phone on its side, keyboard open, is a
 * supported sheet layout (wave-4/39), and `portrait-primary` would refuse it.
 *
 * The three shortcuts are the pager's three jobs: the queue, the run ledger and
 * the fleet. Each URL carries no query so the shortcut cannot go stale.
 *
 * Colours are the dark chassis (`--background` dark, `oklch(0.130 0.015 293)`)
 * because a manifest cannot express a media query; the light theme's install
 * splash is the one surface that stays dark-first.
 */
export default function manifest(): MetadataRoute.Manifest {
    return {
        id: '/',
        name: 'Deployer',
        short_name: 'Deployer',
        description:
            'Self-hosted deployment platform — state, queue and fleet on call.',
        start_url: '/dashboard',
        scope: '/',
        display: 'standalone',
        orientation: 'any',
        background_color: '#07060d',
        theme_color: '#07060d',
        lang: 'en',
        dir: 'ltr',
        categories: ['developer tools', 'productivity'],
        prefer_related_applications: false,
        icons: [
            {
                src: '/icons/icon-192x192.png',
                sizes: '192x192',
                type: 'image/png',
                purpose: 'any',
            },
            {
                src: '/icons/icon-512x512.png',
                sizes: '512x512',
                type: 'image/png',
                purpose: 'any',
            },
            {
                src: '/icons/icon-maskable-192x192.png',
                sizes: '192x192',
                type: 'image/png',
                purpose: 'maskable',
            },
            {
                src: '/icons/icon-maskable-512x512.png',
                sizes: '512x512',
                type: 'image/png',
                purpose: 'maskable',
            },
        ],
        shortcuts: [
            {
                name: 'Operations inbox',
                short_name: 'Inbox',
                description: 'Approve, retry or acknowledge what needs a human',
                url: '/dashboard/operations',
                icons: [
                    {
                        src: '/icons/icon-192x192.png',
                        sizes: '192x192',
                        type: 'image/png',
                    },
                ],
            },
            {
                name: 'Deployments',
                short_name: 'Deployments',
                description: 'The run ledger',
                url: '/dashboard/deployments',
                icons: [
                    {
                        src: '/icons/icon-192x192.png',
                        sizes: '192x192',
                        type: 'image/png',
                    },
                ],
            },
            {
                name: 'Nodes',
                short_name: 'Nodes',
                description: 'Fleet, membership and capacity',
                url: '/dashboard/nodes',
                icons: [
                    {
                        src: '/icons/icon-192x192.png',
                        sizes: '192x192',
                        type: 'image/png',
                    },
                ],
            },
        ],
    }
}
