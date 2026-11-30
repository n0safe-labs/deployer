'use client'

import { cn } from '@/lib/utils'
import { AuthDashboardSettingsAccess, AuthDashboardSettingsAccessRoles } from '@/routes'

import type { AccessView } from '../_utils/access-query'
import type { ReactNode } from 'react'

const TAB_CLASS = cn(
    '-mb-px inline-flex items-center gap-2 border-b-2 px-3 py-2 text-sm whitespace-nowrap',
    'transition-colors'
)
const ACTIVE_CLASS = 'border-primary text-foreground font-medium'
const IDLE_CLASS = 'text-muted-foreground hover:text-foreground border-transparent'

function Count({ value }: { value: number | undefined }) {
    return (
        <span className="text-muted-foreground text-xs tabular-nums">
            {value === undefined ? '—' : String(value)}
        </span>
    )
}

function LensLink({
    view,
    active,
    children,
}: {
    view: AccessView
    active: boolean
    children: ReactNode
}) {
    return (
        <AuthDashboardSettingsAccess.Link
            search={{ view }}
            aria-current={active ? 'page' : undefined}
            className={cn(TAB_CLASS, active ? ACTIVE_CLASS : IDLE_CLASS)}
        >
            {children}
        </AuthDashboardSettingsAccess.Link>
    )
}

/**
 * The four lenses of the access area: three `?view=` states and the roles
 * route. Counts are server facts (or the whole un-paged invitation/role lists);
 * an unreadable count prints `—`, never `0`.
 */
export function AccessLenses({
    view,
    accounts,
    suspended,
    pendingInvitations,
    roleCount,
    canRoleRead,
}: {
    view: AccessView
    accounts: number | undefined
    suspended: number | undefined
    pendingInvitations: number | undefined
    roleCount: number | undefined
    canRoleRead: boolean
}) {
    return (
        <nav
            aria-label="Access views"
            className="flex gap-1 overflow-x-auto border-b"
        >
            <LensLink view="people" active={view === 'people'}>
                People <Count value={accounts} />
            </LensLink>
            <LensLink view="review" active={view === 'review'}>
                Review <Count value={suspended} />
            </LensLink>
            <LensLink view="invitations" active={view === 'invitations'}>
                Invitations <Count value={pendingInvitations} />
            </LensLink>
            {canRoleRead ? (
                <AuthDashboardSettingsAccessRoles.Link
                    className={cn(TAB_CLASS, IDLE_CLASS)}
                >
                    Roles <Count value={roleCount} />
                </AuthDashboardSettingsAccessRoles.Link>
            ) : null}
        </nav>
    )
}
