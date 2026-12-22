'use client'

import { Button } from '@deployer/ui/dashboard'

import {
    LIST_WINDOW_COPY,
    type ListWindowNoun,
} from '../models/list-window-copy'
import { LIST_WINDOW_SIZE, type ListWindow } from '../models/list-window'

/** Honest footer for a client-bounded table window: total stays the array's own count. */
export function ListWindowFooter<T>({
    view,
    noun,
    onShowMore,
}: {
    view: ListWindow<T>
    noun: ListWindowNoun
    onShowMore: () => void
}) {
    if (view.total <= LIST_WINDOW_SIZE) return null
    const label = LIST_WINDOW_COPY.summary(
        view.shown,
        view.total,
        LIST_WINDOW_COPY.nouns[noun]
    )
    return (
        <div className="flex flex-wrap items-center justify-between gap-3 px-4 py-3">
            <p className="text-muted-foreground text-sm">{label}</p>
            {view.hasMore ? (
                <Button size="sm" variant="secondary" onClick={onShowMore}>
                    {LIST_WINDOW_COPY.showMore}
                </Button>
            ) : null}
        </div>
    )
}
