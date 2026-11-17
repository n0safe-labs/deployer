import { pageMetadata } from '@/lib/page-metadata'

import type { ReactNode } from 'react'

// Title lives in a SERVER layout: the page is a client component, and Next.js
// forbids a `metadata` export from a `'use client'` file.
export const metadata = pageMetadata(
    'Reset password',
    'Choose a new password with the single-use link from your email'
)

export default function AuthResetPasswordLayout({
    children,
}: {
    children: ReactNode
}) {
    return children
}
