'use client'

import { SavedViewControls } from '@/domains/saved-views/components/saved-view-controls'
import {
    fromLogViewFilters,
    toLogViewFilters,
    type LogViewState,
} from '@/domains/logs/model'

/**
 * Saved views of the log explorer. They are persisted server-side through the
 * saved-views domain (`screen: 'logs'`), scoped to the caller or, when a
 * project filter is selected, to that project. Applying maps only the filter
 * keys the logs screen still reads back into URL state; stale keys stay
 * visible in the views menu and are ignored on apply.
 */
export function SavedLogViews({
    current,
    filtersActive,
    onApply,
}: {
    /** The URL filter state on screen now: what "Save current view" stores. */
    current: LogViewState
    /** Whether any filter differs from its default; saving needs one. */
    filtersActive: boolean
    /** Apply a stored view's recognised filters back to the URL state. */
    onApply: (state: LogViewState) => void
}) {
    const projectId = current.project === '' ? undefined : current.project
    return (
        <SavedViewControls
            screen="logs"
            projectId={projectId}
            currentFilters={toLogViewFilters(current)}
            filtersActive={filtersActive}
            allowStaleApply
            onApply={(view) => {
                onApply(fromLogViewFilters(view.filters).state)
            }}
        />
    )
}
