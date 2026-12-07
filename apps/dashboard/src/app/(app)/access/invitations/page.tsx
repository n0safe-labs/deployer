'use client'

import { useMemo, useState } from 'react'

import type { AccessInvitation } from '@deployer/bff-contracts'
import {
    Button,
    ConfirmDialog,
    DataTable,
    EmptyState,
    NotChecked,
    ReadError,
    SearchInput,
    SegmentedControl,
    StatusMark,
    Time,
    type SortState,
} from '@deployer/ui/dashboard'

import {
    useAccessCapabilities,
    useInvitations,
    useRevokeInvitation,
} from '@/domains/access/hooks'
import { param } from '@/lib/url-state'
import { useUrlState } from '@/lib/use-url-state'

import { InviteSheet } from '../_components/invite-sheet'

const STATUSES = ['all', 'pending', 'used', 'expired', 'revoked'] as const

const STATE: Record<
    AccessInvitation['status'],
    { tone: 'live' | 'motion' | 'fault' | 'idle'; word: string }
> = {
    pending: { tone: 'motion', word: 'Pending' },
    used: { tone: 'live', word: 'Accepted' },
    expired: { tone: 'idle', word: 'Expired' },
    revoked: { tone: 'idle', word: 'Revoked' },
}

const STATE_FILTER_LABEL: Record<(typeof STATUSES)[number], string> = {
    all: 'All',
    pending: 'Pending',
    used: 'Accepted',
    expired: 'Expired',
    revoked: 'Revoked',
}

const LIST = {
    q: param.string(),
    status: param.oneOf(STATUSES, 'all'),
    sort: param.sort({ id: 'createdAt', direction: 'desc' }),
}

function sortInvitations(
    rows: readonly AccessInvitation[],
    sort: SortState | null
): AccessInvitation[] {
    if (sort === null) return [...rows]
    const factor = sort.direction === 'asc' ? 1 : -1
    return [...rows].sort((a, b) => {
        switch (sort.id) {
            case 'role':
                return a.roleLabel.localeCompare(b.roleLabel) * factor
            case 'state':
                return (
                    STATE[a.status].word.localeCompare(STATE[b.status].word) *
                    factor
                )
            case 'expires':
                return a.expiresAt.localeCompare(b.expiresAt) * factor
            case 'issued':
                return a.createdAt.localeCompare(b.createdAt) * factor
            case 'email':
                return a.email.localeCompare(b.email) * factor
            default:
                return a.createdAt.localeCompare(b.createdAt) * factor
        }
    })
}

export default function InvitationsPage() {
    const { state, set } = useUrlState(LIST)
    const query = useInvitations()
    const caps = useAccessCapabilities()
    const [inviting, setInviting] = useState(false)
    const [target, setTarget] = useState<AccessInvitation | null>(null)
    const revoke = useRevokeInvitation(() => {
        setTarget(null)
    })
    const data = query.data
    const canInvite = caps.can('user:create')

    const rows = useMemo(() => {
        const needle = state.q.trim().toLowerCase()
        const filtered = (data?.items ?? []).filter(
            (row) =>
                (state.status === 'all' || row.status === state.status) &&
                (needle === '' ||
                    row.email.toLowerCase().includes(needle) ||
                    row.roleLabel.toLowerCase().includes(needle) ||
                    row.role.toLowerCase().includes(needle))
        )
        return sortInvitations(filtered, state.sort)
    }, [data, state.q, state.status, state.sort])

    const total = data?.items.length ?? 0
    const filtering = state.q.trim() !== '' || state.status !== 'all'

    const inviteButton = canInvite ? (
        <Button
            variant="primary"
            onClick={() => {
                setInviting(true)
            }}
        >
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
                rows={rows}
                getRowId={(row) => row.id}
                minWidth={680}
                columns={[
                    {
                        id: 'email',
                        header: 'Email',
                        primary: true,
                        sortable: true,
                        cell: (row) => row.email,
                    },
                    {
                        id: 'role',
                        header: 'Role',
                        sortable: true,
                        cell: (row) => row.roleLabel,
                    },
                    {
                        id: 'state',
                        header: 'State',
                        sortable: true,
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
                        sortable: true,
                        hideBelow: 'sm',
                        cell: (row) => <Time value={row.createdAt} />,
                    },
                    {
                        id: 'expires',
                        header: 'Expires',
                        align: 'end',
                        sortable: true,
                        hideBelow: 'md',
                        cell: (row) => <Time value={row.expiresAt} />,
                    },
                ]}
                sort={state.sort}
                onSortChange={(sort) => {
                    set({ sort })
                }}
                toolbar={
                    <div className="flex flex-wrap items-center gap-3">
                        <SearchInput
                            className="max-w-xs"
                            aria-label="Search invitations"
                            placeholder="Search email or role"
                            value={state.q}
                            onValueChange={(q) => {
                                set({ q })
                            }}
                            debounceMs={250}
                        />
                        <SegmentedControl
                            aria-label="Invitation state"
                            value={state.status}
                            onValueChange={(status) => {
                                set({
                                    status: status as (typeof STATUSES)[number],
                                })
                            }}
                            options={STATUSES.map((status) => ({
                                value: status,
                                label: STATE_FILTER_LABEL[status],
                            }))}
                        />
                        {inviteButton ? (
                            <div className="ml-auto">{inviteButton}</div>
                        ) : null}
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
                    filtering && total > 0 ? (
                        <EmptyState
                            title="No invitation matches"
                            hint="Change the search or the state filter to see the rest of the list."
                            action={
                                <Button
                                    variant="secondary"
                                    onClick={() => {
                                        set({ q: '', status: 'all' })
                                    }}
                                >
                                    Clear filters
                                </Button>
                            }
                        />
                    ) : (
                        <EmptyState
                            title="No invitations yet"
                            hint="An invitation creates an account once its link is opened and a password is set."
                            action={inviteButton}
                        />
                    )
                }
                footer={
                    total > 0 ? (
                        <p className="text-muted-foreground px-4 py-3 text-sm">
                            Showing{' '}
                            {rows.length === total
                                ? `all ${String(total)}`
                                : `${String(rows.length)} of ${String(total)}`}{' '}
                            invitations. This read is not paginated; the link is
                            shown once when you create an invitation.
                        </p>
                    ) : undefined
                }
                rowActions={(row) =>
                    row.status === 'pending' && canInvite
                        ? [
                              {
                                  label: 'Revoke invitation',
                                  tone: 'danger',
                                  onSelect: () => {
                                      setTarget(row)
                                  },
                              },
                          ]
                        : []
                }
                rowActionsLabel={(row) =>
                    `Actions for the invitation to ${row.email}`
                }
            />
            <InviteSheet
                open={inviting}
                onClose={() => {
                    setInviting(false)
                }}
            />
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
