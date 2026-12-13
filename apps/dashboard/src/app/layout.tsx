import './globals.css'
import { DirProvider, dirForLocale } from '@deployer/ui/dashboard'
import { Barlow_Condensed, IBM_Plex_Mono, Public_Sans } from 'next/font/google'

import { Providers } from '@/components/providers/providers'
import { LocaleProvider } from '@/i18n/provider'
import { getRequestLocale } from '@/i18n/server'
import { siteUrl } from '@/lib/api/site-url'
import { cn } from '@/lib/style/utils'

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

/**
 * The root layout decides the request's locale once: the cookie the switcher wrote,
 * or the browser's `Accept-Language`, resolved by the same contract helper the BFF
 * uses. `<html lang>` and `LocaleProvider` therefore agree from the first byte, and
 * every server-rendered string can use the same translator.
 */
export default async function RootLayout({
    children,
}: {
    children: ReactNode
}) {
    const locale = await getRequestLocale()
    return (
        <html
            lang={locale}
            dir={dirForLocale(locale)}
            suppressHydrationWarning
            className={cn(
                barlow.variable,
                publicSans.variable,
                plexMono.variable
            )}
        >
            <body className="bg-background text-foreground min-h-dvh antialiased">
                <Providers>
                    <LocaleProvider locale={locale}>
                        <DirProvider locale={locale}>
                            {children}
                        </DirProvider>
                    </LocaleProvider>
                </Providers>
            </body>
        </html>
    )
}
