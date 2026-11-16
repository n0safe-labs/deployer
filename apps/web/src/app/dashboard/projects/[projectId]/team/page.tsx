'use client'

import { useMemo, useState } from 'react'
import { toast } from 'sonner'

import {
    Card,
    CardContent,
    CardDescription,
    CardHeader,
    CardTitle,
} from '@n0safe-labs/ui/components/shadcn/card'

import { PageSkeleton } from '@/components/dashboard'
import {
    useInviteProjectCollaborator,
    useProjectCollaborators,
    useRemoveProjectCollaborator,
    useUpdateProjectCollaborator,
} from '@/domains/project/hooks'
import { useUserList } from '@/domains/user/hooks'
import { useCan } from '@/lib/access/permissions'
import {
    getErrorMessage,
    isDefinedORPCError,
    UNKNOWN_ORPC_ERROR_MESSAGE,
} from '@/lib/orpc/typed-errors'
import { AuthDashboardProjectsProjectIdTeam } from '@/routes'
import { useParams } from '@/routes/hooks'

import { ConfirmDialog } from '../../_components/ConfirmDialog'
import { ChangeRoleDialog } from '../../_components/team/ChangeRoleDialog'
import {
    InviteMemberDialog,
    type ProjectRole,
} from '../../_components/team/InviteMemberDialog'
import {
    InviteButton,
    MembersTable,
    type Member,
} from '../../_components/team/MembersTable'
import { InlineError } from '../../_components/workload/WorkloadStates'
import {
    UNDO_WINDOW_MS,
    countOwners,
    inviteRevokeUndo,
    memberIdentities,
    memberIdentity,
    memberState,
    memberSummary,
    roleChangeUndo,
    undoExpiresAt,
    undoWindowOpen,
} from '../_utils/team'

const errDescription = (err: unknown): string =>
    isDefinedORPCError(err) ? getErrorMessage(err) : UNKNOWN_ORPC_ERROR_MESSAGE

