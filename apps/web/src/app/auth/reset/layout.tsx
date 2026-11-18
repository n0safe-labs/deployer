import { pageMetadata } from '@/lib/page-metadata'

import type { ReactNode } from 'react'

export const metadata = pageMetadata(
    'Reset password',
    'Request a reset link or set a new password for this Deployer account'
)

export default function AuthResetLayout({ children }: { children: ReactNode }) {
    return children
}
