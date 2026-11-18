// import { Monitoring } from 'react-scan/monitoring/next'
import '@n0safe-labs/ui/styles/globals.css'
import './theme.css'
// Configure server auth for declarative routing SessionPage wrappers
// This must be imported before any SessionPage is used
import '@/routes/configure-auth'
import { Geist, Space_Grotesk, JetBrains_Mono } from 'next/font/google'
import Script from 'next/script'
import { type JSX } from 'react'

import { Toaster } from '@n0safe-labs/ui/components/shadcn/sonner'
import ThemeProvider from '@n0safe-labs/ui/components/theme-provider'
import { cn } from '@n0safe-labs/ui/lib/utils'

import { CONTRAST_BOOT_SCRIPT } from '@/components/a11y/contrast-boot'
import { TanStackDevTools } from '@/components/devtools/TanStackDevTools'
import { PostSetupHints } from '@/components/setup/post-setup-hints'
import AuthProviders from '@/utils/providers/AuthProviders/index'
import { NuqsAdapter } from '@/utils/providers/NuqsProvider'
import ReactQueryProviders from '@/utils/providers/ReactQueryProviders'

import type { Metadata, Viewport } from 'next'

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
    applicationName: 'Deployer',
    // Installed to the home screen, the console is chrome-less: this is the
    // standalone title, not a bookmark name.
    appleWebApp: {
        capable: true,
        title: 'Deployer',
        statusBarStyle: 'black-translucent',
    },
    icons: {
        icon: [{ url: '/icons/icon-192x192.png', sizes: '192x192' }],
        apple: [{ url: '/icons/apple-touch-icon.png', sizes: '180x180' }],
    },
    // iOS otherwise turns ids, ports and build dates into blue tel:/mailto:
    // links on touch — every number in this console is machine truth.
    formatDetection: {
        telephone: false,
        address: false,
        email: false,
        date: false,
    },
}

/**
 * The viewport contract for the phone shell (wave-4/39, wave-3/10).
 *
 * `viewportFit: 'cover'` is what makes `env(safe-area-inset-*)` non-zero, so the
 * sticky header and sheet footers can clear the notch and the home indicator.
 * `interactiveWidget: 'resizes-content'` is the only mode where the software
 * keyboard shrinks the page instead of sliding over it, so a save button in a
 * sheet footer stays visible above the keyboard.
 *
 * Zoom is not capped: pinching is how a 320 px phone reads an id.
 */
export const viewport: Viewport = {
    width: 'device-width',
    initialScale: 1,
    viewportFit: 'cover',
    interactiveWidget: 'resizes-content',
    themeColor: [
        { media: '(prefers-color-scheme: light)', color: '#f3f1f7' },
        { media: '(prefers-color-scheme: dark)', color: '#07060d' },
    ],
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
                {/* High contrast is an attribute, not a class: it runs before
                    paint so a returning high-contrast user never sees the
                    normal frame first (components/a11y/contrast-boot.ts). */}
                <Script id="contrast-boot" strategy="beforeInteractive">
                    {CONTRAST_BOOT_SCRIPT}
                </Script>
                {/* The manifest is `/manifest.webmanifest`, emitted from
                    `app/manifest.ts` and linked by Next automatically. */}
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
                    // The document scrolls, not an inner h-dvh pane: on a phone
                    // the URL bar can then collapse and pull-to-refresh works
                    // (wave-4/39 §2.1). `w-dvw` drew a phantom 15 px scrollbar.
                    'bg-background flex min-h-dvh w-full flex-col font-sans antialiased'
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
