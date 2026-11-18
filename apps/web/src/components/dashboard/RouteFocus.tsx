'use client'

import { usePathname } from 'next/navigation'
import { useEffect, useRef } from 'react'

import { useAnnounce } from './PageAnnouncer'

/**
 * Route focus (36 §3.1): a client navigation moves focus to the new page's `h1`
 * and announces it once. The first paint is left alone — the browser already
 * starts there, and stealing focus on load would skip the skip link.
 */
export function RouteFocus() {
    const pathname = usePathname()
    const announce = useAnnounce()
    const previous = useRef(pathname)

    useEffect(() => {
        if (previous.current === pathname) return
        previous.current = pathname
        const heading = document.querySelector<HTMLElement>('main h1')
        if (!heading) return
        if (heading.tabIndex < 0) heading.setAttribute('tabindex', '-1')
        const frame = requestAnimationFrame(() => {
            heading.focus({ preventScroll: true })
        })
        const title = heading.textContent?.trim()
        if (title) announce(`Navigated to ${title}`)
        return () => {
            cancelAnimationFrame(frame)
        }
    }, [pathname, announce])

    return null
}
