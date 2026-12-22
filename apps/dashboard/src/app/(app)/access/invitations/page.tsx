'use client'

import { useMemo, useState } from 'react'

import type { AccessInvitation } from '@deployer/bff-contracts'
import {
    Badge,
    Button,
    ConfirmDialog,
    DataTable,
    EmptyState,
    KeyValueList,
    NotChecked,
    ReadError,
    SearchInput,
    SegmentedControl,
    Sheet,
    SheetClose,
    SheetContent,
    StatusMark,
    Time,
    type SortState,
} from '@deployer/ui/dashboard'

import {
    useAccessCapabilities,
    useInvitations,
    useResendInvitation,
    useRevokeInvitation,
} from '@/domains/access/hooks'
import { ACCESS_SECURITY_COPY } from '@/domains/access/models/security-actions-copy'
import {
    LIST_WINDOW_SIZE,
    listWindow,
} from '@/domains/access/models/list-window'
import { LIST_WINDOW_COPY } from '@/domains/access/models/list-window-copy'
import { daysUntil } from '@/domains/access-extras/model'
import { param } from '@/lib/url-state/search-params/search-params'
import { useUrlState } from '@/lib/url-state/use-search-param'

import { InviteSheet } from '../_components/invite-sheet'
import { SecretDialog } from '../_components/secret-dialog'
import { StepUpNotice } from '../_components/step-up'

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

