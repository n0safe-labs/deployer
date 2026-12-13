'use client'

import { useParams, useRouter } from 'next/navigation'
import { useState, type ReactNode } from 'react'

import {
    Button,
    ConfirmDialog,
    InlineAlert,
    Logo,
    Skeleton,
    Time,
    errorMessage,
} from '@deployer/ui/dashboard'

import {
    invitationStatusHint,
    invitationStatusLabel,
} from '@/domains/organizations/format'
import {
    useAcceptInvitation,
    useDeclineInvitation,
} from '@/domains/organizations/hooks'
import { AppLink } from '@/lib/nav/app-link'
import { authClient, useSession } from '@/lib/auth'
import { organizations } from '@/domains/organizations/client'
import { useQuery } from '@/lib/query/tanstack'
import { OrgInviteToken, Organizations, Signin } from '@/routes'

function Shell({ children }: { children: ReactNode }) {
    return (
        <div className="grid min-h-dvh md:grid-cols-[minmax(0,5fr)_minmax(0,6fr)]">
            <div className="bg-sidebar text-sidebar-foreground hidden flex-col justify-between p-10 md:flex">
                <Logo tone="on-ink" className="h-8" />
                <p className="font-display text-sidebar-primary max-w-[14ch] text-5xl leading-[1.05] font-semibold">
                    One tenant. Every service.
                </p>
            </div>
            <div className="grid place-items-center px-6 py-12">
                <div className="w-full max-w-sm space-y-8">{children}</div>
            </div>
        </div>
    )
}

function Heading({ title, children }: { title: string; children?: ReactNode }) {
    return (
        <div className="space-y-1">
            <h1 className="font-display text-[28px] leading-8 font-bold">
                {title}
            </h1>
            {children ? (
                <p className="text-muted-foreground">{children}</p>
            ) : null}
        </div>
    )
}

/**
 * Where an organization invitation link lands. PUBLIC: it lives outside `(app)`, so no auth gate
 * runs here, and the single-use token in the address is the only credential. The preview names
 * only what the page greets the person with; accepting or declining requires a session and
 * identity decides whether the token still allows it.
 */
export default function OrganizationInvitePage() {
    const router = useRouter()
    const params = useParams<{ token: string }>()
    const token = params.token
    const { data: session, isPending: sessionPending } = useSession()
    const [declined, setDeclined] = useState(false)
    const [confirmingDecline, setConfirmingDecline] = useState(false)

    const preview = useQuery({
        ...organizations.invitationPreview.queryOptions({
            input: { params: { token } },
        }),
        retry: false,
    })
    const accept = useAcceptInvitation(() => {
        router.replace(Organizations())
        router.refresh()
    })
    const decline = useDeclineInvitation(() => {
        setConfirmingDecline(false)
        setDeclined(true)
    })

    if (declined) {
        return (
            <Shell>
                <Heading title="Invitation declined" />
                <InlineAlert tone="info" title="You declined the invitation">
                    The link no longer works, and the organization's members
                    have not been changed.
                </InlineAlert>
                {session === null ? null : (
                    <Button asChild variant="secondary" className="w-full">
                        <AppLink href={Organizations()}>
                            Go to your organizations
                        </AppLink>
                    </Button>
                )}
            </Shell>
        )
    }

    if (preview.isPending) {
        return (
            <Shell>
                <Heading title="Join an organization" />
                <div aria-busy="true" className="space-y-4">
                    <Skeleton className="h-9 w-full" />
                    <Skeleton className="h-9 w-full" />
                    <Skeleton className="h-9 w-full" />
                </div>
            </Shell>
        )
    }

    if (preview.isError) {
        return (
            <Shell>
                <Heading title="Join an organization" />
                <InlineAlert
                    tone="danger"
                    title="This link doesn’t work"
                    action={
                        <Button
                            variant="secondary"
                            onClick={() => void preview.refetch()}
                        >
                            Try again
                        </Button>
                    }
                >
                    We couldn’t find an invitation for this link. Check that you
                    copied the whole address, or ask whoever invited you to send
                    a new one.
                </InlineAlert>
            </Shell>
        )
    }

    const invitation = preview.data

    if (invitation.state !== 'pending') {
        return (
            <Shell>
                <Heading title={`Join ${invitation.organizationName}`} />
                <InlineAlert
                    tone={invitation.state === 'accepted' ? 'info' : 'warn'}
                    title={invitationStatusLabel(invitation.state)}
                >
                    {invitationStatusHint(invitation.state)}
                </InlineAlert>
                {session === null ? (
                    <Button asChild variant="secondary" className="w-full">
                        <AppLink
                            href={Signin(undefined, {
                                next: OrgInviteToken({ token }),
                            })}
                        >
                            Go to sign in
                        </AppLink>
                    </Button>
                ) : (
                    <Button asChild variant="secondary" className="w-full">
                        <AppLink href={Organizations()}>
                            Go to your organizations
                        </AppLink>
                    </Button>
                )}
            </Shell>
        )
    }

    const emailMismatch =
        session !== null &&
        session.user.email.trim().toLowerCase() !==
            invitation.email.trim().toLowerCase()

    return (
        <Shell>
            <Heading title={`Join ${invitation.organizationName}`}>
                You were invited to join {invitation.organizationName} as{' '}
                {invitation.roleLabel}. This link works until{' '}
                <Time value={invitation.expiresAt} mode="absolute" />.
            </Heading>

            {sessionPending ? (
                <div aria-busy="true" className="space-y-3">
                    <Skeleton className="h-9 w-full" />
                    <Skeleton className="h-9 w-full" />
                </div>
            ) : session === null ? (
                <>
                    <p className="text-muted-foreground text-sm">
                        Sign in with the address this invitation was sent to,{' '}
                        <span className="text-foreground font-medium">
                            {invitation.email}
                        </span>
                        .
                    </p>
                    <Button asChild variant="primary" className="w-full">
                        <AppLink
                            href={Signin(undefined, {
                                next: OrgInviteToken({ token }),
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
                        signed in as {session.user.email}. Sign out and sign in
                        with the invited address.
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
                    {accept.error ? (
                        <InlineAlert
                            tone="danger"
                            title="Couldn’t accept the invitation"
                        >
                            {errorMessage(accept.error)}
                        </InlineAlert>
                    ) : null}
                    <div className="space-y-3">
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
                        <Button
                            className="w-full"
                            disabled={accept.pending}
                            onClick={() => {
                                setConfirmingDecline(true)
                            }}
                        >
                            Decline
                        </Button>
                    </div>
                    <ConfirmDialog
                        open={confirmingDecline}
                        onOpenChange={setConfirmingDecline}
                        title={`Decline the invitation to ${invitation.organizationName}?`}
                        consequence="The invitation is marked declined and the link stops working. An owner or admin can invite you again."
                        confirmLabel="Decline invitation"
                        pending={decline.pending}
                        onConfirm={() => decline.mutateAsync({ token })}
                    />
                </>
            )}
        </Shell>
    )
}
