'use client'

import { UserPlus } from 'lucide-react'
import { useState } from 'react'

import type {
    OrganizationInvitation,
    OrganizationInvitationStatus,
} from '@deployer/bff-contracts/modules/organizations'
import {
    Button,
    ConfirmDialog,
    DataTable,
    EmptyState,
    Panel,
    ReadError,
    SearchInput,
    SegmentedControl,
    SkeletonRows,
    StatusMark,
    Time,
    type SortState,
} from '@deployer/ui/dashboard'

import { SecretDialog } from '@/app/(app)/access/_components/secret-dialog'
import { invitationStatusLabel } from '@/domains/organizations/format'
import {
    useActiveOrganization,
    useOrganizationInvitations,
    useResendInvitation,
    useRevokeInvitation,
} from '@/domains/organizations/hooks'
import { ORGANIZATION_INVITATION_COPY } from '@/domains/organizations/models/invitation-actions-copy'
import { AppLink } from '@/lib/nav/app-link'
import { param } from '@/lib/url-state/search-params/search-params'
import { useUrlState } from '@/lib/url-state/use-search-param'
import { Organizations } from '@/routes'

import { InviteMemberSheet } from './../_components/invite-member-sheet'

const STATUSES = [
    'all',
    'pending',
    'accepted',
    'declined',
    'revoked',
    'expired',
] as const

type StatusFilter = (typeof STATUSES)[number]

const STATE: Record<
    OrganizationInvitationStatus,
    { tone: 'live' | 'motion' | 'fault' | 'idle'; word: string }
> = {
    pending: { tone: 'motion', word: invitationStatusLabel('pending') },
    accepted: { tone: 'live', word: invitationStatusLabel('accepted') },
    declined: { tone: 'idle', word: invitationStatusLabel('declined') },
    revoked: { tone: 'idle', word: invitationStatusLabel('revoked') },
    expired: { tone: 'idle', word: invitationStatusLabel('expired') },
}

const STATE_FILTER_LABEL: Record<StatusFilter, string> = {
    all: 'All',
    pending: invitationStatusLabel('pending'),
    accepted: invitationStatusLabel('accepted'),
    declined: invitationStatusLabel('declined'),
    revoked: invitationStatusLabel('revoked'),
    expired: invitationStatusLabel('expired'),
}

const LIST = {
    q: param.string(),
    status: param.oneOf(STATUSES, 'all'),
    sort: param.sort({ id: 'issued', direction: 'desc' }),
}

function sortInvitations(
    rows: readonly OrganizationInvitation[],
    sort: SortState | null
): OrganizationInvitation[] {
    if (sort === null) return [...rows]
    const factor = sort.direction === 'asc' ? 1 : -1
    return [...rows].sort((a, b) => {
        switch (sort.id) {
            case 'email':
                return a.email.localeCompare(b.email) * factor
            case 'role':
                return a.roleLabel.localeCompare(b.roleLabel) * factor
            case 'state':
                return (
                    STATE[a.status].word.localeCompare(STATE[b.status].word) *
                    factor
                )
            case 'invitedBy':
                return (
                    (a.invitedBy ?? '').localeCompare(b.invitedBy ?? '') *
                    factor
                )
            case 'expires':
                return a.expiresAt.localeCompare(b.expiresAt) * factor
            case 'issued':
                return a.createdAt.localeCompare(b.createdAt) * factor
            default:
                return a.createdAt.localeCompare(b.createdAt) * factor
        }
    })
}

