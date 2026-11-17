'use client'

import { useRouter } from 'next/navigation'
import { useEffect, useState, useCallback, useRef } from 'react'

import {
    Dialog,
    DialogContent,
    DialogDescription,
    DialogHeader,
    DialogTitle,
} from '@n0safe-labs/ui/components/shadcn/dialog'

import { openCommandPalette } from './command-palette-store'
import { NAV_GROUPS } from './navigation'

/**
 * `g`-chords come from the navigation model, so the help sheet cannot offer a
 * name the rail stopped using (it once said "Docker" over a rail row called
 * "Engine", "admin system" over "Settings", and omitted `g n` entirely).
 */
const GO_TO_ENTRIES = NAV_GROUPS.flatMap((group) => group.items).flatMap(
    (item) =>
        item.shortcut?.startsWith('g ')
            ? [{ key: item.shortcut.slice(2), item }]
            : []
)

/** go-to bindings: press `g`, then a letter within the window. */
const GO_TO_BINDINGS: Record<string, string> = Object.fromEntries(
    GO_TO_ENTRIES.map(({ key, item }) => [key, item.url])
)

const SHORTCUT_ROWS: { keys: string; action: string }[] = [
    { keys: '⌘K / Ctrl K', action: 'Open command palette' },
    ...GO_TO_ENTRIES.map(({ key, item }) => ({
        keys: `g, then ${key}`,
        action: `Go to ${item.title.toLowerCase()}`,
    })),
    { keys: '⌘B / Ctrl B', action: 'Toggle sidebar' },
    { keys: '?', action: 'Show this help' },
    { keys: 'esc', action: 'Close dialogs / palette' },
]

function isTypingTarget(target: EventTarget | null): boolean {
    if (!(target instanceof HTMLElement)) return false
    const tag = target.tagName.toLowerCase()
    return (
        tag === 'input' ||
        tag === 'textarea' ||
        tag === 'select' ||
        target.isContentEditable ||
        target.getAttribute('role') === 'textbox'
    )
}

/**
 * KeyboardShortcutsProvider — global keyboard layer for the operator console.
 *   ⌘K / Ctrl+K → open the command palette
 *   g <letter>  → jump straight to a section (Linear-style)
 *   ?           → toggle shortcuts help
 *
 * Mounted once in the dashboard layout. All bindings are ignored while the
 * user is typing in a field.
 */
export function KeyboardShortcutsProvider() {
    const router = useRouter()
    const [helpOpen, setHelpOpen] = useState(false)
    const pendingG = useRef(false)
    const gTimer = useRef<ReturnType<typeof setTimeout> | null>(null)

    const cancelG = useCallback(() => {
        pendingG.current = false
        if (gTimer.current) {
            clearTimeout(gTimer.current)
            gTimer.current = null
        }
    }, [])

    useEffect(() => {
        const onKeyDown = (event: KeyboardEvent) => {
            const mod = event.metaKey || event.ctrlKey

            // ⌘K / Ctrl+K — palette
            if (mod && event.key.toLowerCase() === 'k') {
                event.preventDefault()
                openCommandPalette()
                return
            }

            if (isTypingTarget(event.target) || mod || event.altKey) return

            // ? — help. Never stack this sheet on a dialog that is already open
            // (its own open state still toggles).
            if (event.key === '?' || (event.shiftKey && event.key === '/')) {
                event.preventDefault()
                setHelpOpen((prev) =>
                    !prev && document.querySelector('[role="dialog"]')
                        ? prev
                        : !prev
                )
                return
            }

            // g <letter> — go-to
            if (event.key.toLowerCase() === 'g' && !pendingG.current) {
                pendingG.current = true
                gTimer.current = setTimeout(() => {
                    pendingG.current = false
                    gTimer.current = null
                }, 600)
                return
            }

            if (pendingG.current) {
                const href = GO_TO_BINDINGS[event.key.toLowerCase()]
                cancelG()
                if (href) {
                    event.preventDefault()
                    router.push(href)
                }
            }
        }

        window.addEventListener('keydown', onKeyDown)
        return () => {
            window.removeEventListener('keydown', onKeyDown)
            cancelG()
        }
    }, [router, cancelG])

    return (
        <Dialog open={helpOpen} onOpenChange={setHelpOpen}>
            <DialogContent className="max-w-md">
                <DialogHeader>
                    <DialogTitle className="text-lg font-semibold tracking-tight">
                        Keyboard shortcuts
                    </DialogTitle>
                    <DialogDescription className="text-xs">
                        Move through the console without leaving the keyboard.
                    </DialogDescription>
                </DialogHeader>
                <div className="grid gap-1 py-1">
                    {SHORTCUT_ROWS.map((row) => (
                        <div
                            key={row.keys}
                            className="odd:bg-muted/30 flex items-center justify-between gap-4 rounded-md px-2 py-1.5"
                        >
                            <span className="text-muted-foreground text-sm">
                                {row.action}
                            </span>
                            <kbd className="border-border/60 bg-background rounded-md border px-2 py-1 font-mono text-xs tabular-nums">
                                {row.keys}
                            </kbd>
                        </div>
                    ))}
                </div>
                <p className="border-border/60 bg-muted/20 text-muted-foreground rounded-md border border-dashed px-3 py-2 text-xs">
                    Tip: press{' '}
                    <kbd className="border-border/60 bg-background rounded-sm border px-1">
                        ⌘K
                    </kbd>{' '}
                    from anywhere to search pages, projects, and services.
                </p>
            </DialogContent>
        </Dialog>
    )
}
