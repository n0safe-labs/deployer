'use client'

import { RefreshCw, ShieldAlert } from 'lucide-react'
import { useMemo } from 'react'
import { toast } from 'sonner'

import {
    Alert,
    AlertDescription,
    AlertTitle,
} from '@n0safe-labs/ui/components/shadcn/alert'
import { Badge } from '@n0safe-labs/ui/components/shadcn/badge'
import { Button } from '@n0safe-labs/ui/components/shadcn/button'
import {
    Card,
    CardContent,
    CardDescription,
    CardHeader,
    CardTitle,
} from '@n0safe-labs/ui/components/shadcn/card'
import { Skeleton } from '@n0safe-labs/ui/components/shadcn/skeleton'

import { PageErrorState, PageHeader } from '@/components/dashboard'
import { ApprovalCard } from '@/domains/approvals/components/approval-card'
import { AwaitingApprovalBanner } from '@/domains/approvals/components/awaiting-approval-banner'
import {
    useDecideApproval,
    usePendingApprovals,
} from '@/domains/approvals/hooks'
import { useCan } from '@/lib/access/permissions'
import { useSession } from '@/lib/auth'
import { getErrorMessage } from '@/lib/orpc/typed-errors'

/**
 * Settings → Approvals (`SEC-072`, WEB-045).
 *
 * A request is consent for ONE exact action: the digest shown on the card is what
 * the guard checks, so approving it cannot be replayed for a different resource.
 * Deciding needs `approval:approve` and a fresh passkey proof; the API refuses your
 * own requests, so they appear in "Your requests" without buttons.
 */
function SettingsApprovalsPage() {
    const canRead = useCan('approval:read')
    const canApprove = useCan('approval:approve')
    const query = usePendingApprovals({ enabled: canRead })
    const decide = useDecideApproval()
    const { data: session } = useSession()
    const rows = useMemo(() => query.data?.data ?? [], [query.data])

    const userId = session?.user.id
    // The list is every pending request; "waiting for approval" is the caller's own
    // slice of it. There is no per-requester filter in the contract.
    const mine = useMemo(
        () =>
            userId === undefined
                ? []
                : rows.filter((request) => request.requesterId === userId),
        [rows, userId]
    )
    const queue = useMemo(
        () =>
            userId === undefined
                ? rows
                : rows.filter((request) => request.requesterId !== userId),
        [rows, userId]
    )

    if (!canRead) {
        return (
            <Alert>
                <ShieldAlert className="size-4" />
                <AlertTitle>Not for this account</AlertTitle>
                <AlertDescription>
                    Seeing approval requests needs the{' '}
                    <code>approval:read</code> capability.
                </AlertDescription>
            </Alert>
        )
    }

    const act = (id: string, decision: 'approve' | 'deny') => {
        decide.mutate(
            { params: { id }, body: { decision } },
            {
                onSuccess: () => {
                    toast.success(
                        decision === 'approve' ? 'Approved' : 'Denied'
                    )
                    void query.refetch()
                },
                onError: (error) => {
                    toast.error(getErrorMessage(error))
                },
            }
        )
    }

    return (
        <div className="space-y-6">
            <PageHeader
                eyebrow="Settings"
                title="Approvals"
                description="Actions somebody could not do alone, waiting for a second person. An approval is bound to the exact action shown; it is single-use and expires on its own."
                badge={
                    <Badge variant="secondary">{queue.length} pending</Badge>
                }
                actions={
                    <Button
                        variant="outline"
                        size="icon"
                        onClick={() => void query.refetch()}
                        disabled={query.isFetching}
                        aria-label="Refresh approvals"
                    >
                        <RefreshCw
                            className={`size-4 ${query.isFetching ? 'animate-spin' : ''}`}
                        />
                    </Button>
                }
            />

            <AwaitingApprovalBanner
                count={queue.length}
                canApprove={canApprove}
            />

            {query.isError ? (
                <PageErrorState
                    title="Could not read the approval queue"
                    message={getErrorMessage(query.error)}
                    onRetry={() => void query.refetch()}
                />
            ) : (
                <>
                    <Card>
                        <CardHeader>
                            <CardTitle>Waiting for you</CardTitle>
                            <CardDescription>
                                {canApprove
                                    ? 'Approving asks for a passkey tap within five minutes. Rejecting needs none.'
                                    : 'You can see the queue, but deciding needs approval:approve.'}
                            </CardDescription>
                        </CardHeader>
                        <CardContent className="space-y-3">
                            {query.isLoading ? (
                                Array.from({ length: 3 }, (_, index) => (
                                    <Skeleton
                                        key={index}
                                        className="h-24 w-full"
                                    />
                                ))
                            ) : queue.length === 0 ? (
                                <p className="text-muted-foreground py-6 text-center text-sm">
                                    Nothing is waiting on you. Requests you
                                    filed yourself are listed below.
                                </p>
                            ) : (
                                queue.map((request) => (
                                    <ApprovalCard
                                        key={request.id}
                                        request={request}
                                        canApprove={canApprove}
                                        isSelf={false}
                                        onDecide={act}
                                        busy={decide.isPending}
                                    />
                                ))
                            )}
                        </CardContent>
                    </Card>

                    {mine.length > 0 ? (
                        <Card>
                            <CardHeader>
                                <CardTitle>Your requests</CardTitle>
                                <CardDescription>
                                    Waiting for another approver. An approval
                                    you filed cannot be granted by you.
                                </CardDescription>
                            </CardHeader>
                            <CardContent className="space-y-3">
                                {mine.map((request) => (
                                    <ApprovalCard
                                        key={request.id}
                                        request={request}
                                        canApprove={canApprove}
                                        isSelf
                                        onDecide={act}
                                        busy={decide.isPending}
                                    />
                                ))}
                            </CardContent>
                        </Card>
                    ) : null}
                </>
            )}

            <p className="text-muted-foreground text-xs">
                A gated deploy is refused by the API today, not queued as an
                awaiting-approval deployment, so this inbox is the only way to
                see a request. The service-header banner is exported from{' '}
                <code>
                    @/domains/approvals/components/awaiting-approval-banner
                </code>{' '}
                for the projects owner to mount.
            </p>
        </div>
    )
}

export { SettingsApprovalsPage as SettingsApprovalsView }
