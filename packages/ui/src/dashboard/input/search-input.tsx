'use client'

import { Search, X } from 'lucide-react'
import { useEffect, useRef, useState, type ComponentProps } from 'react'

import { cn } from '../lib/cn'

import { CONTROL } from './control-styles'
import { fieldProps, useFieldControl } from './field-context'

/**
 * A search box with a clear button; Escape clears it.
 *
 * `value` is the committed value (typically from the URL). With `debounceMs` the box keeps what
 * you type locally and commits `onValueChange` after you pause, so the URL and the request do
 * not fire per keystroke; the box never snaps back while you type. Without it, every keystroke
 * commits.
 */
export function SearchInput({
    value,
    onValueChange,
    debounceMs = 0,
    placeholder = 'Search',
    className,
    ...props
}: Omit<ComponentProps<'input'>, 'value' | 'onChange' | 'type'> & {
    value: string
    onValueChange: (value: string) => void
    debounceMs?: number
}) {
    const field = useFieldControl()
    const [draft, setDraft] = useState(value)
    const [seen, setSeen] = useState(value)
    const [emitted, setEmitted] = useState<string | null>(null)
    const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined)

    // The committed value changed. If it is not an echo of something we sent, it came from
    // outside (a "Clear filters" button): take it. Adjusting state during render is the
    // documented way to derive state from props.
    if (value !== seen) {
        setSeen(value)
        if (value !== emitted) {
            setDraft(value)
            setEmitted(null)
        }
    }

    useEffect(
        () => () => {
            clearTimeout(timer.current)
        },
        []
    )

    function commit(next: string) {
        clearTimeout(timer.current)
        if (debounceMs <= 0) {
            onValueChange(next)
            return
        }
        timer.current = setTimeout(() => {
            setEmitted(next)
            onValueChange(next)
        }, debounceMs)
    }

    function change(next: string) {
        setDraft(next)
        commit(next)
    }

    function clear() {
        clearTimeout(timer.current)
        setDraft('')
        setEmitted('')
        onValueChange('')
    }

    return (
        <div className={cn('relative w-full', className)}>
            <Search
                aria-hidden
                className="text-muted-foreground pointer-events-none absolute top-1/2 left-3 size-4 -translate-y-1/2"
            />
            <input
                type="search"
                placeholder={placeholder}
                {...props}
                {...fieldProps(field, props)}
                value={draft}
                onChange={(event) => {
                    change(event.target.value)
                }}
                onKeyDown={(event) => {
                    props.onKeyDown?.(event)
                    if (event.key === 'Escape' && draft !== '') {
                        event.preventDefault()
                        clear()
                    }
                }}
                className={cn(
                    CONTROL,
                    'h-9 pr-9 pl-9 [&::-webkit-search-cancel-button]:hidden [&::-webkit-search-decoration]:hidden'
                )}
            />
            {draft !== '' ? (
                <button
                    type="button"
                    aria-label="Clear search"
                    onClick={clear}
                    className="text-muted-foreground hover:text-foreground hover:bg-muted absolute top-1/2 right-1 grid size-7 -translate-y-1/2 place-items-center rounded-md"
                >
                    <X aria-hidden className="size-4" />
                </button>
            ) : null}
        </div>
    )
}
