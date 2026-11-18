'use client'

import {
    useCallback,
    useEffect,
    useMemo,
    useRef,
    useState,
    type KeyboardEvent,
} from 'react'

import { useAnnounce } from '@/components/dashboard/PageAnnouncer'
import { usePageKeymap, type KeyBinding } from '@/components/dashboard/keymap'

/**
 * Layer-2 list cursor (39 §Target, 36 §3.2).
 *
 * The table is ONE tab stop: the region takes focus, `j`/`k` move a row cursor,
 * `↵` opens, `x` selects, `a` reaches the row's actions and `/` the filter.
 * Bound to the shell registry through `usePageKeymap`, so `?` lists these keys
 * under "On this page" without a second shortcut table.
 */
export interface ListCursorOptions {
    /** Stable row keys in visual order. A refetch reorders without losing the row. */
    keys: readonly string[]
    /** `false` keeps the hook mounted but inert. */
    enabled?: boolean
    /** Registration owner; one list per page uses the default. */
    owner?: string
    /** `↵` — open the active row. */
    onActivate?: (index: number) => void
    /** `x` — toggle the active row's selection. */
    onToggleSelect?: (index: number) => void
    /**
     * Called with the new index before `↵`/`a` can reach it: a windowed table
     * mounts rows on demand, so the cursor moves the window with it.
     */
    onReveal?: (index: number) => void
    /** `a` — the row renders actions inside `[data-row-actions]`. */
    rowActions?: boolean
}

export interface ListCursor {
    /** -1 until the cursor is placed; derived, so a shrinking list cannot point past its end. */
    activeIndex: number
    /** Callback ref for the focusable scroll region. */
    registerRegion: (node: HTMLDivElement | null) => void
    /** Call from the region's keydown; `true` means the cursor consumed the key. */
    onKeyDown: (event: KeyboardEvent<HTMLElement>) => boolean
}

const NEXT_ROW: KeyBinding = {
    id: 'list.next',
    keys: 'j',
    label: 'Move to the next row',
    scope: 'page',
}

const PREVIOUS_ROW: KeyBinding = {
    id: 'list.previous',
    keys: 'k',
    label: 'Move to the previous row',
    scope: 'page',
}

const OPEN_ROW: KeyBinding = {
    id: 'list.open',
    keys: '↵',
    label: 'Open the focused row',
    scope: 'page',
}

const TOGGLE_ROW: KeyBinding = {
    id: 'list.select',
    keys: 'x',
    label: 'Select the focused row',
    scope: 'page',
}

const ROW_ACTIONS: KeyBinding = {
    id: 'list.actions',
    keys: 'a',
    label: "Open the focused row's actions",
    scope: 'page',
}

const FOCUS_FILTER: KeyBinding = {
    id: 'list.filter',
    keys: '/',
    label: 'Focus the list filter',
    scope: 'page',
}

const CLEAR_CURSOR: KeyBinding = {
    id: 'list.clear',
    keys: 'Esc',
    label: 'Clear the row cursor',
    scope: 'page',
}

export function useListCursor({
    keys,
    enabled = true,
    owner = 'list-cursor',
    onActivate,
    onToggleSelect,
    onReveal,
    rowActions = false,
}: ListCursorOptions): ListCursor {
    const count = keys.length
    // The cursor is the row's key, not its offset: a refetch may insert, drop or
    // reorder rows, and the cursor follows the row it was on.
    const [activeKey, setActiveKey] = useState<string | null>(null)
    const activeIndex = activeKey === null ? -1 : keys.indexOf(activeKey)

    const regionRef = useRef<HTMLDivElement | null>(null)
    const registerRegion = useCallback((node: HTMLDivElement | null) => {
        regionRef.current = node
    }, [])
    const announce = useAnnounce()

    const clear = useCallback(() => {
        setActiveKey(null)
    }, [])

    const move = useCallback(
        (delta: number) => {
            if (count === 0) return
            const from = activeIndex < 0 ? 0 : activeIndex
            const next = Math.min(count - 1, Math.max(0, from + delta))
            setActiveKey(keys[next] ?? null)
            onReveal?.(next)
            announce(`Row ${String(next + 1)} of ${String(count)}`)
        },
        [activeIndex, announce, count, keys, onReveal]
    )

    const focusFilter = useCallback(() => {
        const region = regionRef.current
        if (!region) return
        const page = region.closest('main') ?? document
        const fields = Array.from(
            page.querySelectorAll<HTMLInputElement>(
                'input[type="search"], input[type="text"], input:not([type])'
            )
        ).filter(
            (field) =>
                (field.compareDocumentPosition(region) &
                    Node.DOCUMENT_POSITION_FOLLOWING) !==
                0
        )
        ;(fields.at(-1) ?? fields[0])?.focus()
    }, [])

    const onKeyDown = useCallback(
        (event: KeyboardEvent<HTMLElement>): boolean => {
            if (!enabled || event.defaultPrevented) return false
            if (event.metaKey || event.ctrlKey || event.altKey) return false

            const key = event.key
            const lower = key.toLowerCase()

            if (lower === 'j') {
                event.preventDefault()
                move(1)
                return true
            }
            if (lower === 'k') {
                event.preventDefault()
                move(-1)
                return true
            }
            if (key === 'Escape') {
                clear()
                return true
            }
            if (key === '/') {
                event.preventDefault()
                focusFilter()
                return true
            }
            if (activeIndex < 0) return false
            if (key === 'Enter' && onActivate) {
                event.preventDefault()
                onActivate(activeIndex)
                return true
            }
            if (lower === 'x' && onToggleSelect) {
                event.preventDefault()
                onToggleSelect(activeIndex)
                return true
            }
            if (lower === 'a' && rowActions) {
                event.preventDefault()
                const row = regionRef.current?.querySelector<HTMLElement>(
                    `[data-row-index="${String(activeIndex)}"]`
                )
                row?.querySelector<HTMLElement>(
                    '[data-row-actions] button, [data-row-actions] a, [data-row-actions] [role="button"]'
                )?.focus()
                return true
            }
            return false
        },
        [
            activeIndex,
            clear,
            enabled,
            focusFilter,
            move,
            onActivate,
            onToggleSelect,
            rowActions,
        ]
    )

    const canOpen = onActivate !== undefined
    const canSelect = onToggleSelect !== undefined

    const bindings = useMemo<readonly KeyBinding[]>(() => {
        if (!enabled || count === 0) return []
        const rows: KeyBinding[] = [NEXT_ROW, PREVIOUS_ROW]
        if (canOpen) rows.push(OPEN_ROW)
        if (canSelect) rows.push(TOGGLE_ROW)
        if (rowActions) rows.push(ROW_ACTIONS)
        rows.push(FOCUS_FILTER, CLEAR_CURSOR)
        return rows
    }, [canOpen, canSelect, count, enabled, rowActions])

    usePageKeymap(owner, bindings)

    // Keep the cursor visible without moving the page for a row already in view.
    useEffect(() => {
        if (activeIndex < 0) return
        regionRef.current
            ?.querySelector<HTMLElement>('[data-cursor]')
            ?.scrollIntoView({ block: 'nearest' })
    }, [activeIndex])

    return { activeIndex, registerRegion, onKeyDown }
}
