import { ChevronRight } from 'lucide-react'

import { DefaultLink } from '../lib/default-link'

import type { LinkComponent } from '../lib/types'

export interface Crumb {
    label: string
    /** Omit on the last crumb (the current page). */
    href?: string
}

/**
 * Where you are inside a nested page (`Projects / api-gateway / Logs`). The last crumb is the
 * current page and is not a link. Pass the app's link component as `link`.
 */
export function Breadcrumbs({
    items,
    link: Link = DefaultLink,
}: {
    items: readonly Crumb[]
    link?: LinkComponent
}) {
    return (
        <nav aria-label="Breadcrumb">
            <ol className="text-muted-foreground flex flex-wrap items-center gap-1.5">
                {items.map((item, index) => {
                    const last = index === items.length - 1
                    return (
                        <li
                            key={`${item.label}-${String(index)}`}
                            className="flex items-center gap-1.5"
                        >
                            {item.href !== undefined && !last ? (
                                <Link
                                    href={item.href}
                                    className="hover:text-foreground rounded-md underline-offset-2 hover:underline"
                                >
                                    {item.label}
                                </Link>
                            ) : (
                                <span
                                    aria-current={last ? 'page' : undefined}
                                    className={
                                        last ? 'text-foreground' : undefined
                                    }
                                >
                                    {item.label}
                                </span>
                            )}
                            {last ? null : (
                                <ChevronRight
                                    aria-hidden
                                    className="size-4 shrink-0 rtl:rotate-180"
                                />
                            )}
                        </li>
                    )
                })}
            </ol>
        </nav>
    )
}
