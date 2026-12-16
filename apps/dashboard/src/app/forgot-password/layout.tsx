import type { Metadata } from 'next'
import type { ReactNode } from 'react'

export const metadata: Metadata = {
    title: 'Reset your password',
    description: 'Request a password reset link for your Deployer account.',
    robots: { index: false, follow: false },
}

export default function ForgotPasswordLayout({
    children,
}: {
    children: ReactNode
}) {
    return children
}
