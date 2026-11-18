'use client'

import { X } from 'lucide-react'

import { Button } from '@n0safe-labs/ui/components/shadcn/button'

import {
    CONTAINER_ACTION_IDS,
    CONTAINER_ACTION_META,
    type ContainerAction,
} from '../_models/container-list.model'

/**
 * The bulk bar: the page-level selection, the actions that actually apply to it
 * (with their counts), and the two selection exits. Kill is not offered here —
 * it stays a per-row decision.
 */
export function ContainersBulkBar({
    selectedCount,
    matchingCount,
    maxSelection,
    applicableCounts,
    busy,
    onAction,
    onSelectAllMatching,
    onClearSelection,
}: {
    selectedCount: number
    matchingCount: number
    /** The `?sel=` cap: the mutation takes one container per call, not a predicate. */
    maxSelection: number
    applicableCounts: Partial<Record<ContainerAction, number>>
    busy: boolean
    onAction: (action: ContainerAction) => void
    onSelectAllMatching: () => void
    onClearSelection: () => void
}) {
    if (selectedCount === 0) return null
    const bulkActions = CONTAINER_ACTION_IDS.filter(
        (action) => CONTAINER_ACTION_META[action].bulk
    )
    const capped = matchingCount > maxSelection

    return (
        <div className="border-border/60 bg-muted/30 flex flex-wrap items-center gap-2 border-b px-3 py-2 text-sm">
            <p>
                <span className="tabular-nums">{selectedCount}</span> of{' '}
                <span className="tabular-nums">{matchingCount}</span> matching
                containers selected
            </p>
            {selectedCount < matchingCount ? (
                <Button
                    type="button"
                    variant="link"
                    size="sm"
                    className="h-auto p-0"
                    onClick={onSelectAllMatching}
                >
                    {capped
                        ? `Select first ${String(maxSelection)} of ${String(matchingCount)}`
                        : `Select all ${String(matchingCount)}`}
                </Button>
            ) : null}
            {capped ? (
                <span className="text-muted-foreground text-xs">
                    Bulk actions run one container at a time, up to{' '}
                    {String(maxSelection)} at once — narrow the filter for the
                    rest.
                </span>
            ) : null}
            <div className="ml-auto flex flex-wrap items-center gap-1.5">
                {bulkActions.map((action) => {
                    const applicable = applicableCounts[action] ?? 0
                    return (
                        <Button
                            key={action}
                            type="button"
                            size="sm"
                            variant={
                                CONTAINER_ACTION_META[action].destructive
                                    ? 'destructive'
                                    : 'outline'
                            }
                            disabled={busy || applicable === 0}
                            onClick={() => {
                                onAction(action)
                            }}
                        >
                            {CONTAINER_ACTION_META[action].label.replace('…', '')}{' '}
                            <span className="text-muted-foreground tabular-nums">
                                ({applicable})
                            </span>
                        </Button>
                    )
                })}
                <Button
                    type="button"
                    size="icon-sm"
                    variant="ghost"
                    aria-label="Clear selection"
                    disabled={busy}
                    onClick={onClearSelection}
                >
                    <X aria-hidden />
                </Button>
            </div>
        </div>
    )
}
