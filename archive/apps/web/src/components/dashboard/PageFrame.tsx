import { PageBody, type PageWidth } from './PageBody'
import { PageHeader } from './PageHeader'
import { ContentReserve, type ContentShape } from './Skeletons'

import type { ReactNode } from 'react'

/**
 * The four page jobs (wave-3/02 §2). The job decides the measure:
 *
 *   overview  standard 1200   answer "is it okay / what needs me"
 *   list      wide     1536   find, filter, compare, act on many
 *   detail    standard 1200   understand and operate one entity
 *   form      form      880   change one record safely
 */
export type PageTemplate = 'overview' | 'list' | 'detail' | 'form'

export const PAGE_TEMPLATE_WIDTH: Record<PageTemplate, PageWidth> = {
    overview: 'standard',
    list: 'wide',
    detail: 'standard',
    form: 'form',
}

/**
 * PageFrame — one route's header plus its body, painted by the fallback *and* by
 * the view, from the same props.
 *
 * ── WHAT IT IS NOT ──────────────────────────────────────────────────────────
 * It is not a live region (`role="status"` here announced "Loading …" on 22
 * routes against the one-announcer rule) and it draws no header bones: the
 * header is the real `PageHeader`, so the title never appears twice and never
 * shifts when the view mounts.
 *
 * With no `children` it reserves the body at `contentShape`'s height, so the
 * first block's top edge is the same before and after the data lands. Pass the
 * page's real `rows` when the fallback knows them.
 */
export function PageFrame({
    template = 'list',
    width,
    eyebrow,
    title,
    badge,
    chips,
    description,
    actions,
    shape = 'table',
    rows,
    strip = false,
    className,
    contentClassName,
    children,
}: {
    template?: PageTemplate
    /** Override the template's measure (e.g. `prose` for a confirmation). */
    width?: PageWidth
    eyebrow?: ReactNode
    title: ReactNode
    /** @deprecated Pass `chips`. */
    badge?: ReactNode
    /** At most two are rendered. */
    chips?: readonly ReactNode[]
    description?: ReactNode
    actions?: ReactNode
    /** First block's shape, used only while `children` is absent. */
    shape?: ContentShape
    /** Real row/block count for the reserve. */
    rows?: number
    /** Reserve a stats/toolbar line between header and body. */
    strip?: boolean
    className?: string
    contentClassName?: string
    children?: ReactNode
}) {
    return (
        <PageBody
            width={width ?? PAGE_TEMPLATE_WIDTH[template]}
            className={className}
        >
            <PageHeader
                eyebrow={eyebrow}
                title={title}
                badge={badge}
                chips={chips}
                description={description}
                actions={actions}
            />
            {children ?? (
                <div className="space-y-4 md:space-y-6">
                    {strip ? (
                        <div
                            aria-hidden
                            className="bg-muted/40 border-border/60 h-12 rounded-xl border"
                        />
                    ) : null}
                    <ContentReserve
                        shape={shape}
                        count={rows}
                        label={`Loading ${typeof title === 'string' ? title : 'page'}…`}
                        className={contentClassName}
                    />
                </div>
            )}
        </PageBody>
    )
}
