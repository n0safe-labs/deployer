'use client'

import { UserPlus } from 'lucide-react'
import { useRouter } from 'next/navigation'
import { useState } from 'react'

import type { OrganizationMember } from '@deployer/bff-contracts/modules/organizations'
import {
    Badge,
    Button,
    DataTable,
    EmptyState,
    Panel,
    ReadError,
    SkeletonRows,
    Time,
    type ActionMenuItem,
} from '@deployer/ui/dashboard'

import { isAssignableOrganizationRole } from '@/domains/organizations/format'
import {
    useActiveOrganization,
    useOrganizationMembers,
} from '@/domains/organizations/hooks'
import { AppLink } from '@/lib/nav/app-link'
import { Organizations } from '@/routes'

import { InviteMemberSheet } from './../_components/invite-member-sheet'
import {
    LeaveOrganizationDialog,
    MemberDialogs,
    type MemberTarget,
} from './../_components/member-dialogs'

export default function OrganizationMembersPage() {
    const router = useRouter()
    const scope = useActiveOrganization()
    const data = scope.query.data
    const organization = scope.active
    const organizationId = organization?.id ?? null
    const members = useOrganizationMembers(organizationId)
    const [inviting, setInviting] = useState(false)
    const [target, setTarget] = useState<MemberTarget | null>(null)
    const [leaving, setLeaving] = useState(false)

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
                hint="Every member belongs to an organization. Choose or create one first."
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
    const rows = members.data?.items ?? []
    const me = rows.find((member) => member.isYou) ?? null
    const total = members.data?.total ?? rows.length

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

    function actionsFor(member: OrganizationMember): readonly ActionMenuItem[] {
        if (member.isYou) return []
        // `owner` is not in the contract's assignable set: ownership moves only through transfer,
        // and the last owner is never removed through the generic member action.
        if (!isAssignableOrganizationRole(member.role)) return []
        const items: ActionMenuItem[] = []
        if (caps.canManage) {
            items.push({
                label: 'Change role',
                onSelect: () => {
                    setTarget({ member, action: 'role' })
                },
            })
        }
        if (caps.canTransfer) {
            items.push({
                label: 'Transfer ownership',
                onSelect: () => {
                    setTarget({ member, action: 'transfer' })
                },
            })
        }
        if (caps.canManage) {
            items.push({
                label: 'Remove member',
                tone: 'danger',
                separatorBefore: true,
                onSelect: () => {
                    setTarget({ member, action: 'remove' })
                },
            })
        }
        return items
    }

    return (
        <>
            <DataTable
                caption={`Members of ${organization.name}`}
                rows={rows}
                getRowId={(member) => member.userId}
                columns={[
                    {
                        id: 'name',
                        header: 'Member',
                        primary: true,
                        cell: (member) => (
                            <span className="flex min-w-0 items-center gap-2">
                                <span className="truncate">{member.name}</span>
                                {member.isYou ? <Badge>You</Badge> : null}
                            </span>
                        ),
                    },
                    {
                        id: 'email',
                        header: 'Email',
                        cell: (member) => (
                            <span className="text-muted-foreground break-all">
                                {member.email}
                            </span>
                        ),
                    },
                    {
                        id: 'role',
                        header: 'Role',
                        cell: (member) => member.roleLabel,
                    },
                    {
                        id: 'joined',
                        header: 'Joined',
                        align: 'end',
                        hideBelow: 'md',
                        cell: (member) => <Time value={member.joinedAt} />,
                    },
                ]}
                toolbar={
                    inviteButton ? (
                        <div className="flex flex-wrap items-center justify-end gap-3">
                            {inviteButton}
                        </div>
                    ) : undefined
                }
                loading={members.isPending}
                error={
                    members.isError && members.data === undefined ? (
                        <ReadError
                            what="the member list"
                            onRetry={() => void members.refetch()}
                        />
                    ) : undefined
                }
                empty={
                    <EmptyState
                        title="No members"
                        hint="An organization always has an owner. If this is empty, the membership read may be incomplete."
                        action={inviteButton}
                    />
                }
                rowActions={actionsFor}
                rowActionsLabel={(member) => `Actions for ${member.name}`}
                footer={
                    total > 0 ? (
                        <p className="text-muted-foreground px-4 py-3 text-sm">
                            {total === 1
                                ? '1 member.'
                                : `${String(total)} members.`}{' '}
                            An organization keeps at least one owner.
                        </p>
                    ) : undefined
                }
            />

            {me === null ? null : (
                <Panel
                    title="Your membership"
                    description="What leaving this organization changes for you."
                    padded
                >
                    <div className="flex flex-wrap items-center justify-between gap-3">
                        <p className="text-muted-foreground max-w-prose">
                            {caps.canTransfer
                                ? 'The last owner cannot leave. Transfer ownership to another member first.'
                                : 'Leaving removes your access to this organization’s projects and services. You can be invited back.'}
                        </p>
                        {caps.canTransfer ? null : (
                            <Button
                                variant="danger"
                                onClick={() => {
                                    setLeaving(true)
                                }}
                            >
                                Leave organization
                            </Button>
                        )}
                    </div>
                </Panel>
            )}

            {inviteButton ? (
                <InviteMemberSheet
                    organizationId={organization.id}
                    open={inviting}
                    onClose={() => {
                        setInviting(false)
                    }}
                />
            ) : null}
            <MemberDialogs
                organizationId={organization.id}
                target={target}
                onClose={() => {
                    setTarget(null)
                }}
            />
            <LeaveOrganizationDialog
                organizationId={organization.id}
                open={leaving}
                onOpenChange={setLeaving}
                onLeft={() => {
                    setLeaving(false)
                    router.replace(Organizations())
                    router.refresh()
                }}
            />
        </>
    )
}
