import type { MetadataRoute } from 'next'

/**
 * The installable-console manifest.
 *
 * The app is private, but a manifest still matters when a deployment is opened from a
 * phone home screen: the icon, name and ink chrome are the same as the sign-in screen.
 */
export default function manifest(): MetadataRoute.Manifest {
    return {
        name: 'Deployer',
        short_name: 'Deployer',
        description: 'Self-hosted deployment platform',
        start_url: '/',
        scope: '/',
        display: 'standalone',
        background_color: '#f7f2ea',
        theme_color: '#12100e',
        icons: [
            {
                src: '/icon.svg',
                sizes: 'any',
                type: 'image/svg+xml',
                purpose: 'any',
            },
            {
                src: '/apple-icon.png',
                sizes: '180x180',
                type: 'image/png',
            },
            {
                src: '/favicon.ico',
                sizes: 'any',
                type: 'image/x-icon',
            },
        ],
    }
}
