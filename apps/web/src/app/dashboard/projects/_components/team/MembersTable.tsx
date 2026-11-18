'use client'

import { Trash2, UserPlus, Users } from 'lucide-react'
import z from 'zod/v4'

import {
    projectAssignableRoleSchema,
    projectRoleSchema,
} from '@deployer/contracts-entities'
import {
    Avatar,
    AvatarFallback,
    AvatarImage,
} from '@n0safe-labs/ui/components/shadcn/avatar'
import { Badge } from '@n0safe-labs/ui/components/shadcn/badge'
import { Button } from '@n0safe-labs/ui/components/shadcn/button'
import {
    Select,
    SelectContent,
    SelectItem,
    SelectTrigger,
    SelectValue,
} from '@n0safe-labs/ui/components/shadcn/select'

import { EmptyState } from '@/components/dashboard'
import {
    DataTableShell,
    type DataTableColumn,
} from '@/components/data-table/DataTableShell'

import {
    memberInitials,
    memberIdentity,
    memberState,
    isSoleOwner,
    withOwnerRow,
    type MemberIdentity,
} from '../../[projectId]/_utils/team'
import { Time } from '@/components/dashboard/relative-time'

import type { ProjectRole } from './InviteMemberDialog'

export interface Member {
    id: string
    userId: string
    /** The STORED role — may be `owner`, which is not grantable. */
    role: z.infer<typeof projectRoleSchema>
    invitedAt: string
    acceptedAt: string | null
}

/** Members list. Scrolls inside its card at narrow widths; access is badge text, not colour. */
export function MembersTable({
    members,
    owner,
    profiles,
    ownerCount,
    updatingUserId,
    canChangeRole,
    canRemove,
    canAdd,
    onChangeRole,
    onRemove,
    onAdd,
}: {
    members: readonly Member[]
    /**
     * The project row: the owner is not a collaborator, so the table composes the
     * owner row from `ownerId` itself. Idempotent when the caller did it already.
     */
    owner?: { id: string; ownerId: string; createdAt: string }
    /** userId → name/email/avatar, resolved from the user list when the caller may read it. */
    profiles: ReadonlyMap<string, MemberIdentity>
    ownerCount: number
    updatingUserId: string | null
    canChangeRole: boolean
    canRemove: boolean
    canAdd: boolean
    onChangeRole: (member: Member, role: ProjectRole) => void
    onRemove: (member: Member) => void
    onAdd: () => void
}) {
    const rows: readonly Member[] = owner
        ? withOwnerRow(owner, members)
        : members
    const columns: readonly DataTableColumn<Member>[] = [
        {
            id: 'member',
            header: 'Person',
            priority: 1,
            cell: (m) => {
                const identity = memberIdentity(m.userId, profiles)
                return (
                    <div className="flex items-center gap-3">
                        <Avatar className="size-8">
                            {identity.image ? (
                                <AvatarImage src={identity.image} alt="" />
                            ) : null}
                            <AvatarFallback>
                                {memberInitials(identity.name)}
                            </AvatarFallback>
                        </Avatar>
                        <div className="min-w-0">
                            <p
                                className="max-w-48 truncate text-sm font-medium"
                                title={identity.name}
                            >
                                {identity.name}
                            </p>
                            {identity.email &&
                            identity.email !== identity.name ? (
                                <p
                                    className="text-muted-foreground max-w-48 truncate text-xs"
                                    title={identity.email}
                                >
                                    {identity.email}
                                </p>
                            ) : null}
                        </div>
                    </div>
                )
            },
        },
        {
            id: 'status',
            header: 'Status',
            priority: 2,
            cell: (m) => (
                <div className="flex flex-wrap items-center gap-1.5">
                    <MemberStatus member={m} />
                    <span className="text-muted-foreground text-sm">
                        {memberState(m) === 'pending' ? 'invited' : 'added'}{' '}
                        <Time iso={m.invitedAt} />
                    </span>
                </div>
            ),
        },
        {
            id: 'role',
            header: 'Role',
            priority: 3,
            cell: (m) => {
                const sole = isSoleOwner(m, ownerCount)
                const identity = memberIdentity(m.userId, profiles)
                return (
                    <>
                        <RoleSelect
                            m={m}
                            identity={identity}
                            sole={sole}
                            canChangeRole={canChangeRole}
                            updatingUserId={updatingUserId}
                            onChangeRole={onChangeRole}
                        />
                        {sole ? (
                            <p className="text-muted-foreground mt-1 text-sm">
                                Last owner — cannot be demoted
                            </p>
                        ) : null}
                    </>
                )
            },
        },
    ]

    return (
        <DataTableShell
            label="People with access to this project"
            caption="Who can reach this project, the role each holds, and whether the invitation has been accepted."
            rows={rows}
            columns={columns}
            rowKey={(m) => m.id}
            mobileFamily="A"
            rowActionsHeader={null}
            empty={
                <EmptyState
                    icon={Users}
                    title="Add the first person"
                    description={`Only organization admins can reach this project until you add someone. Pick the role that fits what they need to do — the dialog shows what each role can do.${canAdd ? '' : ' Adding people requires a project admin role.'}`}
                    action={
                        canAdd
                            ? { label: 'Add person', onClick: onAdd }
                            : undefined
                    }
                />
            }
            rowActions={(m) => {
                const sole = isSoleOwner(m, ownerCount)
                const identity = memberIdentity(m.userId, profiles)
                return (
                    <Button
                        variant="ghost"
                        size="icon"
                        className="size-8"
                        onClick={() => {
                            onRemove(m)
                        }}
                        title={
                            !canRemove
                                ? 'Removing people requires a project admin role'
                                : sole
                                  ? 'The last owner cannot be removed'
                                  : 'Remove from project'
                        }
                        aria-label={`Remove ${identity.name} from project`}
                        disabled={sole || !canRemove}
                    >
                        <Trash2 aria-hidden className="size-4" />
                    </Button>
                )
            }}
        />
    )
}

