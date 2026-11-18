import { cn } from '@/lib/utils'

/**
 * Skeletons are content-shape reserves, never headers.
 *
 * A fallback that draws header bones under a real header (or a real header that
 * appears after the bones) shows the title twice. The header belongs to
 * `PageFrame`, which paints it for real; these primitives only reserve the block
 * the data will replace, at the exact height `contentShape` computes.
 */

/** The shapes a page can reserve. `form` is a taller `detail`. */
export type ContentShape = 'table' | 'cards' | 'detail' | 'form' | 'lines'

const TABLE_HEAD = 36
const TABLE_ROW = 40
const CARDS = 3
const CARD = 132
/** A detail/record block: its label line plus its body. */
const DETAIL_BLOCK = 28 + 96
const LINE_STEP = 24

const DEFAULT_COUNT: Record<ContentShape, number> = {
    table: 6,
    cards: CARDS,
    detail: 2,
    form: 3,
    lines: 8,
}

/**
 * contentShape — the single reserve arithmetic, imported by the frame *and* the
 * view so the block does not change height when the data lands.
 *
 *   table  36 + n×40    cards  3×132    detail  n×(28+96)    lines  n×24
 *
 * Pass the page's real size (`rows` from its own read) for parity; the defaults
 * only cover the first paint, when the count is not known yet.
 */
export function contentShape(
    shape: ContentShape = 'table',
    count?: number
): { shape: ContentShape; count: number; height: number } {
    const n = count ?? DEFAULT_COUNT[shape]
    if (shape === 'cards') {
        return { shape, count: CARDS, height: CARDS * CARD }
    }
    if (shape === 'table') {
        return { shape, count: n, height: TABLE_HEAD + n * TABLE_ROW }
    }
    if (shape === 'lines') {
        return { shape, count: n, height: n * LINE_STEP }
    }
    return { shape, count: n, height: n * DETAIL_BLOCK }
}

/** Base block. Static by design: pending is a state, not a perpetual clock. */
function Bone({ className }: { className?: string }) {
    return (
        <div
            aria-hidden
            className={cn('bg-muted/60 rounded-md', className)}
        />
    )
}

/**
 * ContentReserve — one bordered block at exactly `contentShape`'s height. This is
 * what a frame (or a region) paints while its first read is outstanding; it has
 * no title bone, no fake column header, and no default 384 px.
 */
export function ContentReserve({
    shape = 'table',
    count,
    label = 'Loading…',
    className,
}: {
    shape?: ContentShape
    count?: number
    label?: string
    className?: string
}) {
    return (
        <div
            aria-busy="true"
            aria-label={label}
            className={cn(
                'bg-muted/40 border-border/60 rounded-xl border',
                className
            )}
            style={{ height: contentShape(shape, count).height }}
        >
            <span className="sr-only">{label}</span>
        </div>
    )
}

/**
 * PageSkeleton — body-only silhouette (strip + content blocks).
 *
 * @deprecated Header bones are gone; use `PageFrame` for the header plus
 * `ContentReserve` for the block. Kept so unmigrated views still compile.
 */
export function PageSkeleton({
    blocks = 2,
    withStrip = true,
    label = 'Loading…',
    className,
}: {
    /** Number of content blocks under the strip. */
    blocks?: number
    /** Reserve the stats/toolbar line. */
    withStrip?: boolean
    /** Announced to assistive tech. */
    label?: string
    className?: string
}) {
    return (
        <div className={cn('space-y-4 md:space-y-6', className)}>
            {withStrip ? (
                <div
                    aria-hidden
                    className="bg-muted/40 border-border/60 h-12 rounded-xl border"
                />
            ) : null}
            <ContentReserve shape="detail" count={blocks} label={label} />
        </div>
    )
}

/**
 * TableSkeleton — header row plus `rows` body rows (36 + n×40), for a table that
 * loads inside an already-rendered card.
 */
export function TableSkeleton({
    rows = 6,
    columns = 4,
    label = 'Loading rows…',
    className,
}: {
    rows?: number
    columns?: number
    label?: string
    className?: string
}) {
    return (
        <div
            aria-busy="true"
            aria-label={label}
            className={cn('w-full', className)}
        >
            <div className="border-border/60 flex h-9 items-center gap-4 border-b">
                {Array.from({ length: columns }, (_, c) => (
                    <Bone
                        key={c}
                        className={cn('h-3', c === 0 ? 'w-1/3' : 'w-1/6')}
                    />
                ))}
            </div>
            {Array.from({ length: rows }, (_, r) => (
                <div key={r} className="flex h-10 items-center gap-4">
                    {Array.from({ length: columns }, (_, c) => (
                        <Bone
                            key={c}
                            className={cn('h-4', c === 0 ? 'w-1/3' : 'w-1/6')}
                        />
                    ))}
                </div>
            ))}
            <span className="sr-only">{label}</span>
        </div>
    )
}

const LINE_WIDTHS = ['w-2/3', 'w-5/6', 'w-1/2', 'w-3/4'] as const

/**
 * LineSkeleton — ragged text lines at 24 px each, for log panes and output
 * streams. The shape says "text is coming"; `TableSkeleton` would promise a
 * table instead.
 */
export function LineSkeleton({
    lines = 8,
    label = 'Loading output…',
    className,
}: {
    lines?: number
    label?: string
    className?: string
}) {
    return (
        <div
            aria-busy="true"
            aria-label={label}
            className={cn('space-y-0', className)}
        >
            {Array.from({ length: lines }, (_, i) => (
                <div key={i} className="flex h-6 items-center">
                    <Bone
                        className={cn(
                            'h-4',
                            LINE_WIDTHS[i % LINE_WIDTHS.length]
                        )}
                    />
                </div>
            ))}
            <span className="sr-only">{label}</span>
        </div>
    )
}
