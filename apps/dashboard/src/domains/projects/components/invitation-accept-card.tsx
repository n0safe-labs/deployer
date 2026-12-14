'use client'

import type { Route } from 'next'
import { usePathname, useRouter } from 'next/navigation'

import {
    Badge,
    Button,
    InlineAlert,
    Panel,
    Skeleton,
    Time,
    errorMessage,
} from '@deployer/ui/dashboard'

import { AppLink } from '@/lib/nav/app-link'
import { authClient, useSession } from '@/lib/auth'
import { Signin } from '@/routes'

import { useAcceptInvitation, useInvitationPreview } from '../hooks'
import { projectRoleLabel } from '../model'

/**
 * The invitation acceptance card (E02): what the copy link points at, and —
 * for a signed-in holder — the accept action.
 *
 * The preview comes from the token alone. Accepting requires a session for
 * the invited address; signed-out visitors get a sign-in link that returns
 * to this page. A successful accept joins the project and lands on it.
 */
export function InvitationAcceptCard({ token }: { token: string }) {
    const router = useRouter()
    const pathname = usePathname()
    const { data: session, isPending: sessionPending } = useSession()
    const preview = useInvitationPreview(token)
    const accept = useAcceptInvitation((result) => {
        router.push(`/projects/${result.projectId}` as Route)
    })

    if (preview.isPending) {
        return (
            <Panel title="Join a project" padded>
                <div aria-busy="true" className="space-y-3">
                    <Skeleton className="h-9 w-full" />
                    <Skeleton className="h-9 w-full" />
                    <Skeleton className="h-9 w-2/3" />
                </div>
            </Panel>
        )
    }

    if (preview.isError) {
        return (
            <Panel title="Join a project" padded>
                <InlineAlert
                    tone="danger"
                    title="This invitation link doesn’t work"
                    action={
                        <Button
                            size="sm"
                            onClick={() => void preview.refetch()}
                        >
                            Try again
                        </Button>
                    }
                >
                    {errorMessage(preview.error)} Check that you copied the
                    whole link, or ask whoever invited you to create a new one.
                </InlineAlert>
            </Panel>
        )
    }

    const invitation = preview.data

    if (!invitation.valid) {
        return (
            <Panel title={`Join ${invitation.projectName}`} padded>
                <div className="space-y-4">
                    <InlineAlert
                        tone="warn"
                        title="This invitation can’t be accepted"
                    >
                        {invitation.reason ??
                            'This link is no longer valid. It may have expired, been revoked, or already been used.'}
                    </InlineAlert>
                    <Button asChild variant="secondary">
                        <AppLink href="/projects">Go to your projects</AppLink>
                    </Button>
                </div>
            </Panel>
        )
    }

    const emailMismatch =
        session !== null &&
        session !== undefined &&
        session.user.email.trim().toLowerCase() !==
            invitation.email.trim().toLowerCase()

    return (
        <Panel
            title={`Join ${invitation.projectName}`}
            description="Accepting adds you to this project with the role below."
            padded
        >
            <div className="space-y-5">
                <dl className="grid gap-3 sm:grid-cols-2">
                    <div className="space-y-1">
                        <dt className="text-muted-foreground text-sm">
                            Project
                        </dt>
                        <dd className="font-medium">
                            {invitation.projectName}
                        </dd>
                    </div>
                    <div className="space-y-1">
                        <dt className="text-muted-foreground text-sm">Role</dt>
                        <dd>
                            <Badge>{projectRoleLabel(invitation.role)}</Badge>
                        </dd>
                    </div>
                    <div className="space-y-1">
                        <dt className="text-muted-foreground text-sm">
                            Invited email
                        </dt>
                        <dd className="font-medium break-all">
                            {invitation.email}
                        </dd>
                    </div>
                    <div className="space-y-1">
                        <dt className="text-muted-foreground text-sm">
                            Expires
                        </dt>
                        <dd className="font-medium">
                            <Time
                                value={invitation.expiresAt}
                                mode="absolute"
                            />
                        </dd>
                    </div>
                </dl>

                {sessionPending ? (
                    <div aria-busy="true" className="space-y-3">
                        <Skeleton className="h-9 w-full" />
                    </div>
                ) : session === null || session === undefined ? (
                    <>
                        <p className="text-muted-foreground text-sm">
                            Sign in with the invited address, then reopen this
                            link — sign-in returns you here to accept.
                        </p>
                        <Button asChild variant="primary" className="w-full">
                            <AppLink
                                href={Signin(undefined, {
                                    next:
                                        pathname ??
                                        `/projects/invitations/${token}`,
                                })}
                            >
                                Sign in to accept
                            </AppLink>
                        </Button>
                    </>
                ) : emailMismatch ? (
                    <>
                        <InlineAlert tone="warn" title="Wrong account">
                            This invitation is for {invitation.email}. You are
                            signed in as {session.user.email}. Sign out and sign
                            in with the invited address, then reopen this link.
                        </InlineAlert>
                        <Button
                            variant="secondary"
                            className="w-full"
                            onClick={() => {
                                void authClient.signOut()
                            }}
                        >
                            Sign out
                        </Button>
                    </>
                ) : (
                    <>
                        {accept.isError ? (
                            <InlineAlert
                                tone="danger"
                                title="Couldn’t accept the invitation"
                            >
                                {errorMessage(accept.error)}
                            </InlineAlert>
                        ) : null}
                        <Button
                            variant="primary"
                            className="w-full"
                            loading={accept.pending}
                            onClick={() => {
                                accept.mutate({ token })
                            }}
                        >
                            Accept invitation
                        </Button>
                    </>
                )}
            </div>
        </Panel>
    )
}
