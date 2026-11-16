import { Suspense } from 'react'

import { AuthError } from '@/routes'

import { AuthErrorContent } from './auth-error-content'

import type { Metadata } from 'next'
/**
 * Auth Error Page (server component)
 *
 * The client inner reads useSearchParams() (URL data) which suspends during
 * prerendering. The Suspense boundary lives in this server component so the
 * route stays prerenderable — the error content streams in after the search
 * params resolve.
 */
function AuthErrorPage() {
    return (
        <Suspense
            fallback={
                <div className="flex min-h-[70vh] w-full items-center justify-center">
                    <p className="text-muted-foreground text-sm">Loading…</p>
                </div>
            }
        >
            <AuthErrorContent />
        </Suspense>
    )
}

export default AuthError.Route(AuthErrorPage)

export const metadata: Metadata = {
    title: 'Authentication error',
    description: 'There was a problem during authentication',
}
