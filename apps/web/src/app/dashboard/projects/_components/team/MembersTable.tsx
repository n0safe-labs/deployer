'use client'

import { MailWarning, Trash2, UserPlus, Users } from 'lucide-react'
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

/** Members list. Scrolls inside its card at narrow widths; pending is badge text + icon, not colour. */
export function MembersTable({
    members,
    profiles,
    ownerCount,
    updatingUserId,
    onChangeRole,
    onRemove,
    onInvite,
}: {
    members: readonly Member[]
    /** userId → name/email/avatar, resolved from the user list when the caller may read it. */
    profiles: ReadonlyMap<string, MemberIdentity>
    ownerCount: number
    updatingUserId: string | null
    onChangeRole: (member: Member, role: ProjectRole) => void
    onRemove: (member: Member) => void
    onInvite: () => void
}) {
    if (members.length === 0) {
        return (
            <EmptyState
                icon={Users}
                title="Invite your first teammate"
                description="Only organization admins can reach this project until you invite someone. Pick the role that fits what they need to do — the invite dialog shows what each role can do."
                action={{ label: 'Invite member', onClick: onInvite }}
            />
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
                        const pending = memberState(m) === 'pending'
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
                                            updatingUserId === m.userId
                                        }
                                    >
                                        <SelectTrigger
                                            className="h-8 w-32"
                                            aria-label={`Role of ${identity.name}`}
                                            title={
                                                m.role === 'owner'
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
                                        <Badge
                                            variant={
                                                pending
                                                    ? 'secondary'
                                                    : 'default'
                                            }
                                        >
                                            {pending ? (
                                                <MailWarning
                                                    className="mr-1 size-3.5"
                                                    aria-hidden
                                                />
                                            ) : null}
                                            {pending
                                                ? 'Invitation pending'
                                                : 'Active'}
                                        </Badge>
                                        <span className="text-muted-foreground text-sm">
                                            {pending ? 'invited ' : 'joined '}
                                            <RelativeTime
                                                value={
                                                    pending
                                                        ? m.invitedAt
                                                        : m.acceptedAt
                                                }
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
                                                sole
                                                    ? 'The last owner cannot be removed'
                                                    : pending
                                                      ? 'Revoke invitation'
                                                      : 'Remove from project'
                                            }
                                            aria-label={
                                                pending
                                                    ? `Revoke invitation to ${identity.name}`
                                                    : `Remove ${identity.name} from project`
                                            }
                                            disabled={sole}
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

export function InviteButton({ onClick }: { onClick: () => void }) {
    return (
        <Button size="sm" onClick={onClick}>
            <UserPlus className="mr-2 size-4" />
            Invite member
        </Button>
    )
}