function ProjectTeamPage() {
    const { projectId } = useParams(AuthDashboardProjectsProjectIdTeam)
    const query = useProjectCollaborators(projectId)
    const invite = useInviteProjectCollaborator()
    const update = useUpdateProjectCollaborator()
    const remove = useRemoveProjectCollaborator()

    const [inviteOpen, setInviteOpen] = useState(false)
    const [removing, setRemoving] = useState<Member | null>(null)
    const [changing, setChanging] = useState<{
        member: Member
        role: ProjectRole
    } | null>(null)

    const members = useMemo<readonly Member[]>(
        () => query.data?.collaborators ?? [],
        [query.data]
    )
    const ownerCount = useMemo(() => countOwners(members), [members])

    // A collaborator row names only `userId`. Resolve names/emails/avatars from
    // the user list when the caller holds `user:list`; otherwise the table shows
    // a neutral label, never the raw id.
    const canReadUsers = useCan('user:list')
    const users = useUserList(
        { query: { limit: 100, offset: 0 } },
        { enabled: canReadUsers && members.length > 0 }
    )
    const profiles = useMemo(
        () => memberIdentities(users.data?.data ?? []),
        [users.data]
    )

    if (query.isLoading)
        return (
            <PageSkeleton blocks={1} withStrip={false} label="Loading team" />
        )
    if (query.error) {
        return (
            <InlineError
                title="Could not load the team"
                error={query.error}
                onRetry={() => {
                    void query.refetch()
                }}
            />
        )
    }

    return (
        <>
            <Card>
                <CardHeader className="flex flex-row flex-wrap items-center justify-between gap-2">
                    <div>
                        <CardTitle>Team</CardTitle>
                        <CardDescription>
                            {memberSummary(members)} — who can see and change
                            this project, and with which role.
                        </CardDescription>
                    </div>
                    <InviteButton
                        onClick={() => {
                            setInviteOpen(true)
                        }}
                    />
                </CardHeader>
                <CardContent>
                    <MembersTable
                        members={members}
                        profiles={profiles}
                        ownerCount={ownerCount}
                        updatingUserId={
                            update.isPending
                                ? update.variables.params.userId
                                : null
                        }
                        onChangeRole={(member, role) => {
                            setChanging({ member, role })
                        }}
                        onRemove={setRemoving}
                        onInvite={() => {
                            setInviteOpen(true)
                        }}
                    />
                </CardContent>
            </Card>

            {inviteOpen ? (
                <InviteMemberDialog
                    pending={invite.isPending}
                    onClose={() => {
                        setInviteOpen(false)
                    }}
                    onInvite={async (email: string, role: ProjectRole) => {
                        try {
                            await invite.mutateAsync({
                                params: { id: projectId },
                                body: { email, role },
                            })
                            toast.success('Invitation sent')
                            setInviteOpen(false)
                        } catch (err) {
                            toast.error('Failed to send invitation', {
                                description: errDescription(err),
                            })
                        }
                    }}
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
                        const name = memberIdentity(
                            target.userId,
                            profiles
                        ).name
                        const nextRole = changing.role
                        const before = target.role
                        void update
                            .mutateAsync({
                                params: {
                                    id: projectId,
                                    userId: target.userId,
                                },
                                body: { role: nextRole },
                            })
                            .then(() => {
                                const undo = roleChangeUndo(before, nextRole)
                                const expiresAt = undoExpiresAt(Date.now())
                                setChanging(null)
                                toast.success(
                                    `Role changed: ${name} is now ${nextRole}`,
                                    {
                                        description: undo.canUndo
                                            ? undo.explanation
                                            : undefined,
                                        duration: UNDO_WINDOW_MS,
                                        action: undo.canUndo
                                            ? {
                                                  label: 'Undo',
                                                  onClick: () => {
                                                      if (
                                                          !undoWindowOpen(
                                                              expiresAt,
                                                              Date.now()
                                                          )
                                                      )
                                                          return
                                                      void update
                                                          .mutateAsync({
                                                              params: {
                                                                  id: projectId,
                                                                  userId: target.userId,
                                                              },
                                                              body: {
                                                                  role: before as ProjectRole,
                                                              },
                                                          })
                                                          .then(() => {
                                                              toast.success(
                                                                  `Role restored: ${name} is ${before} again`
                                                              )
                                                          })
                                                          .catch(
                                                              (
                                                                  err: unknown
                                                              ) => {
                                                                  toast.error(
                                                                      'Could not undo the role change',
                                                                      {
                                                                          description:
                                                                              errDescription(
                                                                                  err
                                                                              ),
                                                                      }
                                                                  )
                                                              }
                                                          )
                                                  },
                                              }
                                            : undefined,
                                    }
                                )
                            })
                            .catch((err: unknown) => {
                                toast.error('Failed to update role', {
                                    description: errDescription(err),
                                })
                            })
                    }}
                />
            ) : null}
            {removing ? (
                <ConfirmDialog
                    title={
                        memberState(removing) === 'pending'
                            ? 'Revoke invitation'
                            : 'Remove member'
                    }
                    objectName={memberIdentity(removing.userId, profiles).name}
                    consequence={
                        memberState(removing) === 'pending'
                            ? 'the pending invitation is withdrawn and they are removed from this list. They can be invited again later.'
                            : 'loses access to this project immediately. They can be invited again later.'
                    }
                    confirmLabel={
                        memberState(removing) === 'pending'
                            ? 'Revoke invitation'
                            : 'Remove member'
                    }
                    pending={remove.isPending}
                    onClose={() => {
                        setRemoving(null)
                    }}
                    onConfirm={() => {
                        const member = removing
                        const pending = memberState(member) === 'pending'
                        const identity = memberIdentity(member.userId, profiles)
                        void remove
                            .mutateAsync({
                                params: {
                                    id: projectId,
                                    userId: member.userId,
                                },
                            })
                            .then(() => {
                                setRemoving(null)
                                if (!pending) {
                                    toast.success('Member removed', {
                                        description: `${identity.name} no longer has access to this project.`,
                                    })
                                    return
                                }

                                const undo = inviteRevokeUndo({
                                    email: identity.email,
                                    role: member.role,
                                })
                                if (!undo.canUndo) {
                                    toast.success(
                                        `Invitation revoked: ${identity.name} cannot join with that invite`,
                                        {
                                            description: undo.explanation,
                                            duration: UNDO_WINDOW_MS,
                                        }
                                    )
                                    return
                                }

                                const expiresAt = undoExpiresAt(Date.now())
                                toast.success(
                                    `Invitation revoked: ${identity.name} cannot join with that invite`,
                                    {
                                        description: undo.explanation,
                                        duration: UNDO_WINDOW_MS,
                                        action: {
                                            label: 'Undo',
                                            onClick: () => {
                                                if (
                                                    !undoWindowOpen(
                                                        expiresAt,
                                                        Date.now()
                                                    )
                                                )
                                                    return
                                                void invite
                                                    .mutateAsync({
                                                        params: {
                                                            id: projectId,
                                                        },
                                                        body: {
                                                            email: identity.email as string,
                                                            role: member.role as ProjectRole,
                                                        },
                                                    })
                                                    .then(() => {
                                                        toast.success(
                                                            `Invitation restored: ${identity.name} can join as ${member.role}`
                                                        )
                                                    })
                                                    .catch((err: unknown) => {
                                                        toast.error(
                                                            'Could not restore the invitation',
                                                            {
                                                                description:
                                                                    errDescription(
                                                                        err
                                                                    ),
                                                            }
                                                        )
                                                    })
                                            },
                                        },
                                    }
                                )
                            })
                            .catch((err: unknown) => {
                                toast.error(
                                    pending
                                        ? 'Failed to revoke invitation'
                                        : 'Failed to remove member',
                                    { description: errDescription(err) }
                                )
                            })
                    }}
                />
            ) : null}
        </>
    )
}

export default AuthDashboardProjectsProjectIdTeam.Route(ProjectTeamPage)
