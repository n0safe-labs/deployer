'use client'

import { RefreshCw } from 'lucide-react'
import { useState, type ReactNode } from 'react'

import type { NeedsYou, Release } from '@deployer/bff-contracts'
import {
    Button,
    DeploymentStatusMark,
    EmptyState,
    PageFrame,
    PageHeader,
    Panel,
    ReadError,
    SkeletonRows,
    StatusMark,
    Time,
} from '@deployer/ui/dashboard'

import { useBoard } from '@/domains/board/hooks'
import { RecentFavouritesPanel } from '@/domains/saved-views/components/board-recents'
import { useFleetOverview } from '@/domains/fleet/hooks'
import {
    GuidedBoardPanel,
    OnboardingSidePanels,
} from '@/domains/onboarding/components/board-panels'
import { ReleaseActivityPanel } from '@/domains/insights/components/release-activity-panel'
import { ResourcesPanel } from '@/domains/insights/components/resources-panel'
import { SetupChecklist } from '@/domains/insights/components/setup-checklist'
import { useT } from '@/i18n/provider'
import { AppLink } from '@/lib/nav/app-link'
import { humanizeStamps } from '@/lib/format/text-humanize/humanize'
import { Fleet, Inbox, Releases } from '@/routes'

import { NewReleaseSheet } from './releases/_components/new-release-sheet'

const ROW =
    'grid items-center gap-x-4 gap-y-1 px-4 py-3 grid-cols-[minmax(0,1fr)_auto] sm:grid-cols-[minmax(0,1fr)_96px_132px_112px]'

/** One departure: what, where, state, when. Fixed columns so a list scans. */
function ReleaseRow({ run }: { run: Release }) {
    return (
        <li>
            <AppLink
                href={Releases(undefined, { run: run.id })}
                className={`${ROW} hover:bg-muted/60 transition-colors`}
            >
                <span className="truncate font-medium">{run.name}</span>
                <span className="text-muted-foreground hidden capitalize sm:block">
                    {run.environment}
                </span>
                <DeploymentStatusMark status={run.status} />
                <span className="text-muted-foreground hidden text-right text-sm sm:block">
                    <Time value={run.createdAt} />
                </span>
            </AppLink>
        </li>
    )
}

function ReleaseList({
    runs,
    empty,
}: {
    runs: readonly Release[]
    empty: { title: string; hint: string; action?: ReactNode }
}) {
    if (runs.length === 0) return <EmptyState {...empty} />
    return (
        <ul className="divide-border divide-y">
            {runs.map((run) => (
                <ReleaseRow key={run.id} run={run} />
            ))}
        </ul>
    )
}

function NeedsYouRow({ item }: { item: NeedsYou }) {
    const t = useT()
    const blocking = item.severity === 'blocking'
    return (
        <li>
            <AppLink
                href={item.to}
                className="hover:bg-muted/60 block space-y-1 px-4 py-3 transition-colors"
            >
                <div className="flex items-center justify-between gap-3">
                    <span className="font-medium">{item.title}</span>
                    <StatusMark
                        tone={blocking ? 'fault' : 'idle'}
                        word={
                            blocking
                                ? t('board.blocking')
                                : t('board.needsAction')
                        }
                        className="shrink-0"
                    />
                </div>
                <p className="text-muted-foreground line-clamp-2 text-sm">
                    {humanizeStamps(item.detail)}
                </p>
                <p className="text-muted-foreground text-xs">
                    <Time value={item.createdAt} />
                </p>
            </AppLink>
        </li>
    )
}

/**
 * The board's one loud line: how many departures are moving and how many things wait on a person,
 * in the display face at sign size. Orange is reserved for motion, so only the rolling-out count
 * takes it, and only while something is rolling. It is a sentence, not a row of tiles, so it reads
 * the way a departures board announces itself. The numbers are a snapshot, hence `aria-live`.
 */
