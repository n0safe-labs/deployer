'use client'

import { Check, ChevronDown } from 'lucide-react'
import { Select as SelectPrimitive } from 'radix-ui'

import { cn } from '../lib/cn'

import { CONTROL } from './control-styles'
import { fieldProps, useFieldControl } from './field-context'

import type { ReactNode } from 'react'

export interface SelectOption {
    /** Must not be an empty string (Radix reserves it for "nothing selected"). */
    value: string
    label: ReactNode
    description?: string
    disabled?: boolean
}

/**
 * A single choice from a list. Keyboard: arrows, type-ahead, Enter, Escape (Radix). For two to
 * four choices that are all worth seeing, use `SegmentedControl` or `RadioGroup` instead.
 *
 * ```tsx
 * <Select value={env} onValueChange={setEnv} options={[{ value: 'prod', label: 'Production' }]} />
 * ```
 */
export function Select({
    value,
    onValueChange,
    options,
    placeholder = 'Select…',
    disabled,
    name,
    id,
    className,
    ...aria
}: {
    /** `''` or `undefined` shows the placeholder. */
    value: string | undefined
    onValueChange: (value: string) => void
    options: readonly SelectOption[]
    placeholder?: string
    disabled?: boolean
    name?: string
    id?: string
    className?: string
    'aria-label'?: string
    'aria-describedby'?: string
    'aria-invalid'?: boolean
    required?: boolean
}) {
    const field = useFieldControl()
    const merged = fieldProps(field, { id, ...aria })
    return (
        <SelectPrimitive.Root
            value={value ?? ''}
            onValueChange={onValueChange}
            disabled={disabled}
            name={name}
            required={merged.required}
        >
            <SelectPrimitive.Trigger
                id={merged.id}
                aria-label={aria['aria-label']}
                aria-describedby={merged['aria-describedby']}
                aria-invalid={merged['aria-invalid']}
                className={cn(
                    CONTROL,
                    'data-[placeholder]:text-muted-foreground flex h-9 items-center justify-between gap-2 text-start',
                    className
                )}
            >
                <span className="min-w-0 truncate">
                    <SelectPrimitive.Value placeholder={placeholder} />
                </span>
                <SelectPrimitive.Icon asChild>
                    <ChevronDown
                        aria-hidden
                        className="text-muted-foreground size-4 shrink-0"
                    />
                </SelectPrimitive.Icon>
            </SelectPrimitive.Trigger>
            <SelectPrimitive.Portal>
                <SelectPrimitive.Content
                    position="popper"
                    sideOffset={4}
                    collisionPadding={8}
                    className="bg-popover text-popover-foreground border-border data-[state=open]:animate-in data-[state=open]:fade-in-0 z-[60] max-h-[var(--radix-select-content-available-height)] min-w-[var(--radix-select-trigger-width)] overflow-hidden rounded-lg border"
                >
                    <SelectPrimitive.Viewport className="p-1">
                        {options.map((option) => (
                            <SelectPrimitive.Item
                                key={option.value}
                                value={option.value}
                                disabled={option.disabled}
                                className="data-[highlighted]:bg-muted relative flex min-h-9 cursor-default flex-col justify-center rounded-md py-1.5 pe-3 ps-8 text-sm outline-none select-none data-[disabled]:opacity-50"
                            >
                                <span className="absolute start-2 grid size-4 place-items-center">
                                    <SelectPrimitive.ItemIndicator>
                                        <Check aria-hidden className="size-4" />
                                    </SelectPrimitive.ItemIndicator>
                                </span>
                                <SelectPrimitive.ItemText>
                                    {option.label}
                                </SelectPrimitive.ItemText>
                                {option.description ? (
                                    <span className="text-muted-foreground text-xs">
                                        {option.description}
                                    </span>
                                ) : null}
                            </SelectPrimitive.Item>
                        ))}
                    </SelectPrimitive.Viewport>
                </SelectPrimitive.Content>
            </SelectPrimitive.Portal>
        </SelectPrimitive.Root>
    )
}
