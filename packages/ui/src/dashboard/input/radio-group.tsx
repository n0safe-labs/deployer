'use client'

import { RadioGroup as RadioGroupPrimitive } from 'radix-ui'
import { useId, type ReactNode } from 'react'

import { cn } from '../lib/cn'

export interface RadioOption {
    value: string
    label: ReactNode
    description?: ReactNode
    disabled?: boolean
}

/**
 * One choice from a short list where every option deserves to be visible (an update strategy, a
 * visibility). Arrow keys move and select (Radix). Put it in `<Field group label="…">`, or pass
 * `aria-label`.
 *
 * `variant="cards"` makes each option one large target with the chosen one marked by its border
 * and a tint: for the few choices a page is really ABOUT (how to start, where data lives), where a
 * 16px dot beside a line of text is too little to read as a decision.
 */
export function RadioGroup({
    value,
    onValueChange,
    options,
    name,
    disabled,
    variant = 'list',
    className,
    ...aria
}: {
    value: string
    onValueChange: (value: string) => void
    options: readonly RadioOption[]
    name?: string
    disabled?: boolean
    variant?: 'list' | 'cards'
    className?: string
    'aria-label'?: string
}) {
    const base = useId()
    return (
        <RadioGroupPrimitive.Root
            value={value}
            onValueChange={onValueChange}
            name={name}
            disabled={disabled}
            aria-label={aria['aria-label']}
            className={cn(
                variant === 'cards' ? 'space-y-3' : 'space-y-2',
                className
            )}
        >
            {options.map((option) => {
                const id = `${base}-${option.value}`
                const cards = variant === 'cards'
                return (
                    <div
                        key={option.value}
                        className={cn(
                            'flex items-start gap-3',
                            cards &&
                                'border-border bg-card hover:border-input relative has-[[data-state=checked]]:border-primary has-[[data-state=checked]]:bg-[var(--live-soft)] has-[:focus-visible]:outline-ring rounded-lg border p-4 transition-colors has-[:focus-visible]:outline-2 has-[:focus-visible]:outline-offset-2',
                            cards && option.disabled && 'opacity-60'
                        )}
                    >
                        <RadioGroupPrimitive.Item
                            id={id}
                            value={option.value}
                            disabled={option.disabled}
                            // A <label for> does not name a <button role="radio">, so a card
                            // radio announced as plain "radio". Copy a string label onto it.
                            aria-label={
                                typeof option.label === 'string'
                                    ? option.label
                                    : undefined
                            }
                            className={cn(
                                'border-input bg-card data-[state=checked]:border-primary mt-0.5 grid shrink-0 place-items-center rounded-full border disabled:cursor-not-allowed disabled:opacity-50',
                                cards ? 'mt-1 size-5 border-2' : 'size-4'
                            )}
                        >
                            <RadioGroupPrimitive.Indicator
                                className={cn(
                                    'bg-primary block rounded-full',
                                    cards ? 'size-2.5' : 'size-2'
                                )}
                            />
                        </RadioGroupPrimitive.Item>
                        <div className="min-w-0">
                            <label
                                htmlFor={id}
                                className={cn(
                                    'font-medium',
                                    cards
                                        ? 'font-display text-xl leading-6 font-semibold after:absolute after:inset-0 after:content-[""]'
                                        : 'text-sm'
                                )}
                            >
                                {option.label}
                            </label>
                            {option.description ? (
                                <p
                                    className={cn(
                                        'text-muted-foreground',
                                        cards
                                            ? 'mt-1 text-[0.9375rem] leading-[1.4rem]'
                                            : 'text-sm'
                                    )}
                                >
                                    {option.description}
                                </p>
                            ) : null}
                        </div>
                    </div>
                )
            })}
        </RadioGroupPrimitive.Root>
    )
}
