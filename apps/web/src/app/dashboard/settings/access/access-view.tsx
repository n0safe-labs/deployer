'use client'

import { useState } from 'react'

import { Button } from '@n0safe-labs/ui/components/shadcn/button'

import { EmptyState, PageFrame } from '@/components/dashboard'
import { useInvitations } from '@/domains/invitation/hooks'
import { useManagedRoles } from '@/domains/roles/hooks'
import { useUserCount } from '@/domains/user/hooks'
import { useCan } from '@/lib/access/permissions'
import { formatNumber } from '@/lib/format'
import { useListQuery } from '@/lib/query'
import { AuthDashboardSettings } from '@/routes'

import { AccessLenses } from './_components/access-lenses'
import { InvitationsSection } from './_components/invitations-section'
import { InviteSheet } from './_components/invite-sheet'
import { PeopleSection } from './_components/people-section'
import { ReviewSection } from './_components/review-section'
import {
    accessQuerySchema,
    accessView,
} from './_utils/access-query'

function AccessContent() {
    const query = useListQuery(accessQuerySchema, { mode: 'ledger' })
    const view = accessView(query.params.view)
    const canCreate = useCan('user:create')
    const canRoleRead = useCan('role:read')
    const [inviteOpen, setInviteOpen] = useState(false)

    const accounts = useUserCount()
    const suspended = useUserCount({ banned: true })
    const invitations = useInvitations()
    const roles = useManagedRoles({ enabled: canRoleRead })

    const pendingInvitations = invitations.data?.data.filter(
        (invitation) => invitation.status === 'pending'
    ).length
    const roleCount = roles.data?.data.filter(
        (role) => role.scope === 'platform'
    ).length

    return (
        <PageFrame
            template="list"
            eyebrow="Settings · Access"
            title="Access"
            description={
                accounts.data === undefined
                    ? 'Who can sign in, the platform role each person holds, and the roles those answers come from. Sessions, passwords and account removal live on the person.'
                    : `${formatNumber(accounts.data.count)} accounts. Who can sign in, the platform role each person holds, and the roles those answers come from.`
            }
            actions={
                canCreate ? (
                    <Button
                        onClick={() => {
                            setInviteOpen(true)
                        }}
                    >
                        Invite person
                    </Button>
                ) : undefined
            }
        >
            <div className="space-y-4">
                <AccessLenses
                    view={view}
                    accounts={accounts.data?.count}
                    suspended={suspended.data?.count}
                    pendingInvitations={pendingInvitations}
                    roleCount={roleCount}
                    canRoleRead={canRoleRead}
                />

                {view === 'review' ? (
                    <ReviewSection accounts={accounts.data?.count} />
                ) : view === 'invitations' ? (
                    <InvitationsSection
                        canCreate={canCreate}
                        onInvite={() => {
                            setInviteOpen(true)
                        }}
                    />
                ) : (
                    <PeopleSection
                        query={query}
                        canCreate={canCreate}
                        onInvite={() => {
                            setInviteOpen(true)
                        }}
                    />
                )}
            </div>

            {inviteOpen ? (
                <InviteSheet
                    onClose={() => {
                        setInviteOpen(false)
                    }}
                />
            ) : null}
        </PageFrame>
    )
}

/**
 * Access — the people ledger, its review lens and the invitation ledger.
 *
 * `user:list` is the capability the list API checks, so the page opens exactly
 * when the read it shows would succeed. Role names are never a gate: a custom
 * role that holds the capability sees the same page.
 */
export function AccessView() {
    const canRead = useCan('user:list')

    if (!canRead) {
        return (
            <PageFrame
                template="list"
                eyebrow="Settings · Access"
                title="Access"
                description="Who can sign in, the platform role each person holds, and the roles those answers come from."
            >
                <EmptyState
                    variant="denied"
                    capability="user:list"
                    reason="Listing people is an account-administration read."
                    action={{
                        label: 'Back to settings',
                        href: AuthDashboardSettings(),
                    }}
                />
            </PageFrame>
        )
    }

    return <AccessContent />
}
