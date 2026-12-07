import { Button } from '../input/button'
import { cn } from '../lib/cn'

import type { CSSProperties, ReactNode } from 'react'

/**
 * A list on the left and the selected item's detail on the right (from `lg`). Below `lg` only one
 * shows: the list, or, when `detailOpen`, the detail with a "Back to list" button. Selection is
 * the caller's (usually a URL param), so back/forward and links work.
 *
 * ```tsx
 * <SplitPane list={<NodeList />} detail={node ? <NodeDetail node={node} /> : null}
 *   detailOpen={Boolean(node)} onBack={() => set({ node: null })} />
 * ```
 */
export function SplitPane({
    list,
    detail,
    detailOpen,
    onBack,
    backLabel = 'Back to list',
    emptyDetail = 'Select an item to see its details.',
    listWidth = 360,
    className,
}: {
    list: ReactNode
    /** `null` when nothing is selected. */
    detail: ReactNode
    /** Whether the detail replaces the list on a phone. */
    detailOpen: boolean
    onBack?: () => void
    backLabel?: string
    emptyDetail?: ReactNode
    /** Pixel width of the list column on desktop. */
    listWidth?: number
    className?: string
}) {
    return (
        <div
            className={cn(
                'grid items-start gap-6 lg:grid-cols-[var(--list-width)_minmax(0,1fr)]',
                className
            )}
            style={
                { '--list-width': `${String(listWidth)}px` } as CSSProperties
            }
        >
            <div
                className={cn(
                    'min-w-0',
                    detailOpen ? 'max-lg:hidden' : undefined
                )}
            >
                {list}
            </div>
            <div
                className={cn(
                    'min-w-0 space-y-3',
                    detailOpen ? undefined : 'max-lg:hidden'
                )}
            >
                {onBack ? (
                    <Button
                        variant="quiet"
                        size="sm"
                        onClick={onBack}
                        className="lg:hidden"
                    >
                        {backLabel}
                    </Button>
                ) : null}
                {detail ?? (
                    <p className="text-muted-foreground border-border rounded-lg border border-dashed px-4 py-8">
                        {emptyDetail}
                    </p>
                )}
            </div>
        </div>
    )
}
