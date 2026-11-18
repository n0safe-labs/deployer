import { pageMetadata } from '@/lib/page-metadata'

import type { Metadata } from 'next'
import type { ReactNode } from 'react'

// Titles live in a SERVER layout: the auth pages are client components, and
// Next.js forbids a `metadata` export from a `'use client'` file.
export const metadata: Metadata = pageMetadata(
    'Authentication',
    'Sign in to this Deployer server'
)

/**
 * The auth pages render outside the console shell, so this layout is the one
 * place they get a `<main>` landmark and a focusable skip target. Width,
 * alignment and the strip belong to `AuthDoor`; this element owns no layout of
 * its own beyond painting the chassis.
 */
export default function AuthLayout({ children }: { children: ReactNode }) {
    return (
        <main
            id="main-content"
            tabIndex={-1}
            className="bg-background flex min-h-dvh flex-col"
        >
            {children}
        </main>
    )
}
