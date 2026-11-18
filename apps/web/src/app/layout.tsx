// import { Monitoring } from 'react-scan/monitoring/next'
import '@n0safe-labs/ui/styles/globals.css'
import './theme.css'
// Configure server auth for declarative routing SessionPage wrappers
// This must be imported before any SessionPage is used
import '@/routes/configure-auth'
import { Geist, Space_Grotesk, JetBrains_Mono } from 'next/font/google'
import Script from 'next/script'
import NextTopLoader from 'nextjs-toploader'
import { type JSX } from 'react'

import { Toaster } from '@n0safe-labs/ui/components/shadcn/sonner'
import ThemeProvider from '@n0safe-labs/ui/components/theme-provider'
import { cn } from '@n0safe-labs/ui/lib/utils'

import { TanStackDevTools } from '@/components/devtools/TanStackDevTools'
import { PostSetupHints } from '@/components/setup/post-setup-hints'
import AuthProviders from '@/utils/providers/AuthProviders/index'
import { NuqsAdapter } from '@/utils/providers/NuqsProvider'
import ReactQueryProviders from '@/utils/providers/ReactQueryProviders'

import type { Metadata } from 'next'

import { validateEnvSafe } from '#/env'

// Font stack — the fleet console's typographic identity:
//   - Geist (--font-sans): neutral UI body at high density.
//   - Space Grotesk (--font-display): display/numerals — industrial, technical.
//   - JetBrains Mono (--font-mono): all machine truth — ids, hashes, tasks, metrics.
const geist = Geist({ subsets: ['latin'], variable: '--font-sans' })
const spaceGrotesk = Space_Grotesk({
    subsets: ['latin'],
    variable: '--font-display',
})
const jetBrainsMono = JetBrains_Mono({
    subsets: ['latin'],
    variable: '--font-mono',
})

export const metadata: Metadata = {
    // Template: every route's own title becomes "<Page> · Deployer", so the
    // console reads consistently in tabs, history and bookmarks without each
    // page repeating the product name.
    title: {
        default: 'Deployer',
        template: '%s · Deployer',
    },
    description: 'Self-hosted deployment platform',
}

/**
 * Root Layout
 *
 * Provides global providers and configuration. Each route group handles its own
 * navigation and layout structure:
 *
 * - (app)/ - Public pages with MainNavigation
 * - (dashboard)/ - Dashboard pages with DashboardSidebar
 * - (auth)/ - Auth pages (login, etc.) - minimal layout
 * - auth/ - Auth API routes
 *
 * This separation ensures no layout flash when navigating between different sections.
 */
export default function RootLayout({
    children,
}: {
    children: React.ReactNode
}): JSX.Element {
    // Use safe validation to avoid build-time errors during prerendering
    // Environment variables may not be available during static generation
    const envResult = validateEnvSafe(process.env)
    const env = envResult.success ? envResult.data : null

    return (
        <html
            lang="en"
            // The CSS sets `scroll-behavior: smooth`; Next asks for this attribute
            // so a route transition can suppress it while the new page mounts,
            // instead of animating the scroll position across a navigation.
            data-scroll-behavior="smooth"
            // next-themes (ThemeProvider with attribute="class" + enableSystem)
            // applies the `dark` class and `color-scheme` style on the client
            // BEFORE hydration. Without suppressHydrationWarning, React logs a
            // hydration mismatch on every load ("A tree hydrated but some
            // attributes of the server rendered HTML didn't match...").
            suppressHydrationWarning
            className={cn(
                'font-sans',
                geist.variable,
                spaceGrotesk.variable,
                jetBrainsMono.variable
            )}
        >
            <head>
                <link rel="manifest" href="/site.webmanifest" />
                <meta name="theme-color" content="#000000" />
                <link
                    rel="apple-touch-icon"
                    href="/icons/apple-touch-icon.png"
                />
                {process.env.NODE_ENV === 'development' && env?.REACT_SCAN && (
                    <Script
                        src="https://unpkg.com/react-scan/dist/auto.global.js"
                        strategy="beforeInteractive"
                        async
                    />
                )}
            </head>
            <body
                className={cn(
                    geist.variable,
                    spaceGrotesk.variable,
                    jetBrainsMono.variable,
                    'bg-background flex h-dvh w-dvw flex-col font-sans antialiased'
                )}
            >
                {process.env.NODE_ENV === 'development' &&
                    env?.REACT_SCAN &&
                    env.REACT_SCAN_TOKEN && (
                        // <Monitoring
                        //     apiKey={env.REACT_SCAN_TOKEN} // Safe to expose publically
                        //     url="https://monitoring.react-scan.com/api/v1/ingest"
                        //     commit={env.REACT_SCAN_GIT_COMMIT_HASH} // optional but recommended
                        //     branch={env.REACT_SCAN_GIT_BRANCH} // optional but recommended
                        // />
                        <></>
                    )}
                <AuthProviders>
                    <ThemeProvider
                        attribute="class"
                        defaultTheme="system"
                        enableSystem
                        disableTransitionOnChange
                    >
                        <NextTopLoader />
                        {/* NuqsAdapter here is this app's own adapter
                            (`@/utils/providers/NuqsProvider`), not
                            `nuqs/adapters/next/app`. The stock adapter reads
                            `usePathname()` while rendering its provider, which
                            sits above every route boundary and made Next.js
                            report `CLIENT_HOOK_DYNAMIC` on each dynamic-param
                            route during prerender. The custom adapter drops
                            that one read; everything else (SSR query state,
                            shallow vs non-shallow updates, back/forward) is
                            unchanged. See the adapter file for the full
                            rationale. */}
                        <NuqsAdapter>
                            <ReactQueryProviders>
                                {children}
                                <Toaster
                                    richColors
                                    closeButton
                                    position="top-right"
                                />
                                <PostSetupHints />
                                {/* DevTools — self-gated to development (returns null in
                                    production unless showInProduction is passed). */}
                                <TanStackDevTools />
                            </ReactQueryProviders>
                        </NuqsAdapter>
                    </ThemeProvider>
                </AuthProviders>
            </body>
        </html>
    )
}
