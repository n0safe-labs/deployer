'use client'

import { Inbox as InboxIcon, ScrollText } from 'lucide-react'
import Link from 'next/link'
import { useCallback, useState } from 'react'

import { Badge } from '@n0safe-labs/ui/components/shadcn/badge'
import { Button } from '@n0safe-labs/ui/components/shadcn/button'
import { useSafeQueryParamStatesFromZod } from '@n0safe-labs/use-safe-query-param-states-from-zod'

import type { AttentionItem } from '@deployer/bff-contracts'

import {
    EmptyState,
    PageErrorState,
    PageFrame,
    SectionNav,
} from '@/components/dashboard'
import {
    DeferredLoading,
    PendingRegion,
} from '@/components/dashboard/DeferredLoading'
import { useAnnounce } from '@/components/dashboard/PageAnnouncer'
import { PartialBanner, StaleMarker } from '@/components/dashboard/PageStates'
import { DecisionDialog } from '@/components/forms'
import {
    useAttention,
    useDismissAttention,
    useMarkAttentionSeen,
    useSnoozeAttention,
} from '@/domains/attention/hooks'
import { useCapabilities } from '@/lib/access/permissions'
import { formatTime } from '@/lib/format/date'
import { notify } from '@/lib/notify'
import { getErrorMessage } from '@/lib/orpc/typed-errors'
import { AuthDashboardOperationsAudit, AuthDashboardOperationsDelivery } from '@/routes'

import { AdmissionSheet } from './_components/admission-sheet'
import { ApprovalSheet } from './_components/approval-sheet'
import { InboxChips } from './_components/inbox-chips'
import { InboxItemRow } from './_components/inbox-item-row'
import {
    INBOX_KIND_LABELS,
    INBOX_QUERY_SCHEMA,
    INBOX_REFRESH_MS,
    INBOX_STATE_LABELS,
} from './_models/inbox-view'
import { inboxAction } from './_utils/inbox-hrefs'
import {
    countInboxItems,
    failedSections,
    filterInboxItems,
    onlyMine,
    sortInboxItems,
    unseenInboxItems,
} from './_utils/inbox-items'

import type { ReactNode } from 'react'

const REFRESH_LABEL = `refresh ${String(INBOX_REFRESH_MS / 1000)} s`

/**
 * The sub-nav entry for the page you are already on.
 *
 * The generated registry does not export a builder for the route that renders
 * `inbox-view` (it is this page), so the strip's own item is a plain href. The
 * sibling entries keep their typed builders.
 */
const INBOX_SUBNAV = Object.assign(() => '/dashboard/operations', {
    Link: ({
        className,
        children,
        'aria-current': ariaCurrent,
    }: {
        className?: string
        children?: ReactNode
        'aria-current'?: 'page'
    }) => (
        <Link
            href="/dashboard/operations"
            className={className}
            aria-current={ariaCurrent}
        >
            {children}
        </Link>
    ),
})

/**
 * Operations → Inbox: the duty desk.
 *
 * One inbox for everything a human has to close — approvals, admissions,
 * the latest failed run per service, silent nodes, the public edge and the
 * mesh. The rows are derived by the BFF (`bff.attention.list`), so the bell, the
 * dashboard preview and this page cannot disagree about what waits on a human.
 *
 * Every filter is the URL (`?state=&type=&owner=&sort=`), and both decision
 * surfaces are route params (`?approval=<id>`, `?admission=<id>`), so a triage
 * view and a specific decision are both linkable and both survive Back.
 *
 * Nothing here marks rows seen on mount: the watermark is an explicit action
 * (`Mark N new`), because a read that writes makes "New" clear in the very read
 * that paints it (wave-4/03 D8).
 */
