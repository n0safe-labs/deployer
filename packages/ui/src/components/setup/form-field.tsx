'use client'

import { Check, Eye, EyeOff, Lock, type LucideIcon } from 'lucide-react'
import { useId, useState, type ComponentProps, type ReactNode } from 'react'

import { Input } from '@n0safe-labs/ui/components/shadcn/input'
import { Label } from '@n0safe-labs/ui/components/shadcn/label'
import { cn } from '@n0safe-labs/ui/lib/utils'

import { InfoTip } from '@deployer/ui/components/setup/info-tip'

/**
 * Shared form primitives for the setup wizard.
 *
 * Every field used to hand-roll its own label, icon, error line and spacing, so
 * the forms drifted and none of them wired `aria-describedby`. These three
 * pieces give each field the same anatomy:
 *
 *   label (+ "optional")
 *   control
 *   hint  - what to type, always visible
 *   error - what is wrong, replaces the hint, announced to screen readers
 */

/** The ids a control needs to point at its help text. */
export function fieldIds(id: string) {
    return { hint: `${id}-hint`, error: `${id}-error` }
}

export function FormField({
    id,
    label,
    hint,
    error,
    optional,
    info,
    action,
    children,
}: {
    /** The id of the control inside; the label points at it. */
    id: string
    label: string
    hint?: ReactNode
    /** When set, replaces the hint and marks the field invalid for assistive tech. */
    error?: string | undefined
    optional?: boolean
    /** Help that does not need to be on screen: shown on hover or focus of an (i). */
    info?: ReactNode
    /** A small control aligned with the label, e.g. "Paste". */
    action?: ReactNode
    children: ReactNode
}) {
    const ids = fieldIds(id)
    return (
        <div className="flex flex-col gap-1.5">
            <div className="flex items-center justify-between gap-3">
                <div className="flex items-center gap-1">
                    <Label htmlFor={id} className="text-sm font-medium">
                        {label}
                        {optional ? (
                            <span className="text-muted-foreground ml-1.5 text-xs font-normal">
                                optional
                            </span>
                        ) : null}
                    </Label>
                    {info ? (
                        <InfoTip label={`About ${label}`}>{info}</InfoTip>
                    ) : null}
                </div>
                {action}
            </div>
            {children}
            {error ? (
                <p
                    id={ids.error}
                    role="alert"
                    className="text-destructive text-xs leading-relaxed"
                >
                    {error}
                </p>
            ) : hint ? (
                <p
                    id={ids.hint}
                    className="text-muted-foreground text-xs leading-relaxed"
                >
                    {hint}
                </p>
            ) : null}
        </div>
    )
}

/** An input with a leading icon and an optional trailing control. */
export function IconInput({
    id,
    icon: Icon,
    trailing,
    invalid,
    hasHint,
    className,
    ...props
}: Omit<ComponentProps<typeof Input>, 'id'> & {
    id: string
    icon: LucideIcon
    trailing?: ReactNode
    invalid?: boolean
    hasHint?: boolean
}) {
    const ids = fieldIds(id)
    return (
        <div className="relative">
            <Icon
                aria-hidden="true"
                className="text-muted-foreground pointer-events-none absolute top-1/2 left-3 size-4 -translate-y-1/2"
            />
            <Input
                id={id}
                aria-invalid={invalid ? true : undefined}
                aria-describedby={
                    invalid ? ids.error : hasHint ? ids.hint : undefined
                }
                className={cn('pl-9', trailing ? 'pr-11' : null, className)}
                {...props}
            />
            {trailing ? (
                <div className="absolute top-1/2 right-1.5 -translate-y-1/2">
                    {trailing}
                </div>
            ) : null}
        </div>
    )
}

const RULES = [
    { label: 'At least 8 characters', test: (p: string) => p.length >= 8 },
    {
        label: 'Upper and lower case',
        test: (p: string) => /[A-Z]/.test(p) && /[a-z]/.test(p),
    },
    { label: 'A number', test: (p: string) => /\d/.test(p) },
    { label: 'A symbol', test: (p: string) => /[^A-Za-z0-9]/.test(p) },
] as const

