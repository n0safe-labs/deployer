'use client'

import { usePathname, useRouter } from 'next/navigation'
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'

import {
    Dialog,
    DialogContent,
    DialogDescription,
    DialogHeader,
    DialogTitle,
} from '@n0safe-labs/ui/components/shadcn/dialog'

import { useCapabilities } from '@/lib/access/permissions'

import { openCommandPalette } from './command-palette-store'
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

            if (isTypingTarget(event.target) || mod || event.altKey) return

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
    }, [router, cancelG, index, ctx, registered])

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

            <Dialog open={helpOpen} onOpenChange={setHelpOpen}>
                <DialogContent className="max-w-md">
                    <DialogHeader>
                        <DialogTitle className="text-lg font-semibold tracking-tight">
                            Keyboard shortcuts
                        </DialogTitle>
                        <DialogDescription className="text-xs">
                            Move through the console without leaving the
                            keyboard.
                        </DialogDescription>
                    </DialogHeader>
                    <div className="grid gap-3">
                        <section className="grid gap-1">
                            <h3 className="text-muted-foreground px-2 text-xs font-medium">
                                Global
                            </h3>
                            {sections.global.map((binding) => (
                                <ShortcutRow
                                    key={binding.id}
                                    binding={binding}
                                />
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
                </DialogContent>
            </Dialog>
        </>
    )
}
