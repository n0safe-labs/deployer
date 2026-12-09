import type { Metadata } from 'next'
import type { ReactNode } from 'react'

/**
 * Sign-in is public but not content: it belongs to no search index, and a shared link
 * should still show the product rather than a bare URL.
 */
export const metadata: Metadata = {
    title: 'Sign in',
    description:
        'Sign in to the Deployer console with your account, a passkey or an identity provider.',
    robots: { index: false, follow: false },
    openGraph: {
        title: 'Sign in to Deployer',
        description: 'Ship it. Watch it land.',
        type: 'website',
    },
}

export default function SignInLayout({ children }: { children: ReactNode }) {
    return children
}