/** Strength 0-4, shown as a meter. Length counts extra so a long passphrase is "Strong". */
export function passwordStrength(password: string): number {
    if (password.length === 0) return 0
    let score = RULES.filter((rule) => rule.test(password)).length
    if (password.length >= 14) score += 1
    if (password.length < 8) score = Math.min(score, 1)
    return Math.min(score, 4)
}

const STRENGTH_LABELS = ['Too weak', 'Weak', 'Fair', 'Strong', 'Excellent']

/**
 * A password field with a show/hide toggle and a live checklist. The checklist
 * tells the operator WHAT to add, instead of only grading what they typed.
 */
export function PasswordField({
    id,
    label = 'Password',
    value,
    onChange,
    onBlur,
    error,
    info,
    autoComplete = 'new-password',
}: {
    id: string
    label?: string
    value: string
    onChange: (value: string) => void
    onBlur?: () => void
    error?: string | undefined
    info?: ReactNode
    autoComplete?: string
}) {
    const [visible, setVisible] = useState(false)
    const listId = useId()
    const strength = passwordStrength(value)

    return (
        <div className="flex flex-col gap-2">
            <FormField id={id} label={label} error={error} info={info}>
                <IconInput
                    id={id}
                    icon={Lock}
                    type={visible ? 'text' : 'password'}
                    value={value}
                    onChange={(event) => {
                        onChange(event.target.value)
                    }}
                    onBlur={onBlur}
                    invalid={error !== undefined}
                    placeholder="At least 8 characters"
                    autoComplete={autoComplete}
                    required
                    aria-describedby={error ? fieldIds(id).error : listId}
                    trailing={
                        <button
                            type="button"
                            onClick={() => {
                                setVisible((v) => !v)
                            }}
                            className="text-muted-foreground hover:bg-muted hover:text-foreground focus-visible:ring-ring rounded-md p-1.5 transition-colors focus-visible:ring-2 focus-visible:outline-none"
                            aria-label={
                                visible ? 'Hide password' : 'Show password'
                            }
                            aria-pressed={visible}
                        >
                            {visible ? (
                                <EyeOff className="size-4" aria-hidden="true" />
                            ) : (
                                <Eye className="size-4" aria-hidden="true" />
                            )}
                        </button>
                    }
                />
            </FormField>

            <div id={listId} className="flex flex-col gap-2">
                <div
                    className="flex gap-1"
                    role="meter"
                    aria-label="Password strength"
                    aria-valuemin={0}
                    aria-valuemax={4}
                    aria-valuenow={strength}
                    aria-valuetext={STRENGTH_LABELS[strength]}
                >
                    {Array.from({ length: 4 }).map((_, index) => (
                        <div
                            key={index}
                            className={cn(
                                'h-1 flex-1 rounded-full transition-colors',
                                index < strength
                                    ? strength <= 1
                                        ? 'bg-destructive'
                                        : strength === 2
                                          ? 'bg-amber-500'
                                          : 'bg-emerald-500'
                                    : 'bg-border'
                            )}
                        />
                    ))}
                </div>
                <ul className="grid gap-x-4 gap-y-1 sm:grid-cols-2">
                    {RULES.map((rule) => {
                        const met = rule.test(value)
                        return (
                            <li
                                key={rule.label}
                                className={cn(
                                    'flex items-center gap-1.5 text-xs transition-colors',
                                    met
                                        ? 'text-emerald-600 dark:text-emerald-400'
                                        : 'text-muted-foreground'
                                )}
                            >
                                <Check
                                    aria-hidden="true"
                                    className={cn(
                                        'size-3.5 shrink-0 transition-opacity',
                                        met ? 'opacity-100' : 'opacity-30'
                                    )}
                                    strokeWidth={3}
                                />
                                <span>{rule.label}</span>
                                <span className="sr-only">
                                    {met ? 'met' : 'not met'}
                                </span>
                            </li>
                        )
                    })}
                </ul>
                <p className="sr-only" aria-live="polite">
                    {value ? STRENGTH_LABELS[strength] : ''}
                </p>
            </div>
        </div>
    )
}
