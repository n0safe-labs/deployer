import { pageMetadata } from '@/lib/page-metadata'

import type { ReactNode } from 'react'

// Title lives in a SERVER layout: the page is a client component, and Next.js
// forbids a `metadata` export from a `'use client'` file.
export const metadata = pageMetadata(
    'Sign in',
    'Use your account to manage the projects, services and nodes on this server'
)

export default function AuthSigninLayout({ children }: { children: ReactNode }) {
    return children
}
