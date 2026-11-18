'use client'

import { Button } from '@n0safe-labs/ui/components/shadcn/button'
import { Contrast as ContrastGlyph } from 'lucide-react'
import { useSyncExternalStore, type JSX } from 'react'

import { CONTRAST_STORAGE_KEY } from './contrast-boot'

type Contrast = 'normal' | 'more'

function read(): Contrast {
    try {
        const stored = localStorage.getItem(CONTRAST_STORAGE_KEY)
        if (stored === 'more' || stored === 'normal') return stored
    } catch {
        // Private mode: fall through to the OS preference.
    }
    return window.matchMedia('(prefers-contrast: more)').matches
        ? 'more'
        : 'normal'
}

function write(contrast: Contrast): void {
    const root = document.documentElement
    if (contrast === 'more') root.dataset.contrast = 'more'
    else delete root.dataset.contrast
    try {
        localStorage.setItem(CONTRAST_STORAGE_KEY, contrast)
    } catch {
        // Private mode: the attribute still applies for this session.
    }
}

const LISTENERS = new Set<() => void>()

function subscribe(listener: () => void): () => void {
    LISTENERS.add(listener)
    return () => {
        LISTENERS.delete(listener)
    }
}

function notify(): void {
    for (const listener of LISTENERS) listener()
}

/**
 * The high-contrast switch on Settings → Account.
 *
 * `aria-pressed` rather than a checkbox: the ring, the borders and the text
 * floors change together, and the label stays the same word ("Higher
 * contrast") either way. Reads after mount so the server and the client agree.
 */
export function ContrastToggle(): JSX.Element {
    // The stored preference is an external store: the server paints "normal"
    // and the client snapshot follows hydration, with no state-in-effect.
    const contrast = useSyncExternalStore(subscribe, read, () => 'normal')

    return (
        <Button
            type="button"
            variant="outline"
            size="sm"
            aria-pressed={contrast === 'more'}
            onClick={() => {
                const next: Contrast = contrast === 'more' ? 'normal' : 'more'
                write(next)
                notify()
            }}
        >
            <ContrastGlyph aria-hidden="true" />
            {contrast === 'more' ? 'Contrast: higher' : 'Contrast: normal'}
        </Button>
    )
}
