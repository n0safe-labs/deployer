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
import {
    Table,
    TableBody,
    TableCell,
    TableHead,
    TableHeader,
    TableRow,
} from '@n0safe-labs/ui/components/shadcn/table'

import { EmptyState } from '@/components/dashboard'

import {
    memberInitials,
    memberIdentity,
    memberState,
    isSoleOwner,
    withOwnerRow,
    type MemberIdentity,
} from '../../[projectId]/_utils/team'
import { RelativeTime } from '@/components/dashboard/relative-time'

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
    if (rows.length === 0) {
        return (
            <div className="space-y-3">
                <EmptyState
                    icon={Users}
                    title="Add your first teammate"
                    description="Only organization admins can reach this project until you add someone. Pick the role that fits what they need to do — the dialog shows what each role can do."
                    action={
                        canAdd
                            ? { label: 'Add member', onClick: onAdd }
                            : undefined
                    }
                />
                {canAdd ? null : (
                    <p className="text-muted-foreground text-sm">
                        Adding members requires a project admin role.
                    </p>
                )}
            </div>
        )
    }
    return (
        <>
            {/* Below md a 4-column table becomes cards; the role stays a Select, not text. */}
            <ul className="divide-border/60 divide-y md:hidden">
                {rows.map((m) => {
                    const sole = isSoleOwner(m, ownerCount)
                    const identity = memberIdentity(m.userId, profiles)
                    return (
                        <li key={m.id} className="space-y-2 px-1 py-3">
                            <div className="flex items-start gap-3">
                                <Avatar className="size-8">
                                    {identity.image ? (
                                        <AvatarImage
                                            src={identity.image}
                                            alt=""
                                        />
                                    ) : null}
                                    <AvatarFallback>
                                        {memberInitials(identity.name)}
                                    </AvatarFallback>
                                </Avatar>
                                <div className="min-w-0 flex-1">
                                    <p
                                        className="truncate text-sm font-medium"
                                        title={identity.name}
                                    >
                                        {identity.name}
                                    </p>
                                    {identity.email &&
                                    identity.email !== identity.name ? (
                                        <p
                                            className="text-muted-foreground truncate text-xs"
                                            title={identity.email}
                                        >
                                            {identity.email}
                                        </p>
                                    ) : null}
                                </div>
                                <Button
                                    variant="ghost"
                                    size="icon"
                                    className="size-9"
                                    onClick={() => {
                                        onRemove(m)
                                    }}
                                    title={
                                        !canRemove
                                            ? 'Removing members requires a project admin role'
                                            : sole
                                              ? 'The last owner cannot be removed'
                                              : 'Remove from project'
                                    }
                                    aria-label={`Remove ${identity.name} from project`}
                                    disabled={sole || !canRemove}
                                >
                                    <Trash2 className="size-4" />
                                </Button>
                            </div>
                            <div className="flex flex-wrap items-center gap-2">
                                <RoleSelect
                                    m={m}
                                    identity={identity}
                                    sole={sole}
                                    canChangeRole={canChangeRole}
                                    updatingUserId={updatingUserId}
                                    onChangeRole={onChangeRole}
                                />
                                <MemberStatus member={m} />
                                <span className="text-muted-foreground text-[13px]">
                                    {memberState(m) === 'pending'
                                        ? 'invited'
                                        : 'added'}{' '}
                                    <RelativeTime value={m.invitedAt} />
                                </span>
                            </div>
                            {sole ? (
                                <p className="text-muted-foreground text-[13px]">
                                    Last owner — cannot be demoted
                                </p>
                            ) : null}
                        </li>
                    )
                })}
            </ul>

            <div
                role="region"
                tabIndex={0}
                aria-label="Project members (scrolls horizontally)"
                className="focus-visible:ring-ring/60 hidden overflow-x-auto focus-visible:ring-2 focus-visible:outline-none focus-visible:ring-inset md:block"
            >
                <Table
                    containerClassName="contents"
                    aria-label="Project members"
                >
                    <TableHeader>
                        <TableRow>
                            <TableHead scope="col">Member</TableHead>
                            <TableHead scope="col">Role</TableHead>
                            <TableHead scope="col">Status</TableHead>
                            <TableHead scope="col" className="w-20 text-right">
                                Actions
                            </TableHead>
                        </TableRow>
                    </TableHeader>
                    <TableBody>
                        {rows.map((m) => {
                            const sole = isSoleOwner(m, ownerCount)
                            const identity = memberIdentity(m.userId, profiles)
                            return (
                                <TableRow key={m.id}>
                                    <TableCell>
                                        <div className="flex items-center gap-3">
                                            <Avatar className="size-8">
                                                {identity.image ? (
                                                    <AvatarImage
                                                        src={identity.image}
                                                        alt=""
                                                    />
                                                ) : null}
                                                <AvatarFallback>
                                                    {memberInitials(
                                                        identity.name
                                                    )}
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
                                                identity.email !==
                                                    identity.name ? (
                                                    <p
                                                        className="text-muted-foreground max-w-48 truncate text-xs"
                                                        title={identity.email}
                                                    >
                                                        {identity.email}
                                                    </p>
                                                ) : null}
                                            </div>
                                        </div>
                                    </TableCell>
                                    <TableCell>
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
                                    </TableCell>
                                    <TableCell>
                                        <div className="flex flex-wrap items-center gap-1.5">
                                            <MemberStatus member={m} />
                                            <span className="text-muted-foreground text-sm">
                                                {memberState(m) === 'pending'
                                                    ? 'invited'
                                                    : 'added'}{' '}
                                                <RelativeTime
                                                    value={m.invitedAt}
                                                />
                                            </span>
                                        </div>
                                    </TableCell>
                                    <TableCell>
                                        <div className="flex justify-end">
                                            <Button
                                                variant="ghost"
                                                size="icon"
                                                className="size-8"
                                                onClick={() => {
                                                    onRemove(m)
                                                }}
                                                title={
                                                    !canRemove
                                                        ? 'Removing members requires a project admin role'
                                                        : sole
                                                          ? 'The last owner cannot be removed'
                                                          : 'Remove from project'
                                                }
                                                aria-label={`Remove ${identity.name} from project`}
                                                disabled={sole || !canRemove}
                                            >
                                                <Trash2 className="size-4" />
                                            </Button>
                                        </div>
                                    </TableCell>
                                </TableRow>
                            )
                        })}
                    </TableBody>
                </Table>
            </div>
        </>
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
                    ? 'Adding members requires a project admin role'
                    : undefined
            }
        >
            <UserPlus className="mr-2 size-4" />
            Add member
        </Button>
    )
}
