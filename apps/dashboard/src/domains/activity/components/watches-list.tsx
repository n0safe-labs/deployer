'use client'

import type { ReactNode } from 'react'

import {
    Button,
    DeferredLoading,
    EmptyState,
    InlineAlert,
    Panel,
    ReadError,
    Time,
    errorMessage,
} from '@deployer/ui/dashboard'

import { useUnwatch, useWatches } from '../hooks'
import { watchKindWord, watchLabel } from '../models'

import type { BffWatchSubscription } from '../models'

function WatchRow({ watch }: { watch: BffWatchSubscription }) {
    const unwatch = useUnwatch()
    return (
        <li className="space-y-2 px-4 py-3">
            <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-2">
                <div className="min-w-0 space-y-1">
                    <p className="text-sm">
                        <span className="text-muted-foreground">
                            {watchKindWord(watch.resourceKind)} ·{' '}
                        </span>
                        <span className="font-medium">{watchLabel(watch)}</span>
                    </p>
                    <p className="text-muted-foreground text-xs">
                        Watching since <Time value={watch.createdAt} />
                    </p>
                </div>
                <Button
                    size="sm"
                    variant="secondary"
                    loading={unwatch.pending}
                    title="Unwatch — already-delivered items stay in your inbox."
                    onClick={() => {
                        unwatch.mutate({
                            resourceKind: watch.resourceKind,
                            resourceId: watch.resourceId,
                        })
                    }}
                >
                    Unwatch
                </Button>
            </div>
            {unwatch.error !== null ? (
                <InlineAlert tone="danger" title="This unwatch failed">
                    {errorMessage(unwatch.error)}
                </InlineAlert>
            ) : null}
        </li>
    )
}

/**
 * The caller's watches inside one project: what they subscribe to, with
 * each subscription's own unwatch. A watch whose label could not be
 * resolved (the resource is gone or not visible) still lists, by id.
 */
export function WatchesList({ projectId }: { projectId: string }) {
    const watches = useWatches(projectId)
    const items = watches.data?.items ?? []

    let body: ReactNode
    if (watches.isPending) {
        body = (
            <div className="p-4">
                <DeferredLoading busy shape="detail" rows={2} />
            </div>
        )
    } else if (watches.isError && watches.data === undefined) {
        body = (
            <div className="p-4">
                <ReadError
                    what="your watches"
                    onRetry={() => void watches.refetch()}
                />
            </div>
        )
    } else if (items.length === 0) {
        body = (
            <EmptyState
                title="You are not watching anything in this project"
                hint="Watch the project or one of its services and its activity arrives in your inbox."
            />
        )
    } else {
        body = (
            <ul className="divide-border divide-y">
                {items.map((watch) => (
                    <WatchRow key={watch.id} watch={watch} />
                ))}
            </ul>
        )
    }

    return (
        <Panel
            title="Your watches"
            meta={
                watches.data === undefined
                    ? undefined
                    : String(watches.data.total)
            }
            description="Projects and services whose activity is delivered to your inbox."
        >
            {body}
        </Panel>
    )
}
