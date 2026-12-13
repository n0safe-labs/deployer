'use client'

import { Button, InlineAlert, errorMessage } from '@deployer/ui/dashboard'

import { useUnwatch, useWatch, useWatches } from '../hooks'
import {
    isWatched,
    watchKindWord,
    watchNotVisibleRefusal,
    watchNotVisibleSentence,
} from '../models'

import type { WatchResourceKind } from '../models'

export interface WatchButtonProps {
    projectId: string
    resourceKind: WatchResourceKind
    resourceId: string
    /** The watched thing's name, for the button and the refusal sentence. */
    resourceLabel?: string
}

/**
 * Watch or unwatch one project/service for the caller.
 *
 * The state comes from the caller's own subscription list (the server
 * derives the user); the write is immediate — no confirmation — and a
 * pending write blocks re-click. A `watch_not_visible` refusal is shown as
 * its typed sentence naming the object, never as a success. Unwatching
 * stops future delivery only: already-delivered inbox items stay.
 */
export function WatchButton({
    projectId,
    resourceKind,
    resourceId,
    resourceLabel,
}: WatchButtonProps) {
    const watches = useWatches(projectId)
    const watch = useWatch()
    const unwatch = useUnwatch()

    const items = watches.data?.items ?? []
    const watched = isWatched(items, resourceKind, resourceId)
    const stateKnown = watches.data !== undefined
    const pending = watch.pending || unwatch.pending
    const displayName =
        resourceLabel ?? `this ${watchKindWord(resourceKind).toLowerCase()}`

    const error = watch.error ?? unwatch.error ?? null
    const refusal = error === null ? null : watchNotVisibleRefusal(error)

    return (
        <div className="space-y-2">
            <div>
                {watched ? (
                    <Button
                        variant="secondary"
                        loading={pending}
                        disabled={!stateKnown}
                        title="Unwatch — already-delivered items stay in your inbox."
                        onClick={() => {
                            unwatch.mutate({ resourceKind, resourceId })
                        }}
                    >
                        {`Watching ${displayName}`}
                    </Button>
                ) : (
                    <Button
                        variant="secondary"
                        loading={pending || watches.isPending}
                        disabled={
                            !stateKnown || projectId === '' || resourceId === ''
                        }
                        title={
                            stateKnown
                                ? undefined
                                : 'Your watch state could not be read yet.'
                        }
                        onClick={() => {
                            watch.mutate({
                                projectId,
                                resourceKind,
                                resourceId,
                            })
                        }}
                    >
                        {`Watch ${displayName}`}
                    </Button>
                )}
                {watched ? (
                    <p className="text-muted-foreground mt-1 text-xs">
                        Unwatching stops future delivery. Already-delivered
                        items stay in your inbox.
                    </p>
                ) : null}
            </div>
            {refusal !== null ? (
                <InlineAlert tone="danger" title="This watch was refused">
                    {watchNotVisibleSentence(displayName)}
                </InlineAlert>
            ) : error !== null && !watches.isPending ? (
                <InlineAlert
                    tone="danger"
                    title="The watch could not be updated"
                >
                    {errorMessage(error)}
                </InlineAlert>
            ) : null}
        </div>
    )
}