function BoardHeadline({
    rolling,
    needs,
    generatedAt,
    stale,
}: {
    rolling: number
    needs: number
    generatedAt: string
    /** The last read failed: the numbers are the last known ones, not the current ones. */
    stale: boolean
}) {
    const t = useT()
    const quiet = rolling === 0 && needs === 0
    return (
        <div className="flex flex-wrap items-baseline gap-x-3 gap-y-1">
            {/* A SUMMARY LINE, not a headline: the page already has its title, and a
                44px sentence under it made the board read as two competing headings. */}
            {quiet ? (
                <span
                    className="text-muted-foreground text-sm font-medium"
                    aria-live="polite"
                >
                    {t('board.allQuiet')}
                </span>
            ) : (
                <span
                    className="flex flex-wrap items-baseline gap-x-3 gap-y-1"
                    aria-live="polite"
                >
                    <span className="inline-flex items-baseline gap-1.5">
                        <span
                            className={`text-xl font-semibold tabular-nums ${
                                rolling > 0 ? 'text-motion' : 'text-foreground'
                            }`}
                        >
                            {rolling}
                        </span>
                        <span className="text-muted-foreground text-sm">
                            {t(
                                rolling === 1
                                    ? 'board.rollingOutOne'
                                    : 'board.rollingOutMany'
                            )}
                        </span>
                    </span>
                    <span aria-hidden className="text-muted-foreground/50">
                        ·
                    </span>
                    <span className="inline-flex items-baseline gap-1.5">
                        <span className="text-xl font-semibold tabular-nums">
                            {needs}
                        </span>
                        <span className="text-muted-foreground text-sm">
                            {t(
                                needs === 1
                                    ? 'board.needsYouOne'
                                    : 'board.needsYouMany'
                            )}
                        </span>
                    </span>
                </span>
            )}
            <p className="text-muted-foreground ml-auto text-xs">
                {stale ? (
                    // A read that failed must not keep claiming to be current.
                    <span className="text-fault font-medium">
                        {t('board.notUpdating')}{' '}
                    </span>
                ) : (
                    <>{t('board.updated')} </>
                )}
                <Time value={generatedAt} />
            </p>
        </div>
    )
}

