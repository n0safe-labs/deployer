'use client'

import { usePathname, useRouter } from 'next/navigation'
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'

import { FormSheet } from '@/components/forms'
import { useCapabilities } from '@/lib/access/permissions'

import { openCommandPalette } from './command-palette-store'
import { exitFocusMode, focusModeActive, toggleFocusMode } from './focus-mode'
import {
    CHORD_WINDOW_MS,
    availableActions,
    chordBindings,
    chordIndex,
    shortcutSections,
    useRegisteredKeymap,
    type ActionDef,
    type KeyBinding,
    type KeymapContext,
} from './keymap'
import { useAnnounce } from './PageAnnouncer'
import { copyViewLink } from './view-link'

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
 * A dialog, menu or listbox that owns the keyboard right now.
 *
 * `g` chords used to navigate the page behind an open confirm dialog (only `?`
 * checked); any overlay that declares one of these roles now swallows both, so
 * the decision in front of the operator cannot disappear.
 */
function hasOpenLayer(): boolean {
    return (
        document.querySelector(
            '[role="dialog"], [role="alertdialog"], [role="menu"], [role="listbox"]'
        ) !== null
    )
}

function runAction(action: ActionDef): void {
    void action.run()
}

function ShortcutRow({ binding }: { binding: KeyBinding }) {
    return (
        <div className="odd:bg-muted/30 flex items-center justify-between gap-4 rounded-md px-2 py-1.5">
            <span className="text-muted-foreground min-w-0 truncate text-sm">
                {binding.label}
            </span>
            <kbd className="border-border/60 bg-background shrink-0 rounded-md border px-2 py-1 font-mono text-xs tabular-nums">
                {binding.keys}
            </kbd>
        </div>
    )
}

/**
 * KeyboardShortcutsProvider — the global keyboard layer, and the `?` sheet.
 *
 *   ⌘K / Ctrl K → open the command palette
 *   ⌘.          → focus mode; Esc restores the rail/header and the last focus
 *   y           → copy this view's URL (filters and pane included)
 *   g <key>     → jump to a section (with a HUD listing the targets)
 *   ?           → this sheet, derived from `keymap.ts`
 *   <key>       → a page verb registered through `usePaletteActions`
 *
 * Nothing fires while the operator is typing, or while a dialog/menu/listbox
 * owns the keyboard. Mounted once in the dashboard layout.
 */
