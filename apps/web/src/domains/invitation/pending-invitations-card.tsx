'use client'

import { Copy, MailPlus, RefreshCw, ShieldX } from 'lucide-react'
import { useState } from 'react'
import { toast } from 'sonner'

import { Badge } from '@n0safe-labs/ui/components/shadcn/badge'
import { Button } from '@n0safe-labs/ui/components/shadcn/button'
import {
    Card,
    CardContent,
    CardDescription,
    CardHeader,
    CardTitle,
} from '@n0safe-labs/ui/components/shadcn/card'

import { Time } from '@/components/dashboard/relative-time'
import { notify } from '@/lib/notify'

import {
    useCreateInvitation,
    useInvitations,
    useRevokeInvitation,
    type Invitation,
} from './hooks'

const STATUS_TONE: Record<
    Invitation['status'],
    'default' | 'secondary' | 'destructive' | 'outline'
> = {
    pending: 'default',
    used: 'secondary',
    expired: 'outline',
    revoked: 'destructive',
}

function inviteLink(token: string): string {
    return `${window.location.origin}/invite?token=${encodeURIComponent(token)}`
}

/**
 * The invitation ledger (`AUTH-065`).
 *
 * The API never returns a token from this list: the raw value exists only in the create answer, so the only copy action
 * here is on the link just minted. A token that cannot be re-read is what makes "shown once" true, and revoking is the
 * remedy for a link sent to the wrong address.
 */
