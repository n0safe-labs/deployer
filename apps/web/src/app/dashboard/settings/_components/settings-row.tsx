import type { ComponentType, ReactNode } from 'react'

/** A typed route builder as `@/routes` generates them. */
export interface SettingsRoute {
    (): string
    Link: ComponentType<{
        className?: string
        children?: ReactNode
        'aria-current'?: 'page'
    }>
}

/**
 * One settings area on the hub: a 36 px row, not a card.
 *
 * Rows exist because the hub is an index, not a gallery: the title is the link,
 * the description says what it holds, and a fact — when a read the page already
 * made produced one — sits right-aligned in the data face.
 */
export function SettingsRow({
    title,
    description,
    icon: Icon,
    route,
    fact,
}: {
    title: string
    description: ReactNode
    icon: ComponentType<{ className?: string }>
    route: SettingsRoute
    fact?: ReactNode
}) {
    const RowLink = route.Link
    return (
        <li>
            <RowLink className="hover:bg-muted/40 focus-visible:ring-ring flex min-h-9 items-center gap-3 rounded-md px-3 py-2 focus-visible:ring-2 focus-visible:outline-none">
                <Icon aria-hidden className="text-muted-foreground size-4 shrink-0" />
                <span className="min-w-0 flex-1 truncate">
                    <span className="text-foreground text-sm font-medium">
                        {title}
                    </span>
                    <span className="text-muted-foreground ml-2 text-sm">
                        {description}
                    </span>
                </span>
                {fact ? (
                    <span className="text-muted-foreground shrink-0 font-mono text-xs tabular-nums">
                        {fact}
                    </span>
                ) : null}
            </RowLink>
        </li>
    )
}
