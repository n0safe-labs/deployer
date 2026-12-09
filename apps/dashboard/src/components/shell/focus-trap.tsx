'use client'

import { useEffect, useRef, type ReactNode } from 'react'

/**
 * The elements a keyboard can land on, in document order.
 *
 * `:visible` is deliberately not used: jsdom and the first render before layout have no
 * geometry, and the drawer is mounted only while it is open. A `display:none` branch is not
 * rendered at all, so what is in the DOM here is what the person can reach.
 */
const FOCUSABLE = [
    'a[href]',
    'button:not([disabled])',
    'input:not([disabled]):not([type="hidden"])',
    'select:not([disabled])',
    'textarea:not([disabled])',
    '[tabindex]:not([tabindex="-1"])',
    '[contenteditable="true"]',
].join(',')

function focusableIn(container: HTMLElement): HTMLElement[] {
    return [...container.querySelectorAll<HTMLElement>(FOCUSABLE)].filter(
        (element) => element.getAttribute('aria-hidden') !== 'true'
    )
}

export interface FocusTrapProps {
    children: ReactNode
    /** Close the overlay when Escape is pressed inside it. */
    onEscape?: () => void
    /** Accessible name of the dialog the trap wraps. */
    label: string
    className?: string
}

/**
 * Keeps Tab inside a modal overlay and hands focus back when it closes.
 *
 * The shell used to close its phone drawer on Escape but left focus on the page behind it:
 * Tab then walked the obscured content and a screen reader stayed on the old screen. The
 * trap focuses the first control on open, wraps Tab/Shift+Tab, stops Escape at the overlay,
 * and restores the control that opened it on unmount.
 *
 * Radix dialogs already do this for themselves; this is for the hand-built drawer.
 */
export function FocusTrap({
    children,
    onEscape,
    label,
    className,
}: FocusTrapProps) {
    const containerRef = useRef<HTMLDivElement>(null)
    const restoreRef = useRef<HTMLElement | null>(null)
    // The callback is usually an inline arrow; keeping it in a ref means a parent render
    // cannot tear the effect down (and bounce focus) while the overlay is still open.
    const escapeRef = useRef(onEscape)
    useEffect(() => {
        escapeRef.current = onEscape
    })

    useEffect(() => {
        const container = containerRef.current
        if (container === null) return
        const node: HTMLDivElement = container
        const previous = document.activeElement
        restoreRef.current = previous instanceof HTMLElement ? previous : null
        const firstFocus = focusableIn(node)[0]
        ;(firstFocus ?? node).focus()

        function onKeyDown(event: KeyboardEvent) {
            if (event.key === 'Escape') {
                event.preventDefault()
                event.stopPropagation()
                escapeRef.current?.()
                return
            }
            if (event.key !== 'Tab') return
            const focusable = focusableIn(node)
            const first = focusable[0]
            const last = focusable[focusable.length - 1]
            if (first === undefined || last === undefined) {
                event.preventDefault()
                node.focus()
                return
            }
            const active = document.activeElement
            const outside = !(active instanceof Node) || !node.contains(active)
            if (event.shiftKey && (active === first || outside)) {
                event.preventDefault()
                last.focus()
                return
            }
            if (!event.shiftKey && (active === last || outside)) {
                event.preventDefault()
                first.focus()
            }
        }

        node.addEventListener('keydown', onKeyDown)
        return () => {
            node.removeEventListener('keydown', onKeyDown)
            const restore = restoreRef.current
            if (restore?.isConnected === true) restore.focus()
        }
    }, [])

    return (
        <div
            ref={containerRef}
            role="dialog"
            aria-modal="true"
            aria-label={label}
            tabIndex={-1}
            className={className}
            data-focus-trap=""
        >
            {children}
        </div>
    )
}
