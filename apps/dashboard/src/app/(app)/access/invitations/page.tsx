'use client'

import { useState } from 'react'

import {
    useAccessCapabilities,
    useInvitations,
    useRevokeInvitation,
} from '@/domains/access/hooks'

import {
    Button,
    ConfirmDialog,
    DataTable,
    EmptyState,
    NotChecked,
    ReadError,
    StatusMark,
    Time,
} from '@deployer/ui/dashboard'

import { InviteSheet } from '../_components/invite-sheet'

import type { AccessInvitation } from '@deployer/bff-contracts'

const STATE: Record<
    AccessInvitation['status'],
    { tone: 'live' | 'motion' | 'fault' | 'idle'; word: string }
> = {
    pending: { tone: 'motion', word: 'Pending' },
    used: { tone: 'live', word: 'Accepted' },
    expired: { tone: 'idle', word: 'Expired' },
    revoked: { tone: 'idle', word: 'Revoked' },
}

export default function InvitationsPage() {
    const query = useInvitations()
    const caps = useAccessCapabilities()
    const [inviting, setInviting] = useState(false)
    const [target, setTarget] = useState<AccessInvitation | null>(null)
    const revoke = useRevokeInvitation(() => setTarget(null))
    const data = query.data
    const canInvite = caps.can('user:create')

    const inviteButton = canInvite ? (
        <Button variant="primary" onClick={() => setInviting(true)}>
            Invite a person
        </Button>
    ) : undefined

    return (
        <>
            {data && data.notChecked.length > 0 ? (
                <NotChecked
                    sources={data.notChecked}
                    onRetry={() => void query.refetch()}
                />
            ) : null}
            <DataTable
                caption="Invitations"
                rows={data?.items ?? []}
                getRowId={(row) => row.id}
                minWidth={680}
                columns={[
                    { id: 'email', header: 'Email', primary: true, cell: (row) => row.email },
                    { id: 'role', header: 'Role', cell: (row) => row.roleLabel },
                    {
                        id: 'state',
                        header: 'State',
                        cell: (row) => (
                            <StatusMark
                                tone={STATE[row.status].tone}
                                word={STATE[row.status].word}
                            />
                        ),
                    },
                    {
                        id: 'issued',
                        header: 'Issued',
                        align: 'end',
                        hideBelow: 'sm',
                        cell: (row) => <Time value={row.createdAt} />,
                    },
                    {
                        id: 'expires',
                        header: 'Expires',
                        align: 'end',
                        hideBelow: 'md',
                        cell: (row) => <Time value={row.expiresAt} />,
                    },
                ]}
                toolbar={
                    <div className="flex flex-wrap items-center justify-between gap-3">
                        <p className="text-muted-foreground">
                            The link is shown once when you create an invitation; this list
                            never repeats it.
                        </p>
                        {inviteButton}
                    </div>
                }
                loading={query.isPending}
                error={
                    query.isError && !data ? (
                        <ReadError
                            what="the invitations"
                            onRetry={() => void query.refetch()}
                        />
                    ) : undefined
                }
                empty={
                    <EmptyState
                        title="No invitations yet"
                        hint="An invitation creates an account once its link is opened and a password is set."
                        action={inviteButton}
                    />
                }
                rowActions={(row) =>
                    row.status === 'pending' && canInvite
                        ? [
                              {
                                  label: 'Revoke invitation',
                                  tone: 'danger',
                                  onSelect: () => setTarget(row),
                              },
                          ]
                        : []
                }
                rowActionsLabel={(row) => `Actions for the invitation to ${row.email}`}
            />
            <InviteSheet open={inviting} onClose={() => setInviting(false)} />
            <ConfirmDialog
                open={target !== null}
                onOpenChange={(open) => {
                    if (!open) setTarget(null)
                }}
                title={`Revoke the invitation to ${target?.email ?? ''}?`}
                consequence="The link stops working. No account is deleted and the address can be invited again."
                confirmLabel="Revoke invitation"
                pending={revoke.pending}
                onConfirm={() =>
                    target === null
                        ? undefined
                        : revoke.mutateAsync({ params: { id: target.id } })
                }
            />
        </>
    )
}