export default function BoardPage() {
    const t = useT()
    const query = useBoard()
    const [starting, setStarting] = useState(false)
    const board = query.data
    const retry = () => void query.refetch()
    const fleet = useFleetOverview()
    const refresh = () => {
        void query.refetch()
        void fleet.refetch()
    }
    const fleetUnread =
        (fleet.isError && !fleet.data) ||
        (fleet.data?.notChecked.includes('nodes') === true &&
            fleet.data.notChecked.includes('engine'))
    const startRelease = () => {
        setStarting(true)
    }

    // The whole call failing, or one source inside it: both read as "not checked",
    // never as an empty list.
    const releasesUnread =
        (query.isError && !board) || board?.notChecked.includes('releases')
    const needsYouUnread =
        (query.isError && !board) || board?.notChecked.includes('needsYou')

    // Nothing has ever shipped (and both release sources answered): lead with the way in.
    const neverShipped =
        board !== undefined &&
        !releasesUnread &&
        board.rollingOut.length === 0 &&
        board.recent.total === 0

    return (
        <PageFrame>
            <PageHeader
                title={t('board.title')}
                actions={
                    <>
                        <Button
                            variant="secondary"
                            loading={query.isFetching || fleet.isFetching}
                            onClick={refresh}
                        >
                            <RefreshCw aria-hidden />
                            {t('board.refresh')}
                        </Button>
                        <Button
                            variant="primary"
                            onClick={() => {
                                setStarting(true)
                            }}
                        >
                            {t('board.newDeployment')}
                        </Button>
                    </>
                }
            />

            {board !== undefined && !releasesUnread && !needsYouUnread ? (
                <BoardHeadline
                    rolling={board.rollingOut.length}
                    needs={board.needsYou.length}
                    generatedAt={board.generatedAt}
                    stale={query.isError}
                />
            ) : null}

            <div className="grid items-start gap-6 xl:grid-cols-[minmax(0,1fr)_380px]">
                <div className="space-y-6">
                    <GuidedBoardPanel />
                    <SetupChecklist
                        releasesTotal={
                            board === undefined || releasesUnread
                                ? null
                                : board.rollingOut.length + board.recent.total
                        }
                        onStartRelease={startRelease}
                    />
                    {neverShipped ? null : (
                        <>
                            <Panel
                                title={t('board.rollingOut')}
                                meta={
                                    board && !releasesUnread
                                        ? t('board.rollingOutMeta', {
                                              count: board.rollingOut.length,
                                          })
                                        : undefined
                                }
                            >
                                {query.isPending ? (
                                    <SkeletonRows rows={2} />
                                ) : releasesUnread ? (
                                    <ReadError
                                        what="deployments"
                                        onRetry={retry}
                                    />
                                ) : (
                                    <ReleaseList
                                        runs={board?.rollingOut ?? []}
                                        empty={{
                                            title: t('board.emptyRollingTitle'),
                                            hint: t('board.emptyRollingHint'),
                                            action: (
                                                <Button
                                                    variant="secondary"
                                                    size="sm"
                                                    onClick={startRelease}
                                                >
                                                    {t('board.newDeployment')}
                                                </Button>
                                            ),
                                        }}
                                    />
                                )}
                            </Panel>

                            <Panel
                                title={t('board.recent')}
                                meta={
                                    board && !releasesUnread
                                        ? t('board.recentMeta', {
                                              shown: board.recent.items.length,
                                              total: board.recent.total,
                                          })
                                        : undefined
                                }
                                actions={
                                    <AppLink
                                        href={Releases()}
                                        className="text-primary text-sm font-medium hover:underline"
                                    >
                                        {t('board.allDeployments')}
                                    </AppLink>
                                }
                            >
                                {query.isPending ? (
                                    <SkeletonRows rows={4} />
                                ) : releasesUnread ? (
                                    <ReadError
                                        what="deployments"
                                        onRetry={retry}
                                    />
                                ) : (
                                    <ReleaseList
                                        runs={board?.recent.items ?? []}
                                        empty={{
                                            title: t('board.emptyRecentTitle'),
                                            hint: t('board.emptyRecentHint'),
                                        }}
                                    />
                                )}
                            </Panel>
                        </>
                    )}
                    <ReleaseActivityPanel />
                </div>

                <div className="space-y-6">
                    <Panel
                        title={t('board.needsYou')}
                        meta={
                            board && !needsYouUnread
                                ? String(board.needsYou.length)
                                : undefined
                        }
                        actions={
                            <AppLink
                                href={Inbox()}
                                className="text-primary text-sm font-medium hover:underline"
                            >
                                {t('board.openInbox')}
                            </AppLink>
                        }
                    >
                        {query.isPending ? (
                            <SkeletonRows rows={3} />
                        ) : needsYouUnread ? (
                            <ReadError what="what needs you" onRetry={retry} />
                        ) : (board?.needsYou.length ?? 0) === 0 ? (
                            <EmptyState
                                title={t('board.emptyNeedsTitle')}
                                hint={t('board.emptyNeedsHint')}
                            />
                        ) : (
                            <ul className="divide-border divide-y">
                                {board?.needsYou.map((item) => (
                                    <NeedsYouRow key={item.id} item={item} />
                                ))}
                            </ul>
                        )}
                    </Panel>

                    <RecentFavouritesPanel />

                    <ResourcesPanel
                        nodes={fleet.data?.nodes ?? []}
                        loading={fleet.isPending}
                        unread={fleetUnread}
                        onRetry={() => void fleet.refetch()}
                        limit={4}
                        seeAll={Fleet()}
                    />

                    <OnboardingSidePanels />
                </div>
            </div>
            <NewReleaseSheet open={starting} onOpenChange={setStarting} />
        </PageFrame>
    )
}
