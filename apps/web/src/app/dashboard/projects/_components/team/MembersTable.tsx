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
    isSoleOwner,
    type MemberIdentity,
} from '../../[projectId]/_utils/team'
import { RelativeTime } from '../workload/RelativeTime'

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
    if (members.length === 0) {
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
        <div className="overflow-x-auto">
            <Table>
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
                    {members.map((m) => {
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
                                </TableCell>
                                <TableCell>
                                    <Select
                                        value={m.role}
                                        onValueChange={(v) => {
                                            onChangeRole(
                                                m,
                                                projectAssignableRoleSchema.parse(
                                                    v
                                                )
                                            )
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
                                            {projectAssignableRoleSchema.options.map(
                                                (r) => (
                                                    <SelectItem
                                                        key={r}
                                                        value={r}
                                                    >
                                                        {r}
                                                    </SelectItem>
                                                )
                                            )}
                                        </SelectContent>
                                    </Select>
                                    {sole ? (
                                        <p className="text-muted-foreground mt-1 text-sm">
                                            Last owner — cannot be demoted
                                        </p>
                                    ) : null}
                                </TableCell>
                                <TableCell>
                                    <div className="flex flex-wrap items-center gap-1.5">
                                        <Badge>Has access</Badge>
                                        <span className="text-muted-foreground text-sm">
                                            added{' '}
                                            <RelativeTime value={m.invitedAt} />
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
