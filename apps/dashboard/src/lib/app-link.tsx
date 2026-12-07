'use client'

import Link from 'next/link'
import { usePathname } from 'next/navigation'

import type { LinkComponent } from '@deployer/ui/dashboard'

import { cn } from '@/lib/utils'

import type { ComponentProps, ReactNode } from 'react'

/**
 * `next/link` shaped for the design system. Pass it wherever a component takes a `link` prop
 * (`<SectionTabs link={AppLink} />`, `<DataTable link={AppLink} />`) and as the child of an
 * `asChild` slot (`<Button asChild><AppLink href="/projects">Projects</AppLink></Button>`).
 */
export const AppLink: LinkComponent = function AppLink({ href, ...props }) {
    return <Link href={href} {...props} />
}

/** Is `href` the current section? `/` matches only itself; everything else matches by prefix. */
export function isActivePath(pathname: string, href: string): boolean {
    if (href === '/') return pathname === '/'
    return pathname === href || pathname.startsWith(`${href}/`)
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
        <Link
            href={href}
            aria-current={active ? 'page' : undefined}
            className={cn(
                typeof className === 'function' ? className(active) : className
            )}
            {...props}
        >
            {typeof children === 'function' ? children(active) : children}
        </Link>
    )
}
