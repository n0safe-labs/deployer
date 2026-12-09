import './globals.css'
import { Barlow_Condensed, IBM_Plex_Mono, Public_Sans } from 'next/font/google'

import { Providers } from '@/components/providers'
import { siteUrl } from '@/lib/site-url'
import { cn } from '@/lib/utils'

import type { Metadata, Viewport } from 'next'
import type { ReactNode } from 'react'

// Signage type: a narrow sans for headings and numerals, a calm one for text,
// a mono only for machine truth (ids, hashes, commands).
const barlow = Barlow_Condensed({
    subsets: ['latin'],
    weight: ['500', '600', '700'],
    variable: '--font-barlow',
})
const publicSans = Public_Sans({
    subsets: ['latin'],
    variable: '--font-public',
})
const plexMono = IBM_Plex_Mono({
    subsets: ['latin'],
    weight: ['400', '500'],
    variable: '--font-plex-mono',
})

export const metadata: Metadata = {
    metadataBase: siteUrl(),
    title: { default: 'Deployer', template: '%s · Deployer' },
    description: 'Self-hosted deployment platform',
    applicationName: 'Deployer',
    openGraph: {
        type: 'website',
        siteName: 'Deployer',
        title: 'Deployer',
        description: 'Self-hosted deployment platform',
    },
    twitter: {
        card: 'summary_large_image',
        title: 'Deployer',
        description: 'Self-hosted deployment platform',
    },
    formatDetection: { telephone: false, address: false, email: false },
}

export const viewport: Viewport = {
    width: 'device-width',
    initialScale: 1,
    viewportFit: 'cover',
}

export default function RootLayout({ children }: { children: ReactNode }) {
    return (
        <html
            lang="en"
            suppressHydrationWarning
            className={cn(
                barlow.variable,
                publicSans.variable,
                plexMono.variable
            )}
        >
            <body className="bg-background text-foreground min-h-dvh antialiased">
                <Providers>{children}</Providers>
            </body>
        </html>
    )
}
