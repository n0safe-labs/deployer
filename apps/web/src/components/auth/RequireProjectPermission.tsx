'use client'

import { ShieldAlert } from 'lucide-react'

import {
    Alert,
    AlertDescription,
} from '@n0safe-labs/ui/components/shadcn/alert'
import type { Permission } from '@deployer/auth/authz'

import { useProjectCan } from '@/lib/access/project-permissions'

import type { ReactNode } from 'react'

/**
 * The project-scoped counterpart of `RequirePlatformRole`: renders `children`
 * only when the caller holds `permission` on `projectId`.
 *
 * The check runs through the shared capability catalog (`useProjectCan`), so a
 * role name is never restated here. The API is still the boundary.
 */
export function RequireProjectPermission({
    projectId,
    permission,
    fallback = null,
    children,
}: {
    projectId: string
    permission: Permission
    fallback?: ReactNode
    children: ReactNode
}) {
    return useProjectCan(projectId, permission) ? (
        <>{children}</>
    ) : (
        <>{fallback}</>
    )
}

/** "You are a viewer" note for read-only project pages. */
export function ProjectViewerNote({ className }: { className?: string }) {
    return (
        <Alert className={className}>
            <ShieldAlert aria-hidden className="size-4" />
            <AlertDescription>
                You are a viewer on this project. Deploy, rollback, delete, exec
                and shell actions are hidden; ask a project owner for a write
                role if you need them.
            </AlertDescription>
        </Alert>
    )
}
