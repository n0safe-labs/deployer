'use client'

import { Search } from 'lucide-react'

import { openCommandPalette } from './command-palette-store'
import { bindingKeys } from './keymap'

/**
 * SearchTrigger — the header's ⌘K entry point.
 *
 * Fine pointers get the field-shaped control with the chord; a coarse pointer
 * gets a 44 px icon (the chord is unreadable on a phone and the field would
 * spend the header's width on a hint). Both open the same palette.
 */
export function SearchTrigger() {
    return (
        <button
            type="button"
            onClick={() => {
                openCommandPalette()
            }}
            className="group border-border/60 bg-background/60 text-muted-foreground hover:border-border hover:bg-background/90 focus-visible:ring-ring inline-flex size-11 shrink-0 items-center justify-center gap-2 rounded-lg border text-sm transition-colors focus-visible:ring-2 focus-visible:ring-offset-1 focus-visible:outline-none md:h-8 md:w-full md:max-w-64 md:justify-start md:px-2.5"
            aria-label="Open command palette"
        >
            <Search className="size-4 shrink-0 md:size-3.5" aria-hidden />
            <span className="hidden flex-1 truncate text-left text-xs md:block">
                Search…
            </span>
            <kbd className="border-border/60 bg-muted/40 text-muted-foreground hidden items-center gap-0.5 rounded-md border px-1.5 py-0.5 font-mono text-xs lg:inline-flex">
                {bindingKeys('global.palette') ?? '⌘K'}
            </kbd>
        </button>
    )
}
