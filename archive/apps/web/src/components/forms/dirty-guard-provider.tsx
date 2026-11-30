'use client'

import {
    createContext,
    useCallback,
    useContext,
    useEffect,
    useMemo,
    useRef,
} from 'react'

import type { ReactNode } from 'react'

const DEFAULT_MESSAGE = 'You have unsaved changes. Leave this page?'

export interface DirtyGuardRegistry {
    /** Registers a dirty check; returns the unregister function. */
    register: (isDirty: () => boolean) => () => void
    /** True when there is nothing dirty or the operator confirmed leaving. */
    confirmNavigation: () => boolean
}

const DirtyGuardContext = createContext<DirtyGuardRegistry | null>(null)

const allowNavigation = () => true

export function useDirtyGuardRegistry(): DirtyGuardRegistry | null {
    return useContext(DirtyGuardContext)
}

/** The shell's leave prompt, for buttons that push a route themselves. */
export function useConfirmNavigation(): () => boolean {
    return useContext(DirtyGuardContext)?.confirmNavigation ?? allowNavigation
}

export interface DirtyGuardProviderProps {
    children: ReactNode
    message?: string
}

/**
 * One leave prompt for every dirty form. Mount it in the dashboard shell;
 * links are intercepted in capture phase so `preventDefault()` also stops
 * Next's `<Link>` handler. Reload and close are covered by `useDirtyGuard`.
 *
 * ponytail: browser Back is not intercepted (it needs a pushed history
 * sentinel); add a `popstate` guard here if in-app Back must prompt.
 */
export function DirtyGuardProvider({
    children,
    message = DEFAULT_MESSAGE,
}: DirtyGuardProviderProps) {
    const checks = useRef(new Set<() => boolean>())
    const messageRef = useRef(message)

    useEffect(() => {
        messageRef.current = message
    }, [message])

    const confirmNavigation = useCallback(() => {
        let dirty = false
        for (const check of checks.current) {
            if (check()) dirty = true
        }
        return dirty ? window.confirm(messageRef.current) : true
    }, [])

    const register = useCallback((check: () => boolean) => {
        checks.current.add(check)
        return () => {
            checks.current.delete(check)
        }
    }, [])

    useEffect(() => {
        function handleClick(event: MouseEvent) {
            if (event.defaultPrevented || event.button !== 0) return
            if (
                event.metaKey ||
                event.ctrlKey ||
                event.shiftKey ||
                event.altKey
            )
                return

            const target = event.target
            const anchor =
                target instanceof Element ? target.closest('a[href]') : null
            if (!(anchor instanceof HTMLAnchorElement)) return
            if (anchor.target && anchor.target !== '_self') return
            if (anchor.hasAttribute('download')) return

            const url = new URL(anchor.href, window.location.href)
            if (url.origin !== window.location.origin) return
            const here = window.location.pathname + window.location.search
            if (url.pathname + url.search === here) return

            if (!confirmNavigation()) event.preventDefault()
        }

        document.addEventListener('click', handleClick, true)
        return () => {
            document.removeEventListener('click', handleClick, true)
        }
    }, [confirmNavigation])

    const value = useMemo(
        () => ({ register, confirmNavigation }),
        [register, confirmNavigation]
    )

    return (
        <DirtyGuardContext.Provider value={value}>
            {children}
        </DirtyGuardContext.Provider>
    )
}
