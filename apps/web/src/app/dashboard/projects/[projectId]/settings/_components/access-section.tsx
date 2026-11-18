'use client'

import { UserPlus } from 'lucide-react'
import { useMemo, useState } from 'react'
import { toast } from 'sonner'

import { Button } from '@n0safe-labs/ui/components/shadcn/button'
import { Input } from '@n0safe-labs/ui/components/shadcn/input'
import { Label } from '@n0safe-labs/ui/components/shadcn/label'
import {
    Select,
    SelectContent,
    SelectItem,
    SelectTrigger,
    SelectValue,
} from '@n0safe-labs/ui/components/shadcn/select'

import { ROLE_RANK } from '@deployer/auth/authz'
import {
    inviteCollaboratorSchema,
    projectAssignableRoleSchema,
} from '@deployer/contracts-entities'

import { RoleDescription } from '@/components/auth/role-matrix'
import { DeferredLoading } from '@/components/dashboard/DeferredLoading'
import { PageError } from '@/components/dashboard/PageStates'
import {
    ConfirmDestructive,
    Form,
    FormField,
    FormSheet,
} from '@/components/forms'
import {
    useInviteProjectCollaborator,
    useProjectCollaborators,
    useRemoveProjectCollaborator,
    useTransferProjectOwnership,
    useUpdateProjectCollaborator,
} from '@/domains/project/hooks'
import { useUserList } from '@/domains/user/hooks'
import { useCan } from '@/lib/access/permissions'
import {
    useProjectCan,
    useProjectRole,
} from '@/lib/access/project-permissions'
import {
    getErrorMessage,
    isDefinedORPCError,
    isDomainError,
    UNKNOWN_ORPC_ERROR_MESSAGE,
} from '@/lib/orpc/typed-errors'

import {
    ChangeRoleDialog,
} from '../../../_components/team/ChangeRoleDialog'
import {
    MembersTable,
    type Member,
} from '../../../_components/team/MembersTable'
import {
    countOwners,
    memberIdentities,
    memberIdentity,
    roleChangeUndo,
    UNDO_WINDOW_MS,
} from '../../_utils/team'

import { confirmDiscardThenClose } from './discard'
import { SectionHead } from './rows'

import type { z } from 'zod'

type GrantableRole = z.infer<typeof projectAssignableRoleSchema>

const describe = (error: unknown): string =>
    isDefinedORPCError(error)
        ? getErrorMessage(error)
        : UNKNOWN_ORPC_ERROR_MESSAGE

/**
 * Access — the team table, the owner row and the transfer.
 *
 * Every control is gated by the capability the API enforces (`member:*`,
 * ownership by `ownerId`), so a visible action is one the server accepts. The
 * owner is not a collaborator row; the table composes it from the project and a
 * pending invite never reads "Has access".
 */
