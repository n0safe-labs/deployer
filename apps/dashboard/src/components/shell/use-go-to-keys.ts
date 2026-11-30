'use client'

import { useRouter } from 'next/navigation'
import { useEffect } from 'react'

import { ADMIN, INBOX, isTypingTarget, WORK } from '@/lib/nav'

/**
 * `g _` opens the platform's own services (the hidden `_internal` group). It is deliberately
 * not in the rail, the palette or the groups list: it is for the people who know it is there.
 */
const HIDDEN = [{ key: '_', href: '/groups/_internal' }]

const GO_TO = [...WORK, ...ADMIN, INBOX, ...HIDDEN]

/** How long after `g` the second key still counts. */
const WINDOW_MS = 1200

/**
 * "g" then a letter goes to a section: g b Board, g g Groups, g m Infrastructure, g h Shared
 * services, g r Releases, g f Fleet, g n Network, g a Access, g s Settings, g i Inbox. `?` opens
 * the keyboard shortcuts dialog (when a handler is given). Ignored
 * while typing, with a modifier held, or while a dialog is open (it would fight the dialog's own
 * keys).
 */
export function useGoToKeys(disabled: boolean, onShowShortcuts?: () => void) {
    const router = useRouter()

    useEffect(() => {
        if (disabled) return
        let armedAt = 0

        function onKeyDown(event: KeyboardEvent) {
            if (event.metaKey || event.ctrlKey || event.altKey || event.isComposing) return
            if (isTypingTarget(event.target)) return
            if (document.querySelector('[role="dialog"], [role="alertdialog"]')) return
            if (event.key === '?' && onShowShortcuts) {
                event.preventDefault()
                armedAt = 0
                onShowShortcuts()
                return
            }
            const key = event.key.toLowerCase()
            const now = Date.now()
            if (armedAt !== 0 && now - armedAt <= WINDOW_MS) {
                armedAt = 0
                const target = GO_TO.find((item) => item.key === key)
                if (target) {
                    event.preventDefault()
                    router.push(target.href)
                }
                return
            }
            armedAt = key === 'g' ? now : 0
        }

        window.addEventListener('keydown', onKeyDown)
        return () => {
            window.removeEventListener('keydown', onKeyDown)
        }
    }, [disabled, router, onShowShortcuts])
}
