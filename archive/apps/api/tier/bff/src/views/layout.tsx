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
        <div className="min-h-dvh bg-background text-foreground antialiased">
            <header className="border-b border-border bg-card/60">
                <div className="mx-auto flex max-w-4xl items-center justify-between gap-4 px-6 py-3">
                    <a
                        href="/manage/web-app"
                        className="flex items-center gap-2 text-sm font-semibold"
                    >
                        <svg
                            viewBox="0 0 512 512"
                            aria-hidden="true"
                            className="size-7 shrink-0"
                        >
                            <rect width="512" height="512" rx="112" fill="#16201D"/> <g transform="translate(141.948 121.000) scale(1.163793)"> <g fill="#F7F8F5"><rect x="0" y="0" width="48" height="232"/></g> <g stroke="#4FA596"><path d="M48,24 H108 A64,64 0 0 1 172,88 V144 A64,64 0 0 1 108,208 H48" fill="none" strokeWidth="48" strokeLinecap="butt"/></g> </g>
                        </svg>
                        <span>Deployer Platform</span>
                    </a>
                    <span className="text-xs text-muted-foreground">
                        API-served console
                    </span>
                </div>
            </header>
            <main className="mx-auto max-w-4xl px-6 py-8">{children}</main>
        </div>
    )
}
