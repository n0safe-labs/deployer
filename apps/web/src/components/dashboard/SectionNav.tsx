'use client'

import { useEffect, useRef } from 'react'

import { useUrlPathname } from './use-url-pathname'

import { cn } from '@n0safe-labs/ui/lib/utils'

import type { ComponentType, ReactNode } from 'react'

/** A typed route builder as `@/routes` generates them: callable for the URL, with a `Link`. */
interface SectionRoute {
    (): string
    Link: ComponentType<{
        className?: string
        children?: ReactNode
        'aria-current'?: 'page'
    }>
}

export interface SectionNavItem {
    title: string
    route: SectionRoute
    icon: ComponentType<{ className?: string }>
    /** Active only on this exact URL (use for an overview that is a prefix of its siblings). */
    exact?: boolean
    /** Hidden entirely when false — e.g. admin-only entries. */
    visible?: boolean
    /** Small trailing marker, e.g. a count of items waiting for a decision. */
    badge?: ReactNode
}

/**
 * The tab strip a dashboard SECTION shows on all of its pages (Network, Settings,
 * Nodes…). One component so every section navigates the same way, instead of each
 * growing its own variant.
 */
export function SectionNav({
    label,
    items,
}: {
    label: string
    items: readonly SectionNavItem[]
}) {
    const pathname = useUrlPathname()
    const navRef = useRef<HTMLElement | null>(null)

    /**
     * The strip scrolls horizontally on a phone, so the active section can sit
     * outside the visible three or four (wave-4/39 defect 11). Centre it on
     * mount and on every navigation; `block: 'nearest'` keeps the page from
     * jumping when the strip is already in view.
     */
    useEffect(() => {
        const active = navRef.current?.querySelector('[aria-current="page"]')
        active?.scrollIntoView({ block: 'nearest', inline: 'center' })
    }, [pathname])

    return (
        <nav
            ref={navRef}
            aria-label={label}
            className="-mb-2 flex gap-1 overflow-x-auto border-b"
        >
            {items
                .filter((item) => item.visible !== false)
                .map((item) => {
                    const url = item.route()
                    const active =
                        item.exact === true
                            ? pathname === url
                            : pathname.startsWith(url)
                    const Icon = item.icon
                    const ItemLink = item.route.Link
                    return (
                        <ItemLink
                            key={url}
                            aria-current={active ? 'page' : undefined}
                            className={cn(
                                '-mb-px inline-flex items-center gap-2 rounded-sm border-b-2 px-3 py-2 text-sm whitespace-nowrap transition-colors focus-visible:ring-ring/60 focus-visible:ring-2 focus-visible:outline-none [@media(pointer:coarse)]:min-h-11',
                                active
                                    ? 'border-primary text-foreground font-medium'
                                    : 'text-muted-foreground hover:text-foreground border-transparent'
                            )}
                        >
                            <Icon aria-hidden className="size-4" />
                            {item.title}
                            {item.badge}
                        </ItemLink>
                    )
                })}
        </nav>
    )
}
