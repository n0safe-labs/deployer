'use client'

import { Switch as SwitchPrimitive } from 'radix-ui'
import { useId, type ReactNode } from 'react'

import { cn } from '../lib/cn'

import { fieldProps, useFieldControl } from './field-context'

/**
 * An on/off setting that takes effect immediately (not a form value waiting for Save: use
 * `Checkbox` for that). Pass `label` (and optionally `description`) for the usual row; without a
 * label you MUST pass `aria-label`.
 */
export function Switch({
    checked,
    onCheckedChange,
    label,
    description,
    disabled,
    className,
    id,
    name,
    ...aria
}: {
    checked: boolean
    onCheckedChange: (checked: boolean) => void
    label?: ReactNode
    description?: ReactNode
    disabled?: boolean
    className?: string
    id?: string
    name?: string
    'aria-label'?: string
    'aria-describedby'?: string
}) {
    const field = useFieldControl()
    const auto = useId()
    const merged = fieldProps(field, { id, ...aria })
    const controlId = merged.id ?? auto
    const descriptionId = `${controlId}-desc`

    const control = (
        <SwitchPrimitive.Root
            id={controlId}
            checked={checked}
            onCheckedChange={onCheckedChange}
            disabled={disabled}
            name={name}
            // A <label for> does not name a <button role="switch"> in the accessibility
            // tree, so every labelled switch announced as plain "switch". Copy a string
            // label onto aria-label; a ReactNode label still needs its own aria-label.
            aria-label={
                aria['aria-label'] ??
                (typeof label === 'string' ? label : undefined)
            }
            aria-describedby={
                [
                    merged['aria-describedby'],
                    description ? descriptionId : undefined,
                ]
                    .filter(Boolean)
                    .join(' ') || undefined
            }
            className={cn(
                'bg-input data-[state=checked]:bg-primary inline-flex h-5 w-9 shrink-0 items-center rounded-lg px-0.5 transition-colors disabled:cursor-not-allowed disabled:opacity-50',
                !label && className
            )}
        >
            <SwitchPrimitive.Thumb className="bg-card pointer-events-none block size-4 rounded-md transition-transform data-[state=checked]:translate-x-4 rtl:data-[state=checked]:-translate-x-4" />
        </SwitchPrimitive.Root>
    )

    if (!label) return control
    return (
        <div className={cn('flex items-start gap-3', className)}>
            <div className="pt-0.5">{control}</div>
            <div className="min-w-0">
                <label htmlFor={controlId} className="text-sm font-medium">
                    {label}
                </label>
                {description ? (
                    <p
                        id={descriptionId}
                        className="text-muted-foreground text-sm"
                    >
                        {description}
                    </p>
                ) : null}
            </div>
        </div>
    )
}