export function AccessSection({
    projectId,
    project,
}: {
    projectId: string
    project: { id: string; ownerId: string; createdAt: string }
}) {
    const collaborators = useProjectCollaborators(projectId)
    const invite = useInviteProjectCollaborator()
    const update = useUpdateProjectCollaborator()
    const remove = useRemoveProjectCollaborator()
    const transfer = useTransferProjectOwnership()

    const role = useProjectRole(projectId)
    const canInvite = useProjectCan(projectId, 'member:invite')
    const canChangeRole = useProjectCan(projectId, 'member:role:write')
    const canRemove = useProjectCan(projectId, 'member:remove')
    const isOwner = role === 'owner'

    const [inviting, setInviting] = useState(false)
    const [removing, setRemoving] = useState<Member | null>(null)
    const [changing, setChanging] = useState<{
        member: Member
        role: GrantableRole
    } | null>(null)
    const [transferring, setTransferring] = useState(false)

    const members = useMemo<readonly Member[]>(
        () => collaborators.data?.collaborators ?? [],
        [collaborators.data]
    )
    const ownerCount = useMemo(
        () => countOwners(project.ownerId, members),
        [project.ownerId, members]
    )

    const canReadUsers = useCan('user:list')
    const users = useUserList(
        { query: { limit: 100, offset: 0 } },
        { enabled: canReadUsers && members.length > 0 }
    )
    const profiles = useMemo(
        () => memberIdentities(users.data?.data ?? []),
        [users.data]
    )

    // A role at or above the actor's own is refused by the API (`assertCanGrant`).
    const grantable: readonly GrantableRole[] =
        role === null
            ? []
            : projectAssignableRoleSchema.options.filter(
                  (candidate) => ROLE_RANK[candidate] < ROLE_RANK[role]
              )

    const transferTargets = members.filter(
        (member) =>
            member.userId !== project.ownerId && member.acceptedAt !== null
    )

    if (collaborators.error && !collaborators.data) {
        return (
            <PageError
                title="Could not load access"
                message="The member list was not read. Try again — no membership was changed."
                onRetry={() => {
                    void collaborators.refetch()
                }}
            />
        )
    }
    if (collaborators.isLoading) {
        return <DeferredLoading busy shape="table" rows={4} />
    }

    return (
        <section aria-labelledby="settings-access" className="space-y-6">
            <SectionHead
                id="settings-access"
                title="Access"
                description="Who can see and change this project, and as what. The owner is not a person row — ownership is a property of the project."
                actions={
                    canInvite && grantable.length > 0 ? (
                        <Button
                            size="sm"
                            onClick={() => {
                                setInviting(true)
                            }}
                        >
                            <UserPlus className="mr-1.5 size-4" aria-hidden />
                            Invite person
                        </Button>
                    ) : undefined
                }
            />

            {canInvite || canChangeRole || canRemove ? null : (
                <p className="text-muted-foreground text-sm">
                    You can read this project&apos;s access. Inviting, changing a
                    role or removing a person needs a project admin capability.
                </p>
            )}

            <MembersTable
                members={members}
                owner={project}
                profiles={profiles}
                ownerCount={ownerCount}
                updatingUserId={
                    update.isPending ? update.variables.params.userId : null
                }
                canChangeRole={canChangeRole}
                canRemove={canRemove}
                canAdd={canInvite}
                onChangeRole={(member, next) => {
                    setChanging({ member, role: next })
                }}
                onRemove={setRemoving}
                onAdd={() => {
                    setInviting(true)
                }}
            />

            <div className="border-border/60 flex flex-wrap items-center justify-between gap-3 border-t pt-4">
                <div className="min-w-0 space-y-1">
                    <p className="text-sm font-medium">Ownership</p>
                    <p className="text-muted-foreground text-sm">
                        {isOwner
                            ? transferTargets.length === 0
                                ? 'Invite a member first — ownership can only move to an existing member.'
                                : 'Hand the project to another member. You become a maintainer; the new owner gains delete and transfer.'
                            : 'Only the current owner can transfer this project.'}
                    </p>
                </div>
                {isOwner ? (
                    <Button
                        variant="outline"
                        size="sm"
                        disabled={transferTargets.length === 0}
                        title={
                            transferTargets.length === 0
                                ? 'Ownership can only move to a person who already has access'
                                : undefined
                        }
                        onClick={() => {
                            setTransferring(true)
                        }}
                    >
                        Transfer ownership
                    </Button>
                ) : null}
            </div>

            {inviting ? (
                <InviteMemberSheet
                    grantable={grantable}
                    onClose={() => {
                        setInviting(false)
                    }}
                    onInvite={async (email, nextRole) => {
                        await invite.mutateAsync({
                            params: { id: projectId },
                            body: { email, role: nextRole },
                        })
                        toast.success(`${email} is invited as ${nextRole}`)
                        setInviting(false)
                    }}
                    pending={invite.isPending}
                />
            ) : null}

            {changing ? (
                <ChangeRoleDialog
                    memberName={
                        memberIdentity(changing.member.userId, profiles).name
                    }
                    from={changing.member.role}
                    to={changing.role}
                    pending={update.isPending}
                    onClose={() => {
                        setChanging(null)
                    }}
                    onConfirm={() => {
                        const target = changing.member
                        const next = changing.role
                        void update
                            .mutateAsync({
                                params: {
                                    id: projectId,
                                    userId: target.userId,
                                },
                                body: { role: next },
                            })
                            .then(() => {
                                setChanging(null)
                                const name = memberIdentity(
                                    target.userId,
                                    profiles
                                ).name
                                const undo = roleChangeUndo(
                                    target.role,
                                    next
                                )
                                const previousRole = target.role
                                toast.success(`${name} is now ${next}`, {
                                    duration: undo.canUndo
                                        ? UNDO_WINDOW_MS
                                        : undefined,
                                    description: undo.explanation,
                                    action: undo.canUndo
                                        ? {
                                              label: 'Undo',
                                              onClick: () => {
                                                  if (
                                                      previousRole === 'owner'
                                                  )
                                                      return
                                                  void update
                                                      .mutateAsync({
                                                          params: {
                                                              id: projectId,
                                                              userId: target.userId,
                                                          },
                                                          body: {
                                                              role: previousRole,
                                                          },
                                                      })
                                                      .then(() => {
                                                          toast.success(
                                                              `${name} is ${previousRole} again`
                                                          )
                                                      })
                                                      .catch(
                                                          (error: unknown) => {
                                                              toast.error(
                                                                  'Could not undo the role change',
                                                                  {
                                                                      description:
                                                                          describe(
                                                                              error
                                                                          ),
                                                                  }
                                                              )
                                                          }
                                                      )
                                              },
                                          }
                                        : undefined,
                                })
                            })
                            .catch((error: unknown) => {
                                toast.error('Failed to change the role', {
                                    description: describe(error),
                                })
                            })
                    }}
                />
            ) : null}

            {removing ? (
                <ConfirmDestructive
                    level="consequence"
                    open
                    onOpenChange={(open) => {
                        if (!open) setRemoving(null)
                    }}
                    title="Remove from project"
                    objectName={memberIdentity(removing.userId, profiles).name}
                    consequence="loses access to this project immediately. You can invite them again later."
                    confirmLabel="Remove from project"
                    pending={remove.isPending}
                    onConfirm={async () => {
                        await remove
                            .mutateAsync({
                                params: {
                                    id: projectId,
                                    userId: removing.userId,
                                },
                            })
                            .then(() => {
                                toast.success('Removed from this project')
                                setRemoving(null)
                            })
                    }}
                />
            ) : null}

            {transferring ? (
                <TransferSheet
                    targets={transferTargets}
                    profiles={profiles}
                    pending={transfer.isPending}
                    onClose={() => {
                        setTransferring(false)
                    }}
                    onTransfer={async (userId) => {
                        await transfer.mutateAsync({
                            params: { id: projectId },
                            body: { userId },
                        })
                        toast.success(
                            `${memberIdentity(userId, profiles).name} is the owner now`
                        )
                        setTransferring(false)
                    }}
                />
            ) : null}
        </section>
    )
}

