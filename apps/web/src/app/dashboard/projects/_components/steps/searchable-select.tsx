'use client'

import { Check, ChevronsUpDown, PencilLine } from 'lucide-react'
import { useState } from 'react'

import {
    Command,
    CommandEmpty,
    CommandGroup,
    CommandInput,
    CommandItem,
    CommandList,
} from '@n0safe-labs/ui/components/shadcn/command'
import {
    Popover,
    PopoverContent,
    PopoverTrigger,
} from '@n0safe-labs/ui/components/shadcn/popover'
import { cn } from '@n0safe-labs/ui/lib/utils'

export interface SearchableOption {
    value: string
    /** Shown label (defaults to value). */
    label?: string
    /** Secondary line (e.g. repo language · private). */
    description?: string
    /** Small badge text on the right (e.g. "detected", "prod"). */
    badge?: string
}

/**
 * Fluent searchable select: type to filter, pick a preset, or (optionally)
 * use the typed value as a custom value. Used everywhere a plain <Select>
 * would bury the user under a long unsearchable list (repos, branches,
 * apps, compose candidates, …).
 */
export function SearchableSelect({
    id,
    value,
    onChange,
    options,
    placeholder = 'Select…',
    searchPlaceholder = 'Search…',
    emptyMessage = 'No match found.',
    allowCustom = false,
    className,
    onClose,
    'aria-invalid': ariaInvalid,
    'aria-describedby': ariaDescribedBy,
}: {
    /** Forwarded by `FormField` to the trigger, so `<Label htmlFor>` names it. */
    id?: string
    value: string
    onChange: (next: string) => void
    options: SearchableOption[]
    placeholder?: string
    searchPlaceholder?: string
    emptyMessage?: string
    /** Allow the typed text to be committed as a custom value. */
    allowCustom?: boolean
    className?: string
    /** Called when the popover closes (wire to the field's blur). */
    onClose?: () => void
    'aria-invalid'?: boolean | 'true' | 'false'
    'aria-describedby'?: string
}) {
    const [open, setOpen] = useState(false)
    const [search, setSearch] = useState('')

    const q = search.trim().toLowerCase()
    const filtered = q
        ? options.filter(
              (o) =>
                  (o.label ?? o.value).toLowerCase().includes(q) ||
                  o.value.toLowerCase().includes(q)
          )
        : options
    const selected = options.find((o) => o.value === value)
    const customValue = search.trim()

    const select = (next: string) => {
        onChange(next)
        setOpen(false)
        setSearch('')
    }

    return (
        <Popover
            open={open}
            onOpenChange={(next) => {
                setOpen(next)
                if (!next) onClose?.()
            }}
        >
            <PopoverTrigger asChild>
                <button
                    id={id}
                    type="button"
                    role="combobox"
                    aria-expanded={open}
                    aria-invalid={ariaInvalid}
                    aria-describedby={ariaDescribedBy}
                    className={cn(
                        'border-input bg-input/20 focus-visible:border-ring focus-visible:ring-ring/30 data-placeholder:text-muted-foreground flex w-full items-center justify-between gap-1.5 rounded-md border px-2 py-1.5 text-left text-xs whitespace-nowrap transition-colors outline-none focus-visible:ring-2 disabled:cursor-not-allowed disabled:opacity-50',
                        className
                    )}
                >
                    <span
                        className={cn(
                            'flex min-w-0 items-center gap-1.5',
                            !value && 'text-muted-foreground'
                        )}
                    >
                        {selected ? (
                            <>
                                <span className="truncate">
                                    {selected.label ?? selected.value}
                                </span>
                                {selected.badge ? (
                                    <span className="bg-muted text-muted-foreground shrink-0 rounded px-1 py-px text-xs font-medium">
                                        {selected.badge}
                                    </span>
                                ) : null}
                            </>
                        ) : (
                            <span className="truncate">
                                {value || placeholder}
                            </span>
                        )}
                    </span>
                    <ChevronsUpDown aria-hidden className="ml-2 size-4 shrink-0 opacity-50" />
                </button>
            </PopoverTrigger>
            <PopoverContent
                className="w-(--radix-popover-trigger-width) p-0"
                align="start"
            >
                <Command shouldFilter={false}>
                    <CommandInput
                        placeholder={searchPlaceholder}
                        value={search}
                        onValueChange={setSearch}
                    />
                    <CommandList>
                        <CommandEmpty>{emptyMessage}</CommandEmpty>
                        {filtered.length > 0 && (
                            <CommandGroup>
                                {filtered.map((o) => (
                                    <CommandItem
                                        key={o.value}
                                        value={o.value}
                                        onSelect={() => {
                                            select(o.value)
                                        }}
                                        className="flex items-center justify-between gap-2"
                                    >
                                        <span className="flex min-w-0 flex-col">
                                            <span className="truncate">
                                                {o.label ?? o.value}
                                            </span>
                                            {o.description ? (
                                                <span className="text-muted-foreground truncate text-xs">
                                                    {o.description}
                                                </span>
                                            ) : null}
                                        </span>
                                        <span className="flex shrink-0 items-center gap-1.5">
                                            {o.badge ? (
                                                <span className="bg-muted text-muted-foreground rounded px-1 py-px text-xs font-medium">
                                                    {o.badge}
                                                </span>
                                            ) : null}
                                            {value === o.value && (
                                                <Check aria-hidden className="text-primary size-4" />
                                            )}
                                        </span>
                                    </CommandItem>
                                ))}
                            </CommandGroup>
                        )}
                        {allowCustom &&
                            customValue &&
                            !options.some((o) => o.value === customValue) && (
                                <CommandGroup heading="Custom value">
                                    <CommandItem
                                        value={`__custom__${customValue}`}
                                        onSelect={() => {
                                            select(customValue)
                                        }}
                                        className="text-primary flex items-center gap-2"
                                    >
                                        <PencilLine aria-hidden className="size-4" />
                                        <span className="truncate">
                                            Use “{customValue}”
                                        </span>
                                    </CommandItem>
                                </CommandGroup>
                            )}
                    </CommandList>
                </Command>
            </PopoverContent>
        </Popover>
    )
}