export function PendingInvitationsCard() {
    const invitations = useInvitations()
    const create = useCreateInvitation()
    const revoke = useRevokeInvitation()
    const [freshLink, setFreshLink] = useState<{
        readonly email: string
        readonly link: string
    } | null>(null)
    const [busyId, setBusyId] = useState<string | null>(null)

    const rows = invitations.data?.data ?? []

    const reissue = (invite: Invitation) => {
        create.mutate(
            { email: invite.email, role: invite.role },
            {
                onSuccess: (issued) => {
                    setFreshLink({
                        email: issued.invitation.email,
                        link: inviteLink(issued.token),
                    })
                },
                onError: (error) => {
                    notify.failed(
                        'Could not create the invitation',
                        error.message
                    )
                },
            }
        )
    }

    const handleRevoke = (invite: Invitation) => {
        setBusyId(invite.id)
        revoke.mutate(
            { params: { id: invite.id } },
            {
                onSuccess: () => {
                    notify.done(
                        `Revoked the invitation for ${invite.email}`
                    )
                },
                onError: (error) => {
                    notify.failed(
                        `Could not revoke the invitation for ${invite.email}`,
                        error.message
                    )
                },
                onSettled: () => {
                    setBusyId(null)
                },
            }
        )
    }

    const copyFreshLink = async () => {
        if (freshLink === null) return
        try {
            await navigator.clipboard.writeText(freshLink.link)
            toast.success(`Link for ${freshLink.email} copied`)
        } catch {
            toast.error('Could not copy — select the link manually')
        }
    }

    return (
        <Card className="border-border/60 bg-card/40 backdrop-blur-xl">
            <CardHeader className="flex flex-row flex-wrap items-start justify-between gap-2">
                <div>
                    <CardTitle>Invitations</CardTitle>
                    <CardDescription>
                        Pending, used, expired and revoked invitations. A token
                        is shown once, when it is issued; this list never
                        repeats it.
                    </CardDescription>
                </div>
                <Button
                    type="button"
                    size="sm"
                    variant="outline"
                    disabled={invitations.isFetching}
                    onClick={() => {
                        void invitations.refetch()
                    }}
                >
                    <RefreshCw aria-hidden
                        className={`size-4 ${invitations.isFetching ? 'animate-spin' : ''}`}
                    />
                    Refresh
                </Button>
            </CardHeader>
            <CardContent className="space-y-3">
                {freshLink !== null && (
                    <div className="border-primary/40 bg-primary/5 space-y-2 rounded-md border p-3">
                        <p className="text-sm font-medium">
                            Copy this link for {freshLink.email} now — the token
                            is not shown again.
                        </p>
                        <div className="flex items-center gap-2">
                            <code className="bg-muted min-w-0 flex-1 overflow-x-auto rounded px-2 py-1 font-mono text-xs whitespace-nowrap">
                                {freshLink.link}
                            </code>
                            <Button
                                type="button"
                                size="sm"
                                variant="outline"
                                onClick={() => void copyFreshLink()}
                            >
                                <Copy aria-hidden className="size-4" />
                                Copy
                            </Button>
                        </div>
                        <Button
                            type="button"
                            size="sm"
                            variant="ghost"
                            onClick={() => {
                                setFreshLink(null)
                            }}
                        >
                            Done — discard
                        </Button>
                    </div>
                )}

                {invitations.isPending ? (
                    <p className="text-muted-foreground text-sm">
                        Loading invitations…
                    </p>
                ) : invitations.isError ? (
                    <p className="text-sm">
                        The invitation list could not be loaded:{' '}
                        {invitations.error.message}
                    </p>
                ) : rows.length === 0 ? (
                    <p className="text-muted-foreground text-sm">
                        No invitations yet. Invite someone with the “Invite
                        user” button.
                    </p>
                ) : (
                    <ul className="divide-border/50 divide-y">
                        {rows.map((invite) => (
                            <li
                                key={invite.id}
                                className="flex flex-wrap items-center justify-between gap-2 py-2"
                            >
                                <div className="min-w-0">
                                    <p className="truncate text-sm font-medium">
                                        {invite.email}
                                    </p>
                                    <p className="text-muted-foreground text-xs">
                                        role {invite.role} ·{' '}
                                        {invite.status === 'pending' ? (
                                            <>
                                                expires{' '}
                                                <Time
                                                    iso={invite.expiresAt}
                                                />
                                            </>
                                        ) : invite.status === 'used' ? (
                                            <>
                                                used{' '}
                                                <Time
                                                    iso={invite.usedAt}
                                                />
                                            </>
                                        ) : invite.status === 'revoked' ? (
                                            <>
                                                revoked{' '}
                                                <Time
                                                    iso={invite.revokedAt}
                                                />
                                            </>
                                        ) : (
                                            <>
                                                expired{' '}
                                                <Time
                                                    iso={invite.expiresAt}
                                                />
                                            </>
                                        )}
                                    </p>
                                </div>
                                <span className="flex shrink-0 items-center gap-2">
                                    <Badge
                                        variant={STATUS_TONE[invite.status]}
                                    >
                                        {invite.status}
                                    </Badge>
                                    {invite.status === 'pending' ? (
                                        <>
                                            <Button
                                                type="button"
                                                size="sm"
                                                variant="outline"
                                                disabled={create.isPending}
                                                title="Mint a new link for the same address; the old one stays valid until it expires"
                                                onClick={() => {
                                                    reissue(invite)
                                                }}
                                            >
                                                <MailPlus aria-hidden className="mr-1 size-4" />
                                                Re-send
                                            </Button>
                                            <Button
                                                type="button"
                                                size="sm"
                                                variant="ghost"
                                                disabled={busyId === invite.id}
                                                aria-label={`Revoke the invitation for ${invite.email}`}
                                                onClick={() => {
                                                    handleRevoke(invite)
                                                }}
                                            >
                                                <ShieldX aria-hidden className="mr-1 size-4" />
                                                Revoke
                                            </Button>
                                        </>
                                    ) : null}
                                </span>
                            </li>
                        ))}
                    </ul>
                )}
                <p className="text-muted-foreground text-xs">
                    Re-send mints another link; the previous one stays valid
                    until it expires. Revoke kills a link sent to the wrong
                    address immediately.
                </p>
            </CardContent>
        </Card>
    )
}
