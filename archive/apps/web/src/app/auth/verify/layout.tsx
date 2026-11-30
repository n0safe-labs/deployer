import { pageMetadata } from '@/lib/page-metadata'

import type { ReactNode } from 'react'

// Title lives in a SERVER layout: the page is a client component, and Next.js
// forbids a `metadata` export from a `'use client'` file.
export const metadata = pageMetadata(
    'Verify email',
    'Confirm that this address belongs to your account'
)

export default function AuthVerifyLayout({ children }: { children: ReactNode }) {
    return children
}
