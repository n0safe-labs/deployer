import { CountBadge } from '../data/badge'
import { cn } from '../lib/cn'
import { DefaultLink } from '../lib/default-link'

import { pickCurrentTab, type TabItem } from './section-tabs-model'

import type { LinkComponent } from '../lib/types'

/**
 * Route-based tabs: every tab is a link to its own URL (so it can be bookmarked and the back
 * button works), and the one matching `current` gets `aria-current="page"`. For switching a view
 * without changing the URL use `SegmentedControl`.
 *
 * ```tsx
 * const pathname = usePathname()
 * <SectionTabs label="Service" current={pathname} link={AppLink}
 *   items={[{ href: base, label: 'Releases', exact: true }, { href: `${base}/logs`, label: 'Logs' }]} />
 * ```
 * Scrolls sideways on a phone instead of wrapping.
 */
export function SectionTabs({
    items,
    current,
    link: Link = DefaultLink,
    label,
    className,
}: {
    items: readonly TabItem[]
    /** The current pathname (`usePathname()`). */
    current: string
    link?: LinkComponent
    /** Names the navigation landmark: "Project", "Service". */
    label: string
    className?: string
}) {
    const active = pickCurrentTab(items, current)
    return (
        <nav
            aria-label={label}
            className={cn('border-border border-b', className)}
        >
            <ul
                className={cn(
                    // WRAP, not scroll. A project has twelve sections; on a laptop the
                    // strip scrolled, clipped the last tab ("Activi…") and drew a native
                    // scrollbar across the header. Wrapping to a second line shows every
                    // section and keeps the current one visible.
                    '-mb-px flex flex-wrap gap-x-1 gap-y-0'
                )}
            >
                {items.map((item) => {
                    const isCurrent = item.href === active
                    return (
                        <li key={item.href} className="shrink-0">
                            <Link
                                href={item.href}
                                aria-current={isCurrent ? 'page' : undefined}
                                className={cn(
                                    'inline-flex h-10 items-center gap-2 border-b-2 px-3 text-sm font-medium whitespace-nowrap',
                                    isCurrent
                                        ? 'border-primary text-foreground'
                                        : 'text-muted-foreground hover:text-foreground border-transparent'
                                )}
                            >
                                {item.label}
                                {item.count !== undefined ? (
                                    <CountBadge count={item.count} />
                                ) : null}
                            </Link>
                        </li>
                    )
                })}
            </ul>
        </nav>
    )
}
