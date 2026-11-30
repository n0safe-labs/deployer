import React from 'react'

import type { LayoutProps } from '@nestjs-ssr/react'

import { SetupShell } from '@/views/components/setup-shell'

/**
 * Root layout for the `@nestjs-ssr/react` page system. The setup route opts out
 * of layouts (`layout: null`), so the page renders `SetupShell` itself; this file
 * stays for any future route that does use the layout chain, and shares the same
 * shell so the two never drift.
 */
export default function RootLayout({
    children,
}: LayoutProps<{ title?: string }>) {
    return <SetupShell>{children}</SetupShell>
}
