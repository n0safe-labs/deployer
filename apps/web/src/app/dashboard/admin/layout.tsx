import { ShieldAlert } from 'lucide-react'

import {
    Alert,
    AlertDescription,
    AlertTitle,
} from '@n0safe-labs/ui/components/shadcn/alert'

import { RequirePlatformRole } from '@/components/auth/RequirePlatformRole'
import { FeatureErrorBoundary } from '@/components/error'

import type { Metadata } from 'next'
import type { ReactNode } from 'react'

/**
 * Admin Panel Layout with Error Boundaries
 *
 * Wraps admin-specific routes with FeatureErrorBoundary to provide
 * granular error handling for admin operations. Admin errors are logged
 * with feature context for better debugging.
 *
 * Only `/dashboard/admin/providers/**` remains here (shown as Settings →
 * Integrations). Its URLs are kept because GitHub/GitLab callback URLs are
 * registered with the providers; everything else moved under `/dashboard/settings`.
 *
 * The nav hides this section from non-admins; the guard below is what stops a
 * direct URL. The API refuses the provider writes independently, so this is UX,
 * not the security boundary.
 */
// Metadata lives in the layout: the admin pages are client components, and
// `metadata` cannot be exported from a `'use client'` file.
export const metadata: Metadata = {
    title: 'Integrations',
    description: 'Git hosts, registries and DNS providers',
}

export default function AdminLayout({ children }: { children: ReactNode }) {
    return (
        <FeatureErrorBoundary
            feature="AdminPanel"
            metadata={{ section: 'admin' }}
        >
            <RequirePlatformRole
                roles={['admin', 'superAdmin']}
                fallback={
                    <Alert>
                        <ShieldAlert className="size-4" />
                        <AlertTitle>Administrators only</AlertTitle>
                        <AlertDescription>
                            Integrations connect Git hosts, registries and DNS
                            providers for the whole platform. Only platform
                            administrators can open this page.
                        </AlertDescription>
                    </Alert>
                }
            >
                <div className="space-y-6">{children}</div>
            </RequirePlatformRole>
        </FeatureErrorBoundary>
    )
}