/** The delivery fact as a word; `null` means no result was recorded, never "not sent". */
function deliveryWords(row: AccessInvitation): string {
    if (row.emailDelivered === true) return 'Sent'
    if (row.emailDelivered === false) return 'Not delivered'
    return 'Not recorded'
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
    const [resendTarget, setResendTarget] = useState<AccessInvitation | null>(
        null
    )
    const [resent, setResent] = useState<{
        url: string
        email: string
        emailDelivered: boolean
        emailReason: string | null
    } | null>(null)
    const [details, setDetails] = useState<AccessInvitation | null>(null)
    const [limit, setLimit] = useState(LIST_WINDOW_SIZE)
    const revoke = useRevokeInvitation(() => {
        setTarget(null)
    })
    const resend = useResendInvitation((issued) => {
        setResent({
            url: `${window.location.origin}/invite/${encodeURIComponent(issued.token)}`,
            email: issued.invitation.email,
            emailDelivered: issued.emailDelivered,
            emailReason: issued.emailReason,
        })
        setResendTarget(null)
    })
    const resentDescription =
        resent === null
            ? ''
            : resent.emailDelivered
              ? ACCESS_SECURITY_COPY.resentMailDelivered(resent.email)
              : ACCESS_SECURITY_COPY.resentMailFailed(resent.emailReason)
    const data = query.data
    const canInvite = caps.can('user:create')
    const now = new Date()

    const allRows = useMemo(() => {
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
    const view = listWindow(allRows, limit)
    const rows = view.rows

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
            <StepUpNotice quiet />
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
                minWidth={900}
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
                        id: 'invitedBy',
                        header: 'Invited by',
                        hideBelow: 'lg',
                        cell: (row) => row.invitedBy ?? 'Not recorded',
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
                        id: 'delivery',
                        header: 'Delivery',
                        hideBelow: 'md',
                        cell: (row) => deliveryWords(row),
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
                        cell: (row) => {
                            const days =
                                row.status === 'pending'
                                    ? daysUntil(row.expiresAt, now)
                                    : null
                            const soon = days !== null && days <= 1
                            return (
                                <span className="flex flex-wrap items-center justify-end gap-2">
                                    {soon ? <Badge>Expiring soon</Badge> : null}
                                    <Time value={row.expiresAt} />
                                </span>
                            )
                        },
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
                        <div className="flex flex-wrap items-center justify-between gap-3 px-4 py-3">
                            <p className="text-muted-foreground text-sm">
                                Showing{' '}
                                {rows.length === total
                                    ? `all ${String(total)}`
                                    : `${String(rows.length)} of ${String(total)}`}{' '}
                                invitations. This read is not paginated; the
                                link is shown once when you create an
                                invitation.
                            </p>
                            {view.hasMore ? (
                                <Button
                                    size="sm"
                                    variant="secondary"
                                    onClick={() => {
                                        setLimit(view.nextLimit)
                                    }}
                                >
                                    {LIST_WINDOW_COPY.showMore}
                                </Button>
                            ) : null}
                        </div>
                    ) : undefined
                }
                rowActions={(row) => [
                    {
                        label: 'View details',
                        onSelect: () => {
                            setDetails(row)
                        },
                    },
                    ...(row.status === 'pending' || row.status === 'expired'
                        ? canInvite
                            ? [
                                  {
                                      label: ACCESS_SECURITY_COPY.resendInvitation,
                                      onSelect: () => {
                                          setResendTarget(row)
                                      },
                                  },
                              ]
                            : []
                        : []),
                    ...(row.status === 'pending' && canInvite
                        ? [
                              {
                                  label: 'Revoke invitation',
                                  tone: 'danger' as const,
                                  separatorBefore: true,
                                  onSelect: () => {
                                      setTarget(row)
                                  },
                              },
                          ]
                        : []),
                ]}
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
            <ConfirmDialog
                open={resendTarget !== null}
                onOpenChange={(open) => {
                    if (!open) setResendTarget(null)
                }}
                title={ACCESS_SECURITY_COPY.resendConfirmTitle}
                consequence={ACCESS_SECURITY_COPY.resendConfirmConsequence}
                confirmLabel={ACCESS_SECURITY_COPY.resendConfirm}
                destructive={false}
                pending={resend.pending}
                onConfirm={() =>
                    resendTarget === null
                        ? undefined
                        : resend.mutateAsync({
                              params: { id: resendTarget.id },
                          })
                }
            />
            <SecretDialog
                open={resent !== null}
                onClose={() => {
                    setResent(null)
                }}
                title={ACCESS_SECURITY_COPY.resentTitle}
                description={resentDescription}
                label={ACCESS_SECURITY_COPY.resentLabel}
                value={resent?.url ?? ''}
            />
            <Sheet
                open={details !== null}
                onOpenChange={(next) => {
                    if (!next) setDetails(null)
                }}
            >
                <SheetContent
                    title={
                        details === null
                            ? 'Invitation'
                            : `Invitation to ${details.email}`
                    }
                    description="Who issued it, when it stops working and how it ended."
                    size="lg"
                    footer={
                        <SheetClose asChild>
                            <Button>Close</Button>
                        </SheetClose>
                    }
                >
                    {details === null ? null : (
                        <KeyValueList
                            items={[
                                {
                                    label: 'Email',
                                    value: details.email,
                                },
                                {
                                    label: 'Role',
                                    value: details.roleLabel,
                                },
                                {
                                    label: 'State',
                                    value: (
                                        <StatusMark
                                            tone={STATE[details.status].tone}
                                            word={STATE[details.status].word}
                                        />
                                    ),
                                },
                                {
                                    label: 'Invited by',
                                    value: details.invitedBy ?? 'Not recorded',
                                },
                                {
                                    label: 'Email delivery',
                                    value: deliveryWords(details),
                                },
                                {
                                    label: 'Issued',
                                    value: (
                                        <Time
                                            value={details.createdAt}
                                            mode="absolute"
                                        />
                                    ),
                                },
                                {
                                    label: 'Expires',
                                    value: (
                                        <Time
                                            value={details.expiresAt}
                                            mode="absolute"
                                        />
                                    ),
                                },
                                {
                                    label: 'Accepted',
                                    value:
                                        details.usedAt === null ? (
                                            'Not used'
                                        ) : (
                                            <Time
                                                value={details.usedAt}
                                                mode="absolute"
                                            />
                                        ),
                                },
                                {
                                    label: 'Revoked',
                                    value:
                                        details.revokedAt === null ? (
                                            'Not revoked'
                                        ) : (
                                            <Time
                                                value={details.revokedAt}
                                                mode="absolute"
                                            />
                                        ),
                                },
                            ]}
                        />
                    )}
                </SheetContent>
            </Sheet>
        </>
    )
}
