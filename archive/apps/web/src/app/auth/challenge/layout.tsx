import { pageMetadata } from '@/lib/page-metadata'

import type { ReactNode } from 'react'

export const metadata = pageMetadata(
    'Two-factor authentication',
    'Prove the second factor for this account'
)

export default function AuthChallengeLayout({
    children,
}: {
    children: ReactNode
}) {
    return children
}