function OperationsInboxPage() {
    const [query, setQuery] = useSafeQueryParamStatesFromZod(INBOX_QUERY_SCHEMA)
    const attention = useAttention(query.state)
    const markSeen = useMarkAttentionSeen()
    const snooze = useSnoozeAttention()
    const dismiss = useDismissAttention()
    const [dismissTarget, setDismissTarget] = useState<AttentionItem | null>(
        null
    )
    const capabilities = useCapabilities()
    const announce = useAnnounce()

    const holds = useCallback(
        (capability: string): boolean =>
            capabilities.some((held) => held === capability),
        [capabilities]
    )

    const all = attention.data?.items ?? []
    const sorted = sortInboxItems(all, query.sort)
    const pool = query.owner === 'mine' ? onlyMine(sorted, holds) : sorted
    const counts = countInboxItems(pool)
    const rows = filterInboxItems(pool, query.type)
    const unseen = unseenInboxItems(pool)
    const failed = failedSections(attention.data?.sections ?? [])
    const open = query.state === 'open'
    const blocking = pool.filter((item) => item.severity === 'blocking').length
    const action = pool.length - blocking

    const asOf =
        attention.data === undefined
            ? null
            : formatTime(attention.data.generatedAt)

    const sentence =
        (open
            ? `${String(blocking)} blocking · ${String(action)} action`
            : `${String(pool.length)} ${INBOX_STATE_LABELS[query.state].toLowerCase()}`) +
        (asOf === null ? '' : ` · as of ${asOf}`) +
        ` · ${REFRESH_LABEL}`

    const quietSentence =
        asOf === null
            ? null
            : `Read: approvals, admissions, deployments, nodes, edge, mesh at ${asOf}.`

    const onSnooze = (item: AttentionItem, hours: number) => {
        snooze.mutate(
            {
                fingerprint: item.fingerprint,
                until: new Date(
                    Date.now() + hours * 60 * 60 * 1000
                ).toISOString(),
            },
            {
                onSuccess: () => {
                    notify.done(
                        `Snoozed for ${hours === 24 ? '1 day' : `${String(hours)} h`}`
                    )
                },
                onError: (error) => {
                    notify.failed('Could not snooze this row', getErrorMessage(error))
                },
            }
        )
    }

    const onDismiss = (item: AttentionItem) => {
        setDismissTarget(item)
    }

    const confirmDismiss = async (item: AttentionItem) => {
        await dismiss.mutateAsync({ fingerprint: item.fingerprint })
        setDismissTarget(null)
        notify.done('Dismissed', 'It returns when the evidence changes.')
    }

    const onOpenSheet = (item: AttentionItem) => {
        const target = inboxAction(item)
        if (target.kind !== 'sheet') return
        setQuery(
            target.sheet === 'approval'
                ? { approval: target.id }
                : { admission: target.id }
        )
    }

    const markNew = () => {
        markSeen.mutate(
            {},
            {
                onSuccess: () => {
                    announce(`${String(unseen.length)} rows marked as seen`)
                    notify.done(
                        'Marked as seen',
                        unseen.length === 1
                            ? '1 row is no longer new'
                            : `${String(unseen.length)} rows are no longer new`
                    )
                },
                onError: (error) => {
                    notify.failed(
                        'Could not mark the inbox as seen',
                        getErrorMessage(error)
                    )
                },
            }
        )
    }

    const copyLink = () => {
        void navigator.clipboard.writeText(window.location.href).then(() => {
            notify.done('View link copied')
        })
    }

    const clearFilters = () => {
        setQuery({ type: 'all', owner: 'all' })
    }

    return (
        <PageFrame
            template="list"
            eyebrow="Operations"
            title="Inbox"
            chips={
                attention.data === undefined
                    ? []
                    : [
                          <Badge key="count" variant="outline">
                              {String(pool.length)}{' '}
                              {INBOX_STATE_LABELS[query.state].toLowerCase()}
                          </Badge>,
                      ]
            }
            description={sentence}
            actions={
                <>
                    {unseen.length > 0 ? (
                        <Button
                            variant="outline"
                            size="sm"
                            disabled={markSeen.isPending}
                            onClick={markNew}
                        >
                            Mark {unseen.length} new
                        </Button>
                    ) : null}
                    <Button variant="ghost" size="sm" onClick={copyLink}>
                        Copy view link
                    </Button>
                    <Button asChild variant="ghost" size="sm">
                        <AuthDashboardOperationsDelivery.Link>
                            Delivery →
                        </AuthDashboardOperationsDelivery.Link>
                    </Button>
                </>
            }
        >
            <SectionNav
                label="Operations"
                items={[
                    {
                        title: 'Inbox',
                        route: INBOX_SUBNAV,
                        icon: InboxIcon,
                        exact: true,
                        badge:
                            blocking === 0 ? undefined : (
                                <span className="text-status-danger tabular-nums">
                                    {String(blocking)}
                                </span>
                            ),
                    },
                    {
                        title: 'Audit log',
                        route: AuthDashboardOperationsAudit,
                        icon: ScrollText,
                    },
                ]}
            />

            {failed.length > 0 ? (
                <PartialBanner
                    message="Some sources did not answer — an empty list here is not proof that nothing is wrong."
                    sources={failed}
                    onRetry={() => void attention.refetch()}
                />
            ) : null}

            {attention.isError && attention.data !== undefined ? (
                <StaleMarker
                    lastLoadedAt={formatTime(attention.data.generatedAt)}
                    onRetry={() => void attention.refetch()}
                />
            ) : null}

            {attention.data === undefined && attention.isError ? (
                <PageErrorState
                    title="Could not read the inbox"
                    message={getErrorMessage(attention.error)}
                    onRetry={() => void attention.refetch()}
                />
            ) : (
                <>
                    <InboxChips
                        state={query.state}
                        type={query.type}
                        owner={query.owner}
                        sort={query.sort}
                        counts={counts}
                        onChange={(patch) => {
                            setQuery(patch)
                        }}
                    />

                    {attention.data === undefined ? (
                        <DeferredLoading busy shape="table" rows={4} />
                    ) : all.length === 0 ? (
                        <EmptyState
                            title={
                                open
                                    ? 'Nothing needs you.'
                                    : `Nothing is ${INBOX_STATE_LABELS[query.state].toLowerCase()}.`
                            }
                            reason={
                                open
                                    ? (quietSentence ?? undefined)
                                    : 'Snoozed rows come back when their time is up; dismissed rows come back when their evidence changes.'
                            }
                            action={
                                open
                                    ? {
                                          label: 'Open the audit log',
                                          href: AuthDashboardOperationsAudit(),
                                      }
                                    : {
                                          label: 'Show open items',
                                          onClick: () => {
                                              setQuery({ state: 'open' })
                                          },
                                      }
                            }
                        />
                    ) : rows.length === 0 ? (
                        <EmptyState
                            variant="filtered"
                            title={
                                query.type === 'all'
                                    ? 'Nothing matches these filters.'
                                    : `No ${INBOX_KIND_LABELS[query.type].toLowerCase()} rows.`
                            }
                            onClear={clearFilters}
                        />
                    ) : (
                        <PendingRegion pending={attention.isFetching}>
                            <ul className="divide-border/40 divide-y">
                                {rows.map((item) => (
                                    <InboxItemRow
                                        key={item.id}
                                        item={item}
                                        canAct={holds(item.owner.capability)}
                                        quietable={open}
                                        busy={snooze.isPending || dismiss.isPending}
                                        onOpenSheet={onOpenSheet}
                                        onSnooze={onSnooze}
                                        onDismiss={onDismiss}
                                    />
                                ))}
                            </ul>
                        </PendingRegion>
                    )}
                </>
            )}

            <p className="text-muted-foreground text-xs">
                Rows are derived, not stored: a source that resolves removes its
                row. Snooze and dismiss are per-user and keyed to the evidence, so
                a changed failure reopens the row; blocking rows cannot be quieted.
                Approvals and admissions are decided in place.
            </p>

            <DecisionDialog
                open={dismissTarget !== null}
                level="consequence"
                title="Dismiss this row?"
                objectName={dismissTarget?.title ?? ''}
                confirmLabel="Dismiss row"
                consequence="it leaves this list until its evidence changes. The underlying problem is not fixed, and another operator loses the reminder."
                pending={dismiss.isPending}
                onOpenChange={(open) => {
                    if (!open) setDismissTarget(null)
                }}
                onConfirm={async () => {
                    if (dismissTarget === null) return
                    await confirmDismiss(dismissTarget)
                }}
            />
            <ApprovalSheet
                approvalId={query.approval === '' ? null : query.approval}
                onClose={() => {
                    setQuery({ approval: '' })
                }}
            />
            <AdmissionSheet
                // One mount per request: request B can never inherit A's
                // placement, note or grant choice.
                key={query.admission}
                admissionId={query.admission === '' ? null : query.admission}
                onClose={() => {
                    setQuery({ admission: '' })
                }}
            />
        </PageFrame>
    )
}

export { OperationsInboxPage as OperationsInboxView }
