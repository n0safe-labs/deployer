import React from 'react'

import type { LayoutProps } from '@nestjs-ssr/react'

/**
 * Root layout shared by every SSR page served from the API (the
 * `@nestjs-ssr/react` page system). Renders the same design language as the
 * web app via `@n0safe-labs/ui` + the shared Tailwind globals.
 */
export default function RootLayout({
    children,
}: LayoutProps<{ title?: string }>) {
    return (
        <div className="setup-chassis flex h-dvh flex-col overflow-hidden bg-background text-foreground antialiased">
            <header className="shrink-0 border-b border-border bg-card/60">
                <div className="mx-auto flex w-full max-w-5xl items-center justify-between gap-4 px-4 py-3 md:px-6">
                    <a
                        href="/manage/web-app"
                        className="flex items-center gap-2 text-sm font-semibold"
                    >
                        <span className="flex size-7 items-center justify-center rounded-md bg-primary text-primary-foreground text-xs">
                            ◆
                        </span>
                        <span>Deployer Platform</span>
                    </a>
                    <span className="text-muted-foreground font-mono text-[10px] tracking-[0.18em] uppercase">
                        First-run setup
                    </span>
                </div>
            </header>
            <main className="mx-auto flex min-h-0 w-full max-w-5xl flex-1 flex-col px-4 py-6 md:px-6 md:py-8">
                {children}
            </main>
        </div>
    )
}
