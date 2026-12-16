'use client'

import { RefreshCw } from 'lucide-react'

import {
    Badge,
    Button,
    NotChecked,
    Panel,
    ReadError,
    SkeletonRows,
    Time,
} from '@deployer/ui/dashboard'

import { useReleaseApprovals } from '@/domains/releases/hooks'
import { approvalProgressLabel } from '@/domains/releases/models'
import { AppLink } from '@/lib/nav/app-link'
import { AccessInvitations, ReleasesReleaseId } from '@/routes'

/**
 * Production releases that are parked until a person approves them. It sits above the ledger
 * because a parked release blocks work; nothing renders when the queue was read and is empty.
 */
export function ApprovalsPanel() {
    const query = useReleaseApprovals()
    const data = query.data
    const retry = () => void query.refetch()

    if (query.isPending) {
        return (
            <Panel title="Waiting for approval">
                <SkeletonRows rows={2} />
            </Panel>
        )
    }
    if (query.isError && !data) {
        return (
            <Panel title="Waiting for approval">
                <ReadError
                    what="the deployments waiting for approval"
                    onRetry={retry}
                />
            </Panel>
        )
    }
    if (!data) return null

    const unread = data.notChecked.includes('approvals')
    if (!unread && data.items.length === 0 && data.notChecked.length === 0)
        return null

    return (
        <Panel
            title="Waiting for approval"
            meta={unread ? undefined : `${String(data.items.length)} waiting`}
            actions={
                <Button
                    size="sm"
                    variant="secondary"
                    loading={query.isFetching}
                    onClick={retry}
                >
                    <RefreshCw aria-hidden />
                    Refresh
                </Button>
            }
        >
            {data.notChecked.length > 0 ? (
                <div className="px-4 pt-3">
                    <NotChecked
                        sources={data.notChecked.map((source) =>
                            source === 'approvals'
                                ? 'approvals'
                                : source === 'services'
                                  ? 'service names'
                                  : 'requesters'
                        )}
                        onRetry={retry}
                    />
                </div>
            ) : null}
            <ul className="divide-border divide-y">
                {data.items.map((item) => (
                    <li
                        key={item.id}
                        className="flex flex-wrap items-center justify-between gap-3 px-4 py-3"
                    >
                        <div className="min-w-0 space-y-1">
                            <p className="truncate font-medium">
                                {item.serviceName ?? 'A service'} in{' '}
                                {item.environment}
                            </p>
                            <p className="text-muted-foreground text-sm">
                                {item.requestedByYou
                                    ? 'You asked for this deployment'
                                    : `Asked by ${item.requestedByName ?? 'someone'}`}
                                , expires <Time value={item.expiresAt} />
                            </p>
                        </div>
                        <div className="flex items-center gap-2">
                            <div className="space-y-1 text-right">
                                <Badge>{approvalProgressLabel(item)}</Badge>
                                <p className="text-muted-foreground text-xs">
                                    Needs a {item.requiredRole}
                                </p>
                            </div>
                            <Button asChild variant="secondary" size="sm">
                                <AppLink
                                    href={ReleasesReleaseId({
                                        releaseId: item.releaseId,
                                    })}
                                >
                                    Review deployment
                                </AppLink>
                            </Button>
                        </div>
                    </li>
                ))}
            </ul>
            {data.items.some(
                (item) => item.requestedByYou && !item.canApprove
            ) ? (
                <p className="text-muted-foreground border-border border-t px-4 py-3 text-sm">
                    You cannot approve your own request.{' '}
                    <AppLink
                        href={AccessInvitations()}
                        className="text-foreground font-medium underline underline-offset-2"
                    >
                        Invite a second approver
                    </AppLink>
                    . A sole project member can approve their own request from
                    the deployment page.
                </p>
            ) : null}
            {data.items.some(
                (item) => item.requestedByYou && item.canApprove
            ) ? (
                <p className="text-muted-foreground border-border border-t px-4 py-3 text-sm">
                    You are the only member of this project, so you can approve
                    your own request from the deployment page.
                </p>
            ) : null}
        </Panel>
    )
}
