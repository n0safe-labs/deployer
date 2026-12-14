'use client'

import { Command } from 'cmdk'
import { Dialog as DialogPrimitive } from 'radix-ui'
import { useEffect, type ReactNode } from 'react'

import { cn } from '../lib/cn'
import { Shortcut } from '../misc/kbd'

import { OVERLAY_CLASS, SURFACE_CLASS } from './dialog'

export interface CommandItem {
    /** Unique across the palette. */
    id: string
    label: string
    /** Quiet text after the label, e.g. the section the item belongs to. */
    hint?: string
    icon?: ReactNode
    /** Extra words that should find this item. */
    keywords?: readonly string[]
    shortcut?: readonly string[]
    onSelect: () => void
}

export interface CommandGroup {
    heading: string
    items: readonly CommandItem[]
}

/**
 * The palette SHELL: a dialog with a search box and grouped results (fuzzy filtering by cmdk).
 * It knows nothing about the app; the app passes `groups` (go-to entries, actions, recent
 * things). Selecting an item runs `onSelect` and closes the palette.
 *
 * Pair with `useCommandShortcut(() => setOpen(true))` for ⌘K / Ctrl+K.
 */
export function CommandPalette({
    open,
    onOpenChange,
    groups,
    placeholder = 'Search or jump to…',
    emptyLabel = 'Nothing matches',
    loading = false,
}: {
    open: boolean
    onOpenChange: (open: boolean) => void
    groups: readonly CommandGroup[]
    placeholder?: string
    emptyLabel?: string
    loading?: boolean
}) {
    return (
        <DialogPrimitive.Root open={open} onOpenChange={onOpenChange}>
            <DialogPrimitive.Portal>
                <DialogPrimitive.Overlay className={OVERLAY_CLASS} />
                <DialogPrimitive.Content
                    aria-describedby={undefined}
                    className={cn(
                        SURFACE_CLASS,
                        /* Centred (see DialogContent): physical centering is direction-symmetric. */
                        'data-[state=open]:animate-in data-[state=open]:fade-in-0 data-[state=closed]:animate-out data-[state=closed]:fade-out-0 fixed top-[12dvh] left-1/2 z-50 w-[calc(100%-2rem)] max-w-xl -translate-x-1/2 overflow-hidden rounded-lg duration-150'
                    )}
                >
                    <DialogPrimitive.Title className="sr-only">
                        Command palette
                    </DialogPrimitive.Title>
                    <Command label="Command palette" loop>
                        <Command.Input
                            placeholder={placeholder}
                            className="border-border placeholder:text-muted-foreground h-12 w-full border-b bg-transparent px-4 text-sm outline-none"
                        />
                        <Command.List className="max-h-[min(24rem,60dvh)] overflow-y-auto p-1">
                            {loading ? (
                                <Command.Loading>
                                    <p className="text-muted-foreground px-3 py-6 text-sm">
                                        Searching…
                                    </p>
                                </Command.Loading>
                            ) : null}
                            <Command.Empty className="text-muted-foreground px-3 py-6 text-sm">
                                {emptyLabel}
                            </Command.Empty>
                            {groups.map((group) => (
                                <Command.Group
                                    key={group.heading}
                                    heading={group.heading}
                                    className="[&_[cmdk-group-heading]]:text-muted-foreground [&_[cmdk-group-heading]]:px-3 [&_[cmdk-group-heading]]:py-1.5 [&_[cmdk-group-heading]]:text-sm"
                                >
                                    {group.items.map((item) => (
                                        <Command.Item
                                            key={item.id}
                                            value={`${item.label} ${item.id}`}
                                            keywords={
                                                item.keywords
                                                    ? [...item.keywords]
                                                    : undefined
                                            }
                                            onSelect={() => {
                                                onOpenChange(false)
                                                item.onSelect()
                                            }}
                                            className="data-[selected=true]:bg-muted flex min-h-10 cursor-default items-center gap-3 rounded-md px-3 py-2 text-sm select-none [&_svg]:size-4 [&_svg]:shrink-0"
                                        >
                                            {item.icon}
                                            <span className="min-w-0 flex-1 truncate">
                                                {item.label}
                                            </span>
                                            {item.hint ? (
                                                <span className="text-muted-foreground">
                                                    {item.hint}
                                                </span>
                                            ) : null}
                                            {item.shortcut ? (
                                                <Shortcut
                                                    keys={item.shortcut}
                                                />
                                            ) : null}
                                        </Command.Item>
                                    ))}
                                </Command.Group>
                            ))}
                        </Command.List>
                    </Command>
                </DialogPrimitive.Content>
            </DialogPrimitive.Portal>
        </DialogPrimitive.Root>
    )
}

/** Calls `onTrigger` on ⌘K (macOS) or Ctrl+K, and keeps the browser's own shortcut quiet. */
export function useCommandShortcut(onTrigger: () => void): void {
    useEffect(() => {
        function onKeyDown(event: KeyboardEvent) {
            if (
                (event.metaKey || event.ctrlKey) &&
                event.key.toLowerCase() === 'k'
            ) {
                event.preventDefault()
                onTrigger()
            }
        }
        window.addEventListener('keydown', onKeyDown)
        return () => {
            window.removeEventListener('keydown', onKeyDown)
        }
    }, [onTrigger])
}