export default function OrganizationInvitationsPage() {
    const scope = useActiveOrganization()
    const data = scope.query.data
    const organization = scope.active
    const organizationId = organization?.id ?? null
    const invitations = useOrganizationInvitations(organizationId)
    const { state, set } = useUrlState(LIST)
    const [inviting, setInviting] = useState(false)
    const [target, setTarget] = useState<OrganizationInvitation | null>(null)
    const [resendTarget, setResendTarget] =
        useState<OrganizationInvitation | null>(null)
    const [resent, setResent] = useState<{
        url: string
        email: string
        emailDelivered: boolean
        emailReason: string | null
    } | null>(null)
    const revoke = useRevokeInvitation(() => {
        setTarget(null)
    })
    const resend = useResendInvitation((issued) => {
        setResent({
            url: `${window.location.origin}/org-invite/${encodeURIComponent(issued.token)}`,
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
              ? ORGANIZATION_INVITATION_COPY.resentMailDelivered(resent.email)
              : ORGANIZATION_INVITATION_COPY.resentMailFailed(
                    resent.emailReason
                )

    if (scope.query.isPending) {
        return <SkeletonRows rows={5} />
    }
    if (scope.query.isError && data === undefined) {
        return (
            <Panel>
                <ReadError
                    what="your organizations"
                    onRetry={() => void scope.query.refetch()}
                />
            </Panel>
        )
    }
    if (data === undefined) return null
    if (organization === null) {
        return (
            <EmptyState
                title="No organization selected"
                hint="Invitations belong to one organization. Choose or create one first."
                action={
                    <Button asChild variant="primary">
                        <AppLink href={Organizations()}>
                            Choose an organization
                        </AppLink>
                    </Button>
                }
            />
        )
    }

    const caps = data.capabilities
    const rows = invitations.data?.items ?? []
    const total = invitations.data?.total ?? rows.length

    const visible = (() => {
        const needle = state.q.trim().toLowerCase()
        const filtered = rows.filter(
            (row) =>
                (state.status === 'all' || row.status === state.status) &&
                (needle === '' ||
                    row.email.toLowerCase().includes(needle) ||
                    row.roleLabel.toLowerCase().includes(needle) ||
                    (row.invitedBy ?? '').toLowerCase().includes(needle))
        )
        return sortInvitations(filtered, state.sort)
    })()

    const filtering = state.q.trim() !== '' || state.status !== 'all'

    const inviteButton = caps.canInvite ? (
        <Button
            variant="primary"
            iconStart={<UserPlus aria-hidden />}
            onClick={() => {
                setInviting(true)
            }}
        >
            Invite member
        </Button>
    ) : undefined

    return (
        <>
            <DataTable
                caption={`Invitations to ${organization.name}`}
                rows={visible}
                getRowId={(row) => row.id}
                minWidth={720}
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
                        id: 'invitedBy',
                        header: 'Invited by',
                        sortable: true,
                        hideBelow: 'md',
                        cell: (row) =>
                            row.invitedBy ?? (
                                <span className="text-muted-foreground">
                                    Unknown
                                </span>
                            ),
                    },
                    {
                        id: 'issued',
                        header: 'Issued',
                        align: 'end',
                        sortable: true,
                        hideBelow: 'md',
                        cell: (row) => <Time value={row.createdAt} />,
                    },
                    {
                        id: 'expires',
                        header: 'Expires',
                        align: 'end',
                        sortable: true,
                        hideBelow: 'lg',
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
                            placeholder="Search email, role or inviter"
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
                                set({ status: status as StatusFilter })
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
                loading={invitations.isPending}
                error={
                    invitations.isError && invitations.data === undefined ? (
                        <ReadError
                            what="the invitations"
                            onRetry={() => void invitations.refetch()}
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
                            hint="An invitation is addressed to one email and joins that person as the chosen role once accepted."
                            action={inviteButton}
                        />
                    )
                }
                rowActions={(row) => [
                    ...(row.status === 'pending' || row.status === 'expired'
                        ? caps.canInvite
                            ? [
                                  {
                                      label: ORGANIZATION_INVITATION_COPY.resend,
                                      onSelect: () => {
                                          setResendTarget(row)
                                      },
                                  },
                              ]
                            : []
                        : []),
                    ...(row.status === 'pending' && caps.canInvite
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
                footer={
                    total > 0 ? (
                        <p className="text-muted-foreground px-4 py-3 text-sm">
                            Showing{' '}
                            {visible.length === total
                                ? `all ${String(total)}`
                                : `${String(visible.length)} of ${String(total)}`}{' '}
                            invitations. This read is not paginated.
                        </p>
                    ) : undefined
                }
            />

            {inviteButton ? (
                <InviteMemberSheet
                    organizationId={organization.id}
                    open={inviting}
                    onClose={() => {
                        setInviting(false)
                    }}
                />
            ) : null}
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
                        : revoke.mutateAsync({
                              params: {
                                  organizationId: organization.id,
                                  invitationId: target.id,
                              },
                          })
                }
            />
            <ConfirmDialog
                open={resendTarget !== null}
                onOpenChange={(open) => {
                    if (!open) setResendTarget(null)
                }}
                title={ORGANIZATION_INVITATION_COPY.resendConfirmTitle}
                consequence={
                    ORGANIZATION_INVITATION_COPY.resendConfirmConsequence
                }
                confirmLabel={ORGANIZATION_INVITATION_COPY.resendConfirm}
                destructive={false}
                pending={resend.pending}
                onConfirm={() =>
                    resendTarget === null
                        ? undefined
                        : resend.mutateAsync({
                              params: {
                                  organizationId: organization.id,
                                  invitationId: resendTarget.id,
                              },
                          })
                }
            />
            <SecretDialog
                open={resent !== null}
                onClose={() => {
                    setResent(null)
                }}
                title={ORGANIZATION_INVITATION_COPY.resentTitle}
                description={resentDescription}
                label={ORGANIZATION_INVITATION_COPY.resentLabel}
                value={resent?.url ?? ''}
            />
        </>
    )
}
