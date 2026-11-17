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
 * The auth pages render outside the dashboard shell, so this layout is the one
 * place they get a `<main>` landmark and a focusable skip target. Centering
 * stays with each card page (`flex-1` here gives it the full viewport height);
 * `/auth/me` is a tall console page and must not be vertically centered.
 */
export default function AuthLayout({ children }: { children: ReactNode }) {
    return (
        <main
            id="main-content"
            tabIndex={-1}
            className="flex min-h-dvh flex-1 flex-col"
        >
            {children}
        </main>
    )
}
