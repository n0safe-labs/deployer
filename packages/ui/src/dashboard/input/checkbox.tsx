'use client'

import { Check, Minus } from 'lucide-react'
import { Checkbox as CheckboxPrimitive } from 'radix-ui'
import { useId, type ReactNode } from 'react'

import { cn } from '../lib/cn'

import { fieldProps, useFieldControl } from './field-context'

/**
 * A yes/no value in a form, or a row selector in a table. `checked="indeterminate"` is the
 * "some of them" state of a select-all box. With `label` it renders the full row; bare, it needs
 * `aria-label`.
 */
export function Checkbox({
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
    checked: boolean | 'indeterminate'
    onCheckedChange: (checked: boolean) => void
    label?: ReactNode
    description?: ReactNode
    disabled?: boolean
    className?: string
    id?: string
    name?: string
    'aria-label'?: string
    'aria-describedby'?: string
    'aria-invalid'?: boolean
    required?: boolean
}) {
    const field = useFieldControl()
    const auto = useId()
    const merged = fieldProps(field, { id, ...aria })
    const controlId = merged.id ?? auto
    const descriptionId = `${controlId}-desc`

    const control = (
        <CheckboxPrimitive.Root
            id={controlId}
            checked={checked}
            onCheckedChange={(next) => {
                onCheckedChange(next === true)
            }}
            disabled={disabled}
            name={name}
            required={merged.required}
            aria-label={aria['aria-label']}
            aria-invalid={merged['aria-invalid']}
            aria-describedby={
                [
                    merged['aria-describedby'],
                    description ? descriptionId : undefined,
                ]
                    .filter(Boolean)
                    .join(' ') || undefined
            }
            className={cn(
                'border-input bg-card data-[state=checked]:bg-primary data-[state=checked]:border-primary data-[state=indeterminate]:bg-primary data-[state=indeterminate]:border-primary text-primary-foreground aria-invalid:border-fault grid size-4 shrink-0 place-items-center rounded-md border disabled:cursor-not-allowed disabled:opacity-50',
                !label && className
            )}
        >
            <CheckboxPrimitive.Indicator>
                {checked === 'indeterminate' ? (
                    <Minus aria-hidden className="size-3" strokeWidth={3} />
                ) : (
                    <Check aria-hidden className="size-3" strokeWidth={3} />
                )}
            </CheckboxPrimitive.Indicator>
        </CheckboxPrimitive.Root>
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
