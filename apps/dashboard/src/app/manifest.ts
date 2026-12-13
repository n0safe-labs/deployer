import { App, Approvals, Assistant } from '@/routes'

import type { MetadataRoute } from 'next'

/**
 * The installable-console manifest, served by Next at `/manifest.webmanifest`.
 *
 * The icons are the brand exports (`brand/exports/*.png`) copied into
 * `public/icons/`, so the installed app uses the same mark as the sign-in page. The
 * two colours are the design tokens expressed as manifest metadata (a manifest only
 * accepts literal colours): Concrete `#E8EBE6` is the page background and splash,
 * Ink `#16201D` the browser chrome. The dark theme cannot be expressed here; the
 * app's own theme switch still applies inside the installed window.
 *
 * `display_override` prefers Chromium's window-controls overlay, then a plain
 * standalone window, then minimal UI. `shortcuts` point at the two phone jobs:
 * decisions and the assistant.
 */
export default function manifest(): MetadataRoute.Manifest {
    return {
        id: '/',
        name: 'Deployer',
        short_name: 'Deployer',
        description: 'Self-hosted deployment platform',
        start_url: App(),
        scope: '/',
        display: 'standalone',
        display_override: [
            'window-controls-overlay',
            'standalone',
            'minimal-ui',
        ],
        background_color: '#E8EBE6',
        theme_color: '#16201D',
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
            {
                src: '/icons/apple-touch-icon.png',
                sizes: '180x180',
                type: 'image/png',
            },
        ],
        shortcuts: [
            {
                name: 'Approvals',
                short_name: 'Approvals',
                description: 'Deployments waiting for a decision',
                url: Approvals(),
                icons: [
                    {
                        src: '/icons/icon-192x192.png',
                        sizes: '192x192',
                        type: 'image/png',
                    },
                ],
            },
            {
                name: 'AI assistant',
                short_name: 'Assistant',
                description: 'Evidence-backed suggestions for a failure',
                url: Assistant(),
                icons: [
                    {
                        src: '/icons/icon-192x192.png',
                        sizes: '192x192',
                        type: 'image/png',
                    },
                ],
            },
        ],
        categories: ['developer', 'productivity', 'utilities'],
    }
}
