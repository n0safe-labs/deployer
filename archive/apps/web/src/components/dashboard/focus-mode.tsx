'use client'

import { useSyncExternalStore, type ReactNode } from 'react'

import { DashboardBreadcrumbsLive } from './DashboardBreadcrumbsLive'

/**
 * Focus mode — `⌘.` gives the page the whole canvas (`wave-3/39`, feature 3).
 *
 * The rail and the header leave the layout, the page keeps one breadcrumb pill,
 * and one 44 px "Exit focus · Esc" control floats bottom-right. Session-only:
 * nothing is written to the URL or storage, and `Esc` restores the element that
 * had focus when the mode was entered (falling back to the page `h1` when that
 * element left the DOM).
 */
let active = false
let previous: HTMLElement | null = null

const listeners = new Set<() => void>()

function emit(): void {
    for (const listener of listeners) listener()
}

function subscribe(listener: () => void): () => void {
    listeners.add(listener)
    return () => {
        listeners.delete(listener)
    }
}

function snapshot(): boolean {
    return active
}

/** True while the shell is in focus mode; safe outside React. */
export function focusModeActive(): boolean {
    return active
}

export function enterFocusMode(): void {
    if (active) return
    active = true
    const current = document.activeElement
    previous = current instanceof HTMLElement ? current : null
    emit()
}

export function exitFocusMode(): void {
    if (!active) return
    active = false
    const target = previous
    previous = null
    emit()
    requestAnimationFrame(() => {
        if (target !== null && target !== document.body && target.isConnected) {
            target.focus()
            return
        }
        document.querySelector<HTMLElement>('main h1')?.focus()
    })
}

/** Toggle, returning the state the shell is in after the call. */
export function toggleFocusMode(): boolean {
    if (active) exitFocusMode()
    else enterFocusMode()
    return active
}

export function useFocusMode(): boolean {
    return useSyncExternalStore(subscribe, snapshot, () => false)
}

/**
 * The focus-mode canvas. `data-focus` is the state contract; the children that
 * must leave are wrapped in `FocusModeHide`, so no stylesheet has to know the
 * rail's DOM.
 */
export function FocusModeScope({ children }: { children: ReactNode }) {
    const on = useFocusMode()
    return (
        <div data-focus={on ? 'on' : 'off'} className="contents">
            {children}
            {on ? <FocusModeBar /> : null}
        </div>
    )
}

/** Render children only while the rail/header are part of the layout. */
export function FocusModeHide({ children }: { children: ReactNode }) {
    return useFocusMode() ? null : <>{children}</>
}

function FocusModeBar() {
    return (
        <>
            <div className="pointer-events-none fixed inset-x-0 top-0 z-20 flex justify-center p-3">
                <div className="bg-background/90 border-border/60 pointer-events-auto max-w-[min(42rem,100%)] rounded-full border px-3 py-1.5 shadow-sm backdrop-blur">
                    <DashboardBreadcrumbsLive />
                </div>
            </div>
            <button
                type="button"
                onClick={exitFocusMode}
                className="bg-background/95 border-border/70 hover:bg-muted focus-visible:ring-ring fixed right-4 bottom-4 z-20 inline-flex h-11 items-center gap-2 rounded-full border px-4 text-sm font-medium shadow-sm backdrop-blur focus-visible:ring-2 focus-visible:outline-none"
            >
                Exit focus
                <kbd className="border-border/60 bg-muted/40 rounded-sm border px-1.5 py-0.5 font-mono text-xs">
                    Esc
                </kbd>
            </button>
        </>
    )
}