export function KeyboardShortcutsProvider() {
    const router = useRouter()
    const pathname = usePathname()
    const capabilities = useCapabilities()
    const registered = useRegisteredKeymap()
    const announce = useAnnounce()

    const [helpOpen, setHelpOpen] = useState(false)
    const [pendingG, setPendingG] = useState(false)

    const pendingRef = useRef(false)
    const gTimer = useRef<ReturnType<typeof setTimeout> | null>(null)

    const ctx = useMemo<KeymapContext>(
        () => ({ pathname, capabilities }),
        [pathname, capabilities]
    )
    const index = useMemo(() => chordIndex(ctx), [ctx])
    const targets = useMemo(() => chordBindings(ctx), [ctx])
    const sections = useMemo(
        () => shortcutSections(ctx, registered),
        [ctx, registered]
    )

    const cancelG = useCallback(() => {
        pendingRef.current = false
        setPendingG(false)
        if (gTimer.current) {
            clearTimeout(gTimer.current)
            gTimer.current = null
        }
    }, [])

    useEffect(() => {
        const onKeyDown = (event: KeyboardEvent) => {
            const mod = event.metaKey || event.ctrlKey

            // ⌘K / Ctrl+K — palette. Allowed from text fields and from overlays.
            if (mod && event.key.toLowerCase() === 'k') {
                event.preventDefault()
                openCommandPalette()
                return
            }

            if (event.altKey) return

            // A text field swallows every key except the two that leave it:
            // `⌘K` above, and `Esc` when focus mode is the layer underneath.
            if (isTypingTarget(event.target)) {
                if (
                    event.key === 'Escape' &&
                    focusModeActive() &&
                    !hasOpenLayer()
                ) {
                    event.preventDefault()
                    exitFocusMode()
                    announce('Focus mode off')
                }
                return
            }

            // `⌘.` (and `⌘⇧.` on layouts where shift changes `key`) leaves the
            // rail and header behind. Executed here rather than in the sheet, so
            // the mode is available on every route the shell renders.
            if (mod) {
                if (event.code === 'Period' || event.key === '.') {
                    event.preventDefault()
                    const on = toggleFocusMode()
                    announce(
                        on
                            ? 'Focus mode on. Rail and header hidden. Escape exits.'
                            : 'Focus mode off'
                    )
                }
                return
            }

            // An overlay (dialog, menu, palette, select) owns the keyboard.
            if (hasOpenLayer()) {
                cancelG()
                return
            }

            if (pendingRef.current) {
                const chord = event.key.toLowerCase()
                if (chord === 'escape') {
                    cancelG()
                    return
                }
                const binding = index.get(chord)
                cancelG()
                if (binding?.href) {
                    event.preventDefault()
                    router.push(binding.href)
                }
                return
            }

            // Esc unwinds exactly one layer: an overlay above already returned,
            // so the next layer down is focus mode.
            if (event.key === 'Escape' && focusModeActive()) {
                event.preventDefault()
                exitFocusMode()
                announce('Focus mode off')
                return
            }

            // Layer 0: the view is the URL, so a copy needs no serialiser.
            if (event.key.toLowerCase() === 'y') {
                event.preventDefault()
                void copyViewLink().then((copied) => {
                    announce(
                        copied
                            ? 'View link copied'
                            : 'Could not copy the view link'
                    )
                })
                return
            }

            if (event.key === '?' || (event.shiftKey && event.key === '/')) {
                event.preventDefault()
                setHelpOpen(true)
                return
            }

            if (event.key.toLowerCase() === 'g') {
                if (index.size === 0) return
                event.preventDefault()
                pendingRef.current = true
                setPendingG(true)
                gTimer.current = setTimeout(() => {
                    pendingRef.current = false
                    setPendingG(false)
                    gTimer.current = null
                }, CHORD_WINDOW_MS)
                return
            }

            // Layer 3: a verb the mounted page bound to a single key.
            const action = availableActions(registered.actions, ctx).find(
                (candidate) =>
                    candidate.keys?.toLowerCase() === event.key.toLowerCase()
            )
            if (action) {
                event.preventDefault()
                runAction(action)
            }
        }

        window.addEventListener('keydown', onKeyDown)
        return () => {
            window.removeEventListener('keydown', onKeyDown)
            cancelG()
        }
    }, [router, cancelG, index, ctx, registered, announce])

    return (
        <>
            {/* `g` HUD: the pending chord is visible, and lists only targets the
                session can actually open. */}
            {pendingG ? (
                <div
                    role="status"
                    aria-live="polite"
                    className="border-border/60 bg-popover text-popover-foreground fixed bottom-4 left-4 z-50 w-64 rounded-lg border p-2 shadow-lg"
                >
                    <p className="text-muted-foreground px-1 pb-1 text-xs">
                        Press a key to go…
                    </p>
                    <div className="grid gap-0.5">
                        {targets.map((binding) => (
                            <div
                                key={binding.id}
                                className="flex items-center gap-2 rounded-sm px-1 py-0.5 text-xs"
                            >
                                <kbd className="border-border/60 bg-muted/40 min-w-5 rounded-sm border px-1 text-center font-mono">
                                    {binding.chord}
                                </kbd>
                                <span className="truncate">
                                    {binding.label}
                                </span>
                            </div>
                        ))}
                    </div>
                </div>
            ) : null}

            <FormSheet
                open={helpOpen}
                onOpenChange={setHelpOpen}
                title="Keyboard shortcuts"
                description="Move through the console without leaving the keyboard."
            >
                <div className="grid gap-3">
                    <section className="grid gap-1">
                        <h3 className="text-muted-foreground px-2 text-xs font-medium">
                            Global
                        </h3>
                        {sections.global.map((binding) => (
                            <ShortcutRow key={binding.id} binding={binding} />
                        ))}
                    </section>
                    {sections.page.length > 0 ? (
                        <section className="grid gap-1">
                            <h3 className="text-muted-foreground px-2 text-xs font-medium">
                                On this page
                            </h3>
                            {sections.page.map((binding) => (
                                <ShortcutRow
                                    key={binding.id}
                                    binding={binding}
                                />
                            ))}
                        </section>
                    ) : null}
                </div>
            </FormSheet>
        </>
    )
}
