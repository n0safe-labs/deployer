import { Info } from 'lucide-react'

import { Badge } from '@deployer/ui/dashboard'

import type { ReactNode } from 'react'

/**
 * Says, once and quietly, that a screen runs on sample data.
 *
 * A preview that looks real and is not would break the dashboard's one rule (state is
 * true before it is pretty), so every mocked screen carries this — but as a SINGLE quiet
 * line. It used to be an info card with a title block, which put a 110px attention box at
 * the top of pages whose whole point was the table underneath.
 */
export function PreviewNote({
    what,
    children,
}: {
    /** What is sample ("Metrics", "These databases"). */
    what: string
    children?: ReactNode
}) {
    return (
        <div
            role="note"
            className="border-border/70 text-muted-foreground flex items-start gap-2 rounded-md border border-dashed px-3 py-2 text-xs"
        >
            <Info aria-hidden className="mt-0.5 size-3.5 shrink-0" />
            {/* A DIV, not a P: callers pass their own <p>. A <p> inside a <p> makes the
                browser close the outer one, so the sentence rendered twice. The child
                paragraph is forced inline so "Preview." and the sentence stay one line. */}
            <div className="min-w-0 [&>p]:inline">
                <span className="text-foreground font-medium">Preview.</span>{' '}
                {children === undefined ? (
                    <>
                        {what} on this screen are sample data; the backend behind them is not
                        built yet.
                    </>
                ) : (
                    children
                )}
            </div>
        </div>
    )
}

/** A small inline marker for a block (a tab, a panel header) that is preview-only. */
export function PreviewBadge() {
    return <Badge>Preview</Badge>
}
