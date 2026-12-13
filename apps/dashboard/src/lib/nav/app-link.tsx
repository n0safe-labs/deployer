'use client'

import type { Route } from 'next'
import Link from 'next/link'
import { usePathname } from 'next/navigation'

import type { LinkComponent } from '@deployer/ui/dashboard'

import { isActivePath } from '@/lib/nav/active-path'
import { startNavigation } from '@/lib/nav/navigation-progress'
import { cn } from '@/lib/style/utils'

import type { ComponentProps, MouseEvent, ReactNode } from 'react'

export { isActivePath } from '@/lib/nav/active-path'

/** Only a plain left click navigates in the tab: everything else keeps its browser meaning. */
function isPlainLeftClick(event: MouseEvent<HTMLAnchorElement>): boolean {
    return (
        event.button === 0 &&
        !event.metaKey &&
        !event.ctrlKey &&
        !event.shiftKey &&
        !event.altKey
    )
}

/**
 * `download` is typed `any` by React's anchor attributes. Narrow it once, so neither the click
 * guard nor the rendered attribute carries an unsafe value.
 */
function downloadValue(download: unknown): string | true | undefined {
    return typeof download === 'string' || download === true
        ? download
        : undefined
}

function hasExternalRel(rel: string | undefined): boolean {
    return (
        rel?.split(/\s+/).some((token) => token.toLowerCase() === 'external') ??
        false
    )
}

/**
 * Whether this href is a different page in this origin. Query- and hash-only changes stay on the
 * same pathname and are not navigations the progress bar should cover.
 */
function isInternalPage(href: string): boolean {
    let target: URL
    try {
        target = new URL(href, window.location.href)
    } catch {
        return false
    }
    return (
        target.origin === window.location.origin &&
        target.pathname !== window.location.pathname
    )
}

/**
 * `next/link` shaped for the design system. Pass it wherever a component takes a `link` prop
 * (`<SectionTabs link={AppLink} />`, `<DataTable link={AppLink} />`) and as the child of an
 * `asChild` slot (`<Button asChild><AppLink href="/projects">Projects</AppLink></Button>`).
 *
 * A plain internal click also starts the route-change progress bar. Modified clicks, new tabs,
 * downloads, external links, `rel="external"` and links that stay on the same pathname are left
 * to the browser. The caller's `onClick` runs first, and can cancel the bar by preventing the
 * default.
 */
export const AppLink: LinkComponent = function AppLink({
    href,
    onClick,
    target,
    download,
    rel,
    ...props
}) {
    const downloadAttribute = downloadValue(download)

    function handleClick(event: MouseEvent<HTMLAnchorElement>): void {
        onClick?.(event)
        if (event.defaultPrevented) return
        if (target === '_blank') return
        if (downloadAttribute !== undefined) return
        if (hasExternalRel(rel)) return
        if (!isPlainLeftClick(event)) return
        if (!isInternalPage(href)) return
        startNavigation()
    }

    return (
        // AppLink's public API stays string (implements UI LinkComponent, serves external/data/mailto hrefs) — this wrapper is the documented boundary.
        <Link
            href={href as Route}
            target={target}
            download={downloadAttribute}
            rel={rel}
            onClick={handleClick}
            {...props}
        />
    )
}

/**
 * A link that knows when it points at the current page: sets `aria-current="page"` and lets
 * `className` depend on it. Used by the rail; use it for any other navigation list.
 */
export function NavLink({
    href,
    className,
    children,
    ...props
}: Omit<ComponentProps<typeof Link>, 'href' | 'className' | 'children'> & {
    href: string
    className?: string | ((active: boolean) => string)
    children: ReactNode | ((active: boolean) => ReactNode)
}) {
    const pathname = usePathname()
    const active = isActivePath(pathname, href)
    return (
        <AppLink
            href={href}
            aria-current={active ? 'page' : undefined}
            className={cn(
                typeof className === 'function' ? className(active) : className
            )}
            {...props}
        >
            {typeof children === 'function' ? children(active) : children}
        </AppLink>
    )
}
