'use client'

import {
    useHotkeys,
    type RegisterableHotkeyChord,
    type UseHotkeyDefinition,
} from '@tanstack/react-hotkeys'
import type { Route } from 'next'
import { usePathname, useRouter } from 'next/navigation'

import { ADMIN, INBOX, WORK } from '@/lib/nav/nav'
import { startNavigation } from '@/lib/nav/navigation-progress'
import { GroupsPath } from '@/routes'

/**
 * `g _` opens the platform's own services (the hidden `_internal` group). It is deliberately
 * not in the rail, the palette or the groups list: it is for the people who know it is there.
 */
const HIDDEN = [{ key: '_', href: GroupsPath({ path: ['_internal'] }) }]

const GO_TO = [...WORK, ...ADMIN, INBOX, ...HIDDEN]

/** How long after `g` the second key still counts. */
const WINDOW_MS = 1200

/**
 * "g" then a letter goes to a section: g b Board, g g Groups, g m Infrastructure, g h Shared
 * services, g t Databases, g r Deployments, g f Fleet, g n Network, g a Access, g o Metrics, g s
 * Settings, g i Inbox. `?` opens the keyboard shortcuts dialog (when a handler is given).
 *
 * Registered with TanStack Hotkeys: typed text is ignored (the manager's `auto` input policy),
 * the sequence window is the old 1.2 s, and the hotkeys panel in devtools lists every binding.
 * While a dialog is open the callbacks do nothing — the dialog's own keys own the keyboard.
 */
export function useGoToKeys(disabled: boolean, onShowShortcuts?: () => void) {
    const router = useRouter()
    const pathname = usePathname()

    /** Same rules as a rail link: no bar when the target is the page already on screen. */
    const goTo = (href: Route) => {
        if (href !== pathname) startNavigation()
        router.push(href)
    }

    const inDialog = () =>
        document.querySelector('[role="dialog"], [role="alertdialog"]') !== null
    const guarded = (action: () => void) => (): void => {
        if (inDialog()) return
        action()
    }

    const definitions: UseHotkeyDefinition[] = GO_TO.flatMap((item) =>
        item.key === undefined
            ? []
            : [
                  {
                      hotkey: [
                          'G',
                          item.key.toUpperCase() as RegisterableHotkeyChord,
                      ] as const,
                      callback: guarded(() => {
                          goTo(item.href)
                      }),
                  },
              ]
    )

    if (onShowShortcuts) {
        definitions.push({
            hotkey: '?',
            callback: guarded(onShowShortcuts),
        })
    }

    useHotkeys(definitions, {
        enabled: !disabled,
        timeout: WINDOW_MS,
        preventDefault: true,
    })
}
