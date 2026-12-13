'use client'

import { RefreshCw } from 'lucide-react'
import { useRef } from 'react'

import {
    Button,
    EmptyState,
    InlineAlert,
    NotChecked,
    PageFrame,
    PageHeader,
    ReadError,
    SkeletonCard,
    StatusMark,
    Time,
} from '@deployer/ui/dashboard'

import { useReleaseApprovals } from '@/domains/releases/hooks'
import { approvalProgressLabel } from '@/domains/releases/models'
import { AppLink } from '@/lib/nav/app-link'
import { useOnline } from '@/lib/offline/use-online'
import { param } from '@/lib/url-state/search-params/search-params'
import { useUrlState } from '@/lib/url-state/use-search-param'
import { Releases } from '@/routes'

import { approvalStateMark } from './_components/approval-model'
import { ApprovalSheet } from './_components/approval-sheet'

const APPROVALS = { release: param.string() }

/**
 * The phone-first approval queue.
 *
 * The URL is the selection (`?release=<id>`), so a push notification's deep link and
 * a pasted address open the same card and sheet. The sheet reuses the release page's
 * authority, capabilities and mutations; this route re-implements no approval rule.
 *
 * Offline, the list is read from the worker's cached API response, but opening a
 * decision is refused: the buttons are disabled and the sheet names the typed
 * `offline_read_only` answer. Nothing is queued and no success toast is possible.
 */
export default function ApprovalsPage() {
    const { state, set } = useUrlState(APPROVALS)
    const online = useOnline()
    const query = useReleaseApprovals()

    const data = query.data
    const items = data?.items ?? []
    const pendingRead = query.isPending
    const failed = query.isError && data === undefined
    const unread =
        data === undefined
            ? []
            : data.notChecked.map((source) =>
                  source === 'approvals'
                      ? 'approvals'
                      : source === 'services'
                        ? 'service names'
                        : 'requesters'
              )
    const retry = () => void query.refetch()
    const stateMark = approvalStateMark('pending')
    // The card button that opened the sheet, so closing it returns focus there.
    const openerRef = useRef<HTMLElement | null>(null)

    return (
        <>
            <PageFrame>
                <PageHeader
                    title="Approvals"
                    description="Production deployments parked until a person decides. Open one to approve or reject it; the deployment page keeps the full record."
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
                />

                {online ? null : (
                    <InlineAlert
                        tone="warn"
                        title="Offline — approvals are read-only"
                    >
                        Decisions are refused with the typed{' '}
                        <code className="font-mono">offline_read_only</code>{' '}
                        answer. Nothing is queued. Reconnect, then open an
                        approval again.
                    </InlineAlert>
                )}

                {unread.length > 0 ? (
                    <NotChecked sources={unread} onRetry={retry} />
                ) : null}

                {pendingRead ? (
                    <div className="grid gap-4 md:grid-cols-2">
                        <SkeletonCard lines={4} />
                        <SkeletonCard lines={4} />
                    </div>
                ) : failed ? (
                    <ReadError
                        what="the deployments waiting for approval"
                        onRetry={retry}
                    />
                ) : items.length === 0 ? (
                    <EmptyState
                        title="No deployment is waiting for a decision"
                        hint="A production release with an approval policy parks here until enough distinct people approve it. The queue refreshes when this page opens and when the window regains focus."
                        action={
                            <Button asChild variant="secondary">
                                <AppLink href={Releases()}>
                                    Open deployments
                                </AppLink>
                            </Button>
                        }
                    />
                ) : (
                    <ul className="grid gap-4 md:grid-cols-2">
                        {items.map((item) => (
                            <li key={item.id}>
                                <article className="bg-card border-border flex h-full flex-col gap-4 rounded-lg border p-4">
                                    <div className="flex flex-wrap items-start justify-between gap-3">
                                        <div className="min-w-0 space-y-1">
                                            <h2 className="font-display text-xl leading-6 font-semibold">
                                                {item.serviceName ??
                                                    'A service'}{' '}
                                                <span className="text-muted-foreground font-sans text-base font-normal">
                                                    in {item.environment}
                                                </span>
                                            </h2>
                                            <p className="text-muted-foreground text-sm">
                                                {item.requestedByYou
                                                    ? 'You asked for this deployment'
                                                    : `Asked by ${item.requestedByName ?? 'someone'}`}
                                            </p>
                                        </div>
                                        <StatusMark
                                            tone={stateMark.tone}
                                            word={stateMark.word}
                                        />
                                    </div>

                                    <dl className="grid grid-cols-2 gap-x-4 gap-y-2 text-sm">
                                        <div>
                                            <dt className="text-muted-foreground">
                                                Progress
                                            </dt>
                                            <dd>
                                                {approvalProgressLabel(item)}
                                            </dd>
                                        </div>
                                        <div>
                                            <dt className="text-muted-foreground">
                                                Expires
                                            </dt>
                                            <dd>
                                                <Time value={item.expiresAt} />
                                            </dd>
                                        </div>
                                        <div>
                                            <dt className="text-muted-foreground">
                                                Needs the role
                                            </dt>
                                            <dd>{item.requiredRole}</dd>
                                        </div>
                                        <div>
                                            <dt className="text-muted-foreground">
                                                Asked
                                            </dt>
                                            <dd>
                                                <Time value={item.createdAt} />
                                            </dd>
                                        </div>
                                    </dl>

                                    <div className="mt-auto">
                                        <Button
                                            variant="primary"
                                            disabled={!online}
                                            title={
                                                online
                                                    ? undefined
                                                    : 'Offline — approvals are read-only. Reconnect, then open this decision.'
                                            }
                                            onClick={(event) => {
                                                if (!online) return
                                                openerRef.current =
                                                    event.currentTarget
                                                set({
                                                    release: item.releaseId,
                                                })
                                            }}
                                        >
                                            Review approval
                                        </Button>
                                    </div>
                                </article>
                            </li>
                        ))}
                    </ul>
                )}
            </PageFrame>

            <ApprovalSheet
                openerRef={openerRef}
                releaseId={state.release === '' ? null : state.release}
                onClose={() => {
                    set({ release: '' })
                }}
            />
        </>
    )
}
