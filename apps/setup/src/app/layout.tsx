import './globals.css'
import { Barlow_Condensed, IBM_Plex_Mono, Public_Sans } from 'next/font/google'

import { cn } from '@deployer/ui/dashboard'

import { Providers } from '@/components/providers'

import type { Metadata, Viewport } from 'next'
import type { ReactNode } from 'react'

// Signage type, same as the dashboard: a narrow sans for headings and numerals, a calm one for
// text, a mono only for machine truth (hostnames, tokens, log lines).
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
    title: { default: 'Set up Deployer', template: '%s · Deployer setup' },
    description: 'First-run setup for a Deployer node',
    applicationName: 'Deployer setup',
    // A pre-auth page reached through a claim link: nothing here belongs in a search index.
    robots: { index: false, follow: false },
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
            <body
                // Browser extensions may add body classes (e.g. remail_body) before hydration;
                // the server layout doesn't own them. This suppresses only the body attribute
                // warning, not its subtree.
                suppressHydrationWarning
                className="bg-background text-foreground min-h-dvh antialiased"
            >
                <Providers>{children}</Providers>
            </body>
        </html>
    )
}
