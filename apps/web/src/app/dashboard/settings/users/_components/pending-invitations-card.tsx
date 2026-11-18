'use client'

import { Copy, MailPlus, RefreshCw } from 'lucide-react'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { toast } from 'sonner'

import { Badge } from '@n0safe-labs/ui/components/shadcn/badge'
import { Button } from '@n0safe-labs/ui/components/shadcn/button'

import { useNow } from '@/components/dashboard/use-now'
import {
    Card,
    CardContent,
    CardDescription,
    CardHeader,
    CardTitle,
} from '@n0safe-labs/ui/components/shadcn/card'

import { RelativeTime } from '@/app/dashboard/_components/relative-time'
import { authClient } from '@/lib/auth'

interface PendingInvite {
    id: string
    token: string
    email?: string
    role: string
    expiresAt: string | Date
}

const INVITE_KEY = ['invite', 'list', 'pending'] as const

function inviteLink(token: string): string {
    return `${window.location.origin}/invite?token=${encodeURIComponent(token)}`
}

/**
 * Pending platform invitations.
 *
 * `invite.list` is the API's own read, so this page never invents a "pending"
 * count. A new invitation for the same address is the resend path (the old link
 * stays valid until it expires); revoking before expiry is not exposed by the
 * API and is named instead of faked.
 */
export function PendingInvitationsCard() {
    const now = useNow()
    const queryClient = useQueryClient()
    const pending = useQuery({
        queryKey: INVITE_KEY,
        queryFn: async () => {
            const result = await authClient.invite.list({
                query: { status: 'pending' },
            })
            if (result.error)
                throw new Error(
                    result.error.message ?? 'Could not list invitations'
                )
            const invitations = (
                result.data as { invitations?: PendingInvite[] } | null
            )?.invitations
            return invitations ?? []
        },
    })

    const reissue = useMutation({
        mutationFn: async (invite: PendingInvite) => {
            if (invite.email === undefined)
                throw new Error('This invitation has no email to re-send')
            const result = await authClient.invite.create({
                email: invite.email,
                role: invite.role,
            })
            if (result.error)
                throw new Error(
                    result.error.message ?? 'Could not create the invitation'
                )
            return result.data
        },
        onSuccess: async (data) => {
            await queryClient.invalidateQueries({ queryKey: INVITE_KEY })
            const token = (data as { token?: string } | null)?.token
            if (token !== undefined) {
                await navigator.clipboard.writeText(inviteLink(token))
                toast.success('New invitation link copied')
            } else {
                toast.success('Invitation created')
            }
        },
        onError: (error: unknown) => {
            toast.error(
                error instanceof Error
                    ? error.message
                    : 'Could not re-send the invitation'
            )
        },
    })

    const copy = async (invite: PendingInvite) => {
        await navigator.clipboard.writeText(inviteLink(invite.token))
        toast.success(
            `Invitation link for ${invite.email ?? 'the invitee'} copied`
        )
    }

    return (
        <Card className="border-border/60 bg-card/40 backdrop-blur-xl">
            <CardHeader className="flex flex-row flex-wrap items-start justify-between gap-2">
                <div>
                    <CardTitle>Pending invitations</CardTitle>
                    <CardDescription>
                        Accounts created by invitation that have not set a
                        password yet. The link is shown to copy because no mail
                        transport is configured.
                    </CardDescription>
                </div>
                <Button
                    type="button"
                    size="sm"
                    variant="outline"
                    disabled={pending.isFetching}
                    onClick={() => {
                        void pending.refetch()
                    }}
                >
                    <RefreshCw
                        className={`size-4 ${pending.isFetching ? 'animate-spin' : ''}`}
                    />
                    Refresh
                </Button>
            </CardHeader>
            <CardContent>
                {pending.isPending ? (
                    <p className="text-muted-foreground text-sm">
                        Loading pending invitations…
                    </p>
                ) : pending.isError ? (
                    <p className="text-sm">
                        The invitation list could not be loaded:{' '}
                        {pending.error instanceof Error
                            ? pending.error.message
                            : 'the auth API did not answer.'}
                    </p>
                ) : pending.data.length === 0 ? (
                    <p className="text-muted-foreground text-sm">
                        No pending invitations. Invite someone with the “Invite
                        user” button.
                    </p>
                ) : (
                    <ul className="divide-border/50 divide-y">
                        {pending.data.map((invite) => {
                            const expired =
                                new Date(invite.expiresAt).getTime() <= now
                            return (
                                <li
                                    key={invite.id}
                                    className="flex flex-wrap items-center justify-between gap-2 py-2"
                                >
                                    <div className="min-w-0">
                                        <p className="truncate text-sm font-medium">
                                            {invite.email ?? invite.id}
                                        </p>
                                        <p className="text-muted-foreground text-xs">
                                            role {invite.role} ·{' '}
                                            {expired ? (
                                                'expired'
                                            ) : (
                                                <>
                                                    expires{' '}
                                                    <RelativeTime
                                                        value={invite.expiresAt}
                                                    />
                                                </>
                                            )}
                                        </p>
                                    </div>
                                    <span className="flex shrink-0 items-center gap-2">
                                        <Badge variant="outline">
                                            {expired ? 'expired' : 'pending'}
                                        </Badge>
                                        <Button
                                            type="button"
                                            size="sm"
                                            variant="outline"
                                            onClick={() => {
                                                void copy(invite)
                                            }}
                                        >
                                            <Copy className="mr-1 size-3.5" />
                                            Copy link
                                        </Button>
                                        <Button
                                            type="button"
                                            size="sm"
                                            variant="ghost"
                                            disabled={
                                                reissue.isPending ||
                                                invite.email === undefined
                                            }
                                            onClick={() => {
                                                reissue.mutate(invite)
                                            }}
                                            title="Create a new invitation link for the same address"
                                        >
                                            <MailPlus className="mr-1 size-3.5" />
                                            Re-send
                                        </Button>
                                    </span>
                                </li>
                            )
                        })}
                    </ul>
                )}
                <p className="text-muted-foreground mt-3 text-xs">
                    Re-send creates a new single-use link; the previous one
                    stays valid until it expires. Revoking an invitation before
                    expiry is not exposed by the API yet.
                </p>
            </CardContent>
        </Card>
    )
}