/**
 * Access is a fact on the row, not a label: an unaccepted invitation grants
 * nothing yet, so it says so (`P1-17`).
 */
function MemberStatus({ member }: { member: Member }) {
    return memberState(member) === 'pending' ? (
        <Badge variant="outline">Pending invite</Badge>
    ) : (
        <Badge>Has access</Badge>
    )
}

/** The role control, shared by the desktop row and the mobile card. */
function RoleSelect({
    m,
    identity,
    sole,
    canChangeRole,
    updatingUserId,
    onChangeRole,
}: {
    m: Member
    identity: MemberIdentity
    sole: boolean
    canChangeRole: boolean
    updatingUserId: string | null
    onChangeRole: (member: Member, role: ProjectRole) => void
}) {
    return (
        <Select
            value={m.role}
            onValueChange={(v) => {
                onChangeRole(m, projectAssignableRoleSchema.parse(v))
            }}
            disabled={
                sole ||
                m.role === 'owner' ||
                updatingUserId === m.userId ||
                !canChangeRole
            }
        >
            <SelectTrigger
                className="h-8 w-32"
                aria-label={`Role of ${identity.name}`}
                title={
                    !canChangeRole
                        ? 'Changing roles requires a project admin role'
                        : m.role === 'owner'
                          ? 'Ownership is transferred, never reassigned as a role'
                          : sole
                            ? 'The last owner cannot be demoted'
                            : undefined
                }
            >
                <SelectValue />
            </SelectTrigger>
            <SelectContent>
                {projectAssignableRoleSchema.options.map((r) => (
                    <SelectItem key={r} value={r}>
                        {r}
                    </SelectItem>
                ))}
            </SelectContent>
        </Select>
    )
}

export function InviteButton({
    onClick,
    disabled,
}: {
    onClick: () => void
    disabled: boolean
}) {
    return (
        <Button
            size="sm"
            onClick={onClick}
            disabled={disabled}
            title={
                disabled
                    ? 'Adding people requires a project admin role'
                    : undefined
            }
        >
            <UserPlus aria-hidden className="mr-2 size-4" />
            Add person
        </Button>
    )
}
