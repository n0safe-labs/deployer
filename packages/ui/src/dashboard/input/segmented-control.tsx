'use client'

import { RadioGroup as RadioGroupPrimitive } from 'radix-ui'

import { cn } from '../lib/cn'

import type { ReactNode } from 'react'

export interface SegmentedOption {
    value: string
    label: ReactNode
    disabled?: boolean
}

/**
 * Two to five mutually exclusive views or filters shown side by side ("All / Live / Failed").
 * It is a radio group underneath (arrow keys move and select), so something is always selected.
 * It changes what you SEE; use `SectionTabs` when each choice is its own URL.
 */
export function SegmentedControl({
    value,
    onValueChange,
    options,
    size = 'md',
    className,
    ...aria
}: {
    value: string
    onValueChange: (value: string) => void
    options: readonly SegmentedOption[]
    size?: 'sm' | 'md'
    className?: string
    /** Required: what the control chooses ("Release status"). */
    'aria-label': string
}) {
    return (
        <RadioGroupPrimitive.Root
            value={value}
            onValueChange={onValueChange}
            orientation="horizontal"
            aria-label={aria['aria-label']}
            className={cn(
                'border-input bg-card inline-flex max-w-full overflow-x-auto rounded-lg border p-0.5',
                className
            )}
        >
            {options.map((option) => (
                <RadioGroupPrimitive.Item
                    key={option.value}
                    value={option.value}
                    disabled={option.disabled}
                    className={cn(
                        'text-muted-foreground hover:text-foreground data-[state=checked]:bg-primary data-[state=checked]:text-primary-foreground inline-flex shrink-0 items-center justify-center rounded-md px-3 text-sm font-medium whitespace-nowrap transition-colors disabled:pointer-events-none disabled:opacity-50',
                        size === 'sm' ? 'h-7' : 'h-8'
                    )}
                >
                    {option.label}
                </RadioGroupPrimitive.Item>
            ))}
        </RadioGroupPrimitive.Root>
    )
}
