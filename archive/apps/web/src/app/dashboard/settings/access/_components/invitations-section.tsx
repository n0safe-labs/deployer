'use client'

import { useState } from 'react'

import { Button } from '@n0safe-labs/ui/components/shadcn/button'

import { EmptyState } from '@/components/dashboard'
import { Time } from '@/components/dashboard/relative-time'
import { Status } from '@/components/dashboard/status/Status'
import {
    DataTableShell,
    type DataTableColumn,
} from '@/components/data-table/DataTableShell'
import { ConfirmDestructive } from '@/components/forms'
import {
    useInvitations,
    useRevokeInvitation,
    type Invitation,
} from '@/domains/invitation/hooks'
import { useManagedRoles } from '@/domains/roles/hooks'

import { roleLabel } from '../_utils/roles'

/**
 * The invitation ledger. The token appears only in the create response, so this
 * table never offers Copy; a pending row can only be revoked.
 */
export function InvitationsSection({
    canCreate,
    onInvite,
}: {
    canCreate: boolean
    onInvite: () => void
}) {
    const invitations = useInvitations()
    const rolesQuery = useManagedRoles()
    const revoke = useRevokeInvitation()
    const [target, setTarget] = useState<Invitation | null>(null)

    const rows = invitations.data?.data ?? []

    const columns: readonly DataTableColumn<Invitation>[] = [
        {
            id: 'email',
            header: 'Email',
            priority: 1,
            cell: (invitation) => (
                <span className="block max-w-64 truncate font-medium">
                    {invitation.email}
                </span>
            ),
        },
        {
            id: 'role',
            header: 'Role',
            priority: 2,
            cell: (invitation) => (
                <span>{roleLabel(rolesQuery.data?.data, invitation.role)}</span>
            ),
        },
        {
            id: 'issued',
            header: 'Issued',
            priority: 3,
            cell: (invitation) => <Time iso={invitation.createdAt} />,
        },
        {
            id: 'expires',
            header: 'Expires',
            priority: 4,
            cell: (invitation) => <Time iso={invitation.expiresAt} />,
        },
        {
            id: 'state',
            header: 'State',
            priority: 5,
            cell: (invitation) => (
                <Status model="invitation" value={invitation.status} />
            ),
        },
    ]

    return (
        <div className="space-y-3">
            <DataTableShell
                label="Invitations"
                caption="Invitations issued from this console, newest first. Tokens are never listed."
                rows={rows}
                columns={columns}
                rowKey={(invitation) => invitation.id}
                mobileFamily="A"
                isLoading={invitations.isPending}
                isFetching={invitations.isFetching && !invitations.isPending}
                error={invitations.error}
                onRetry={() => {
                    void invitations.refetch()
                }}
                empty={
                    <EmptyState
                        title="No invitations yet"
                        reason="An invitation creates an account once its link is opened and a password is set."
                        action={
                            canCreate
                                ? {
                                      label: 'Invite the first person',
                                      onClick: onInvite,
                                  }
                                : undefined
                        }
                    />
                }
                rowActions={(invitation) =>
                    invitation.status === 'pending' && canCreate ? (
                        <Button
                            size="sm"
                            variant="outline"
                            onClick={() => {
                                setTarget(invitation)
                            }}
                        >
                            Revoke
                        </Button>
                    ) : null
                }
            />

            <p className="text-muted-foreground text-xs">
                The token is shown once when the invitation is created. The
                ledger never repeats it.
            </p>

            {target === null ? null : (
                <ConfirmDestructive
                    open
                    level="consequence"
                    title="Revoke this invitation"
                    objectName={target.email}
                    confirmLabel="Revoke invitation"
                    consequence="The link stops working. No account is deleted, and the address may be invited again."
                    pending={revoke.isPending}
                    onOpenChange={(open) => {
                        if (!open) setTarget(null)
                    }}
                    onConfirm={async () => {
                        await revoke.mutateAsync({
                            params: { id: target.id },
                        })
                        setTarget(null)
                    }}
                />
            )}
        </div>
    )
}