/** Invite = a form in a sheet. The account must exist; the row is pending until accepted. */
function InviteMemberSheet({
    grantable,
    pending,
    onInvite,
    onClose,
}: {
    grantable: readonly GrantableRole[]
    pending: boolean
    onInvite: (email: string, role: GrantableRole) => Promise<void>
    onClose: () => void
}) {
    const [email, setEmail] = useState('')
    const [role, setRole] = useState<GrantableRole>(grantable[0] ?? 'member')
    const [failure, setFailure] = useState<string | null>(null)

    const emailCheck = inviteCollaboratorSchema.shape.email.safeParse(
        email.trim()
    )

    async function submit() {
        setFailure(null)
        if (!emailCheck.success) return
        try {
            await onInvite(emailCheck.data, role)
        } catch (error) {
            setFailure(inviteFailure(error))
        }
    }

    return (
        <FormSheet
            open
            onOpenChange={(open) => {
                if (!open) onClose()
            }}
            pending={pending}
            title="Invite a person"
            description="The person needs an account first. The invitation stays pending until they accept it."
            guard={{ initial: { email: '', role: '' }, current: { email, role } }}
            onDiscard={() => {
                confirmDiscardThenClose(onClose)
            }}
        >
            <Form onSubmit={() => void submit()} pending={pending}>
                <div className="space-y-4">
                    <FormField
                        label="Email"
                        hint="The address of an existing account."
                        required
                        disabled={pending}
                        error={
                            email.trim() === '' || emailCheck.success
                                ? undefined
                                : emailCheck.error.issues[0]?.message
                        }
                    >
                        <Input
                            type="email"
                            autoComplete="off"
                            value={email}
                            disabled={pending}
                            placeholder="colleague@example.com"
                            onChange={(event) => {
                                setEmail(event.target.value)
                            }}
                        />
                    </FormField>

                    <div className="grid gap-2">
                        <Label htmlFor="invite-role">Role</Label>
                        <Select
                            value={role}
                            disabled={pending}
                            onValueChange={(value) => {
                                setRole(projectAssignableRoleSchema.parse(value))
                            }}
                        >
                            <SelectTrigger id="invite-role" className="w-full">
                                <SelectValue />
                            </SelectTrigger>
                            <SelectContent>
                                {grantable.map((candidate) => (
                                    <SelectItem key={candidate} value={candidate}>
                                        {candidate}
                                    </SelectItem>
                                ))}
                            </SelectContent>
                        </Select>
                        <RoleDescription role={role} />
                    </div>

                    {failure === null ? null : (
                        <p role="alert" className="text-destructive text-sm">
                            {failure}
                        </p>
                    )}

                    <div className="flex flex-wrap items-center justify-end gap-2 pt-2">
                        <Button
                            type="button"
                            variant="outline"
                            disabled={pending}
                            onClick={onClose}
                        >
                            Cancel
                        </Button>
                        <Button
                            type="submit"
                            disabled={pending || !emailCheck.success}
                        >
                            {pending ? 'Inviting…' : 'Invite person'}
                        </Button>
                    </div>
                </div>
            </Form>
        </FormSheet>
    )
}

