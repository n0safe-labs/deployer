import { pageMetadata } from '@/lib/page-metadata'

import type { ReactNode } from 'react'

// Title lives in a SERVER layout: the page is a client component, and Next.js
// forbids a `metadata` export from a `'use client'` file.
export const metadata = pageMetadata(
    'Forgot password',
    'Request a link that sets a new password on your account'
)

export default function AuthForgotPasswordLayout({
    children,
}: {
    children: ReactNode
}) {
    return children
}
