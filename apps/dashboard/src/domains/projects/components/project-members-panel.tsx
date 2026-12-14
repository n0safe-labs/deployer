'use client'

import { Check, Copy, UserPlus, X } from 'lucide-react'
import { useState, type SyntheticEvent } from 'react'

import {
    Badge,
    Button,
    Field,
    InlineAlert,
    Panel,
    Select,
    SkeletonRows,
    TextInput,
    Time,
    errorMessage,
    toast,
} from '@deployer/ui/dashboard'

import {
    useInviteMember,
    useProjectInvitations,
    useProjectMembers,
    useRevokeInvitation,
} from '../hooks'
import {
    ASSIGNABLE_ROLE_OPTIONS,
    permissionSummary,
    projectRoleLabel,
    type AssignableProjectRole,
} from '../model'

/**
 * The project's members and its copy-link invitations (E02).
 *
 * Inviting mints a single-use link that is returned exactly once: no email
 * is sent, so after a successful invite the panel shows the link in a
 * read-only field with a Copy button and its expiry, and says so plainly.
 * The pending-invitation list never carries a token.
 */
export function ProjectMembersPanel({
    projectId,
    archived = false,
}: {
    projectId: string
    archived?: boolean
}) {
    const members = useProjectMembers(projectId)
    const invitations = useProjectInvitations(projectId)
    const [email, setEmail] = useState('')
    const [emailError, setEmailError] = useState<string | undefined>(undefined)
    const [role, setRole] = useState<AssignableProjectRole>('member')
    const [issued, setIssued] = useState<{
        acceptPath: string
        expiresAt: string
    } | null>(null)
    const [copied, setCopied] = useState(false)
    const invite = useInviteMember((result) => {
        setIssued({
            acceptPath: result.acceptPath,
            expiresAt: result.invitation.expiresAt,
        })
        setEmail('')
        setCopied(false)
    })
    const revoke = useRevokeInvitation()

    const inviteUrl =
        issued === null ? '' : `${window.location.origin}${issued.acceptPath}`

    async function copyLink() {
        if (issued === null) return
        try {
            await navigator.clipboard.writeText(
                `${window.location.origin}${issued.acceptPath}`
            )
            setCopied(true)
            toast.success('Invitation link copied')
            setTimeout(() => {
                setCopied(false)
            }, 1500)
        } catch {
            toast.error('Couldn’t copy the link', {
                description:
                    'Copy the link from the field above by hand, or try again.',
            })
        }
    }

    function submit(event: SyntheticEvent<HTMLFormElement>) {
        event.preventDefault()
        const trimmed = email.trim()
        if (trimmed === '' || !/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(trimmed)) {
            setEmailError('Enter a valid email address.')
            return
        }
        setEmailError(undefined)
        invite.mutate({ projectId, email: trimmed, role })
    }

    const memberRows = members.data?.members ?? []
    const invitationRows = invitations.data?.invitations ?? []

    return (
        <Panel
            title="Members"
            description="Collaborators on this project and the invitation links that add them."
            padded
        >
            <div className="space-y-6">
                <section aria-label="Project members" className="space-y-3">
                    <h3 className="font-medium">Members</h3>
                    {members.isPending ? (
                        <SkeletonRows rows={3} />
                    ) : members.isError ? (
                        <InlineAlert
                            tone="danger"
                            title="Couldn’t read members"
                            action={
                                <Button
                                    size="sm"
                                    onClick={() => void members.refetch()}
                                >
                                    Try again
                                </Button>
                            }
                        >
                            {errorMessage(members.error)}
                        </InlineAlert>
                    ) : memberRows.length === 0 ? (
                        <p className="text-muted-foreground text-sm">
                            No collaborator rows were returned for this project
                            yet.
                        </p>
                    ) : (
                        <ul className="divide-border divide-y">
                            {memberRows.map((member) => (
                                <li
                                    key={member.id}
                                    className="flex flex-wrap items-center justify-between gap-x-4 gap-y-2 py-3"
                                >
                                    <div className="min-w-0 space-y-1">
                                        <p className="font-medium break-all">
                                            {member.userId}
                                        </p>
                                        <p className="text-muted-foreground text-sm">
                                            {permissionSummary(
                                                member.permissions
                                            )}
                                        </p>
                                        <p className="text-muted-foreground text-sm">
                                            Invited{' '}
                                            <Time value={member.invitedAt} />
                                            {' · '}
                                            {member.acceptedAt === null ? (
                                                'Not accepted yet'
                                            ) : (
                                                <>
                                                    Accepted{' '}
                                                    <Time
                                                        value={
                                                            member.acceptedAt
                                                        }
                                                    />
                                                </>
                                            )}
                                        </p>
                                    </div>
                                    <Badge>
                                        {projectRoleLabel(member.role)}
                                    </Badge>
                                </li>
                            ))}
                        </ul>
                    )}
                </section>

                <section aria-label="Invite a member" className="space-y-3">
                    <h3 className="font-medium">Invite a member</h3>
                    {archived ? (
                        <InlineAlert tone="info" title="Project archived">
                            Restore this project before inviting new members.
                        </InlineAlert>
                    ) : null}
                    <form
                        onSubmit={submit}
                        className="grid gap-4 sm:grid-cols-[minmax(0,1fr)_minmax(0,1fr)_auto] sm:items-end"
                    >
                        <Field
                            label="Email address"
                            error={emailError}
                            required
                        >
                            <TextInput
                                type="email"
                                autoComplete="email"
                                placeholder="person@example.com"
                                value={email}
                                disabled={archived || invite.pending}
                                onChange={(event) => {
                                    setEmail(event.target.value)
                                }}
                            />
                        </Field>
                        <Field
                            label="Role"
                            hint="Ownership is transferred, never invited."
                        >
                            <Select
                                value={role}
                                disabled={archived || invite.pending}
                                onValueChange={(value) => {
                                    const next = ASSIGNABLE_ROLE_OPTIONS.find(
                                        (option) => option.value === value
                                    )?.value
                                    if (next !== undefined) setRole(next)
                                }}
                                options={ASSIGNABLE_ROLE_OPTIONS}
                            />
                        </Field>
                        <Button
                            type="submit"
                            variant="primary"
                            iconStart={<UserPlus aria-hidden />}
                            loading={invite.pending}
                            disabled={archived}
                        >
                            Create invitation link
                        </Button>
                    </form>

                    {issued === null ? null : (
                        <div className="space-y-3">
                            <Field
                                label="Invitation link (shown once)"
                                hint="This link is shown only now. If you close it without copying, create a new invitation."
                            >
                                <TextInput
                                    mono
                                    readOnly
                                    value={inviteUrl}
                                    onFocus={(event) => {
                                        event.target.select()
                                    }}
                                />
                            </Field>
                            <p className="text-sm">
                                No email was sent. Copy this link and share it —
                                it is single-use and expires{' '}
                                <Time value={issued.expiresAt} />.
                            </p>
                            <div className="flex flex-wrap gap-2">
                                <Button
                                    iconStart={
                                        copied ? (
                                            <Check aria-hidden />
                                        ) : (
                                            <Copy aria-hidden />
                                        )
                                    }
                                    aria-label="Copy invitation link"
                                    onClick={() => void copyLink()}
                                >
                                    {copied ? 'Copied' : 'Copy link'}
                                </Button>
                                <Button
                                    variant="quiet"
                                    onClick={() => {
                                        setIssued(null)
                                        setCopied(false)
                                    }}
                                >
                                    Done
                                </Button>
                            </div>
                        </div>
                    )}
                </section>

                <section
                    aria-label="Outstanding invitations"
                    className="space-y-3"
                >
                    <h3 className="font-medium">Outstanding invitations</h3>
                    {invitations.isPending ? (
                        <SkeletonRows rows={2} />
                    ) : invitations.isError ? (
                        <InlineAlert
                            tone="danger"
                            title="Couldn’t read invitations"
                            action={
                                <Button
                                    size="sm"
                                    onClick={() => void invitations.refetch()}
                                >
                                    Try again
                                </Button>
                            }
                        >
                            {errorMessage(invitations.error)}
                        </InlineAlert>
                    ) : invitationRows.length === 0 ? (
                        <p className="text-muted-foreground text-sm">
                            No outstanding invitations.
                        </p>
                    ) : (
                        <ul className="divide-border divide-y">
                            {invitationRows.map((invitation) => (
                                <li
                                    key={invitation.id}
                                    className="flex flex-wrap items-center justify-between gap-x-4 gap-y-2 py-3"
                                >
                                    <div className="min-w-0 space-y-1">
                                        <p className="font-medium break-all">
                                            {invitation.email}
                                        </p>
                                        <p className="text-muted-foreground text-sm">
                                            Expires{' '}
                                            <Time
                                                value={invitation.expiresAt}
                                            />{' '}
                                            · Invited by{' '}
                                            <span className="break-all">
                                                {invitation.invitedBy}
                                            </span>
                                        </p>
                                    </div>
                                    <div className="flex items-center gap-2">
                                        <Badge>
                                            {projectRoleLabel(invitation.role)}
                                        </Badge>
                                        <Button
                                            size="sm"
                                            iconStart={<X aria-hidden />}
                                            loading={
                                                revoke.pending &&
                                                revoke.variables
                                                    ?.invitationId ===
                                                    invitation.id
                                            }
                                            onClick={() => {
                                                revoke.mutate({
                                                    projectId,
                                                    invitationId: invitation.id,
                                                })
                                            }}
                                        >
                                            Revoke
                                        </Button>
                                    </div>
                                </li>
                            ))}
                        </ul>
                    )}
                </section>
            </div>
        </Panel>
    )
}