function TransferSheet({
    targets,
    profiles,
    pending,
    onTransfer,
    onClose,
}: {
    targets: readonly Member[]
    profiles: ReturnType<typeof memberIdentities>
    pending: boolean
    onTransfer: (userId: string) => Promise<void>
    onClose: () => void
}) {
    const [userId, setUserId] = useState(targets[0]?.userId ?? '')
    const [failure, setFailure] = useState<string | null>(null)

    async function submit() {
        setFailure(null)
        if (userId === '') return
        try {
            await onTransfer(userId)
        } catch (error) {
            setFailure(describe(error))
        }
    }

    return (
        <FormSheet
            open
            onOpenChange={(open) => {
                if (!open) onClose()
            }}
            pending={pending}
            title="Transfer ownership"
            description="Ownership moves to one person and you become a maintainer. Only the owner can undo this, by taking it back."
            guard={{ initial: { userId: '' }, current: { userId } }}
            onDiscard={() => {
                confirmDiscardThenClose(onClose)
            }}
        >
            <Form onSubmit={() => void submit()} pending={pending}>
                <div className="space-y-4">
                    <div className="grid gap-2">
                        <Label htmlFor="transfer-target">New owner</Label>
                        <Select
                            value={userId}
                            disabled={pending}
                            onValueChange={setUserId}
                        >
                            <SelectTrigger
                                id="transfer-target"
                                className="w-full"
                            >
                                <SelectValue />
                            </SelectTrigger>
                            <SelectContent>
                                {targets.map((member) => (
                                    <SelectItem
                                        key={member.userId}
                                        value={member.userId}
                                    >
                                        {memberIdentity(member.userId, profiles)
                                            .name}
                                    </SelectItem>
                                ))}
                            </SelectContent>
                        </Select>
                    </div>

                    {failure === null ? null : (
                        <p role="alert" className="text-destructive text-sm">
                            {failure}
                        </p>
                    )}

                    <div className="flex flex-wrap items-center justify-end gap-2 pt-2">
                        <Button
                            type="button"
                            variant="outline"
                            disabled={pending}
                            onClick={onClose}
                        >
                            Cancel
                        </Button>
                        <Button
                            type="submit"
                            disabled={pending || userId === ''}
                        >
                            {pending ? 'Transferring…' : 'Transfer ownership'}
                        </Button>
                    </div>
                </div>
            </Form>
        </FormSheet>
    )
}

/** The invite API refuses an unknown account and a duplicate member; both are stated, not toasted raw. */
function inviteFailure(error: unknown): string {
    if (isDomainError(error, 'NOT_FOUND')) {
        return 'No account has that email. Create the account first, then invite it.'
    }
    if (isDomainError(error, 'CONFLICT')) {
        return 'That account is already a member of this project, or owns it.'
    }
    return describe(error)
}
