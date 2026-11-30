'use client'

import {
    ArrowLeft,
    ArrowRight,
    Check,
    Eye,
    EyeOff,
    Info,
    Loader2,
    Lock,
    Rocket,
    type LucideIcon,
} from 'lucide-react'
import {
    useId,
    useState,
    type ComponentProps,
    type KeyboardEvent,
    type ReactNode,
} from 'react'

import { Button } from '@n0safe-labs/ui/components/shadcn/button'
import { Input } from '@n0safe-labs/ui/components/shadcn/input'
import { Label } from '@n0safe-labs/ui/components/shadcn/label'
import {
    Tooltip,
    TooltipContent,
    TooltipProvider,
    TooltipTrigger,
} from '@n0safe-labs/ui/components/shadcn/tooltip'
import { cn } from '@n0safe-labs/ui/lib/utils'

import { PASSWORD_MIN } from './validation'

/* ── Card ────────────────────────────────────────────────────────────────── */

/**
 * The one surface every screen sits on, with ONE height. It comes from the
 * viewport (dvh follows a mobile browser's bar), with a floor so it never
 * collapses and a cap so it does not stretch on a big monitor. A long step scrolls
 * INSIDE the card; a short one leaves space; the action bar never moves.
 */
export function Card({
    children,
    footer,
    className,
    resetKey,
    scroll = true,
}: {
    children: ReactNode
    footer?: ReactNode
    className?: string
    /** A new key remounts the body, so each step starts at the top. */
    resetKey?: string
    /** `false` when the content manages its own scrolling (the live progress view). */
    scroll?: boolean
}) {
    return (
        <div
            className={cn(
                'border-border bg-card flex h-[clamp(26rem,calc(100dvh_-_14rem),40rem)] w-full flex-col overflow-hidden rounded-2xl border shadow-[0_1px_2px_rgba(0,0,0,0.12),0_16px_40px_-20px_rgba(0,0,0,0.4)]',
                className
            )}
        >
            <div
                key={resetKey}
                className={cn(
                    'flex min-h-0 flex-1 flex-col p-5 sm:p-8',
                    'motion-safe:animate-in motion-safe:fade-in-0 motion-safe:duration-200',
                    scroll ? 'overflow-y-auto' : 'overflow-hidden'
                )}
            >
                {children}
            </div>
            {footer ? (
                <div className="border-border shrink-0 border-t px-5 py-3 sm:px-8 sm:py-4">
                    {footer}
                </div>
            ) : null}
        </div>
    )
}

export function Heading({
    eyebrow,
    title,
    description,
}: {
    eyebrow?: string
    title: string
    description?: ReactNode
}) {
    return (
        <header className="flex flex-col gap-1.5">
            {eyebrow ? (
                <p className="text-primary text-xs font-medium tracking-wide uppercase">
                    {eyebrow}
                </p>
            ) : null}
            <h2
                tabIndex={-1}
                className="text-2xl font-semibold tracking-tight text-balance outline-none sm:text-[1.65rem]"
            >
                {title}
            </h2>
            {description ? (
                <p className="text-muted-foreground text-sm leading-relaxed text-pretty">
                    {description}
                </p>
            ) : null}
        </header>
    )
}

/* ── Help on demand ──────────────────────────────────────────────────────── */

/**
 * Extra detail behind a small (i): opens on hover, on keyboard focus, and on tap.
 * It never holds the only copy of something the operator must read to avoid a
 * mistake; warnings stay on screen.
 */
export function InfoTip({
    children,
    label = 'More information',
}: {
    children: ReactNode
    label?: string
}) {
    // Controlled so a tap works: a touch screen delivers neither hover nor a
    // reliable focus, which is what the tooltip primitive opens on.
    const [open, setOpen] = useState(false)
    return (
        <TooltipProvider delayDuration={120}>
            <Tooltip open={open} onOpenChange={setOpen}>
                <TooltipTrigger asChild>
                    <button
                        type="button"
                        aria-label={label}
                        onClick={(event) => {
                            event.preventDefault()
                            event.stopPropagation()
                            if (window.matchMedia('(pointer: coarse)').matches) {
                                setOpen((value) => !value)
                            }
                        }}
                        className="text-muted-foreground hover:text-foreground focus-visible:ring-ring relative inline-flex size-5 shrink-0 items-center justify-center rounded-full transition-colors before:absolute before:-inset-1.5 focus-visible:ring-2 focus-visible:outline-none"
                    >
                        <Info className="size-3.5" aria-hidden="true" />
                    </button>
                </TooltipTrigger>
                <TooltipContent
                    side="top"
                    className="max-w-72 flex-col items-start gap-1 py-2 text-left leading-relaxed"
                >
                    {children}
                </TooltipContent>
            </Tooltip>
        </TooltipProvider>
    )
}

/* ── Fields ──────────────────────────────────────────────────────────────── */

export function fieldIds(id: string) {
    return { hint: `${id}-hint`, error: `${id}-error` }
}

export function Field({
    id,
    label,
    hint,
    error,
    info,
    action,
    children,
}: {
    id: string
    label: string
    hint?: ReactNode
    error?: string | undefined
    info?: ReactNode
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
                    </Label>
                    {info ? (
                        <InfoTip label={`About ${label}`}>{info}</InfoTip>
                    ) : null}
                </div>
                {action}
            </div>
            {children}
            {error ? (
                <p id={ids.error} role="alert" className="text-destructive text-xs">
                    {error}
                </p>
            ) : hint ? (
                <p id={ids.hint} className="text-muted-foreground text-xs">
                    {hint}
                </p>
            ) : null}
        </div>
    )
}

export function IconInput({
    id,
    icon: Icon,
    invalid,
    hasHint,
    trailing,
    className,
    ...props
}: Omit<ComponentProps<typeof Input>, 'id'> & {
    id: string
    icon: LucideIcon
    invalid?: boolean
    hasHint?: boolean
    trailing?: ReactNode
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
                aria-describedby={invalid ? ids.error : hasHint ? ids.hint : undefined}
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
    { label: 'At least 8 characters', test: (p: string) => p.length >= PASSWORD_MIN },
    { label: 'Upper and lower case', test: (p: string) => /[A-Z]/.test(p) && /[a-z]/.test(p) },
    { label: 'A number', test: (p: string) => /\d/.test(p) },
    { label: 'A symbol', test: (p: string) => /[^A-Za-z0-9]/.test(p) },
] as const

const STRENGTH = ['Too weak', 'Weak', 'Fair', 'Strong', 'Excellent']

function strengthOf(password: string): number {
    if (password.length === 0) return 0
    let score = RULES.filter((rule) => rule.test(password)).length
    if (password.length >= 14) score += 1
    if (password.length < PASSWORD_MIN) score = Math.min(score, 1)
    return Math.min(score, 4)
}

/** A password field that says what to add, not just how strong it is. */
export function PasswordField({
    id,
    value,
    onChange,
    onBlur,
    error,
}: {
    id: string
    value: string
    onChange: (value: string) => void
    onBlur?: () => void
    error?: string | undefined
}) {
    const [visible, setVisible] = useState(false)
    const listId = useId()
    const strength = strengthOf(value)
    return (
        <div className="flex flex-col gap-2">
            <Field id={id} label="Password" error={error}>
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
                    autoComplete="new-password"
                    aria-describedby={error ? fieldIds(id).error : listId}
                    trailing={
                        <button
                            type="button"
                            onClick={() => {
                                setVisible((v) => !v)
                            }}
                            aria-label={visible ? 'Hide password' : 'Show password'}
                            aria-pressed={visible}
                            className="text-muted-foreground hover:bg-muted hover:text-foreground focus-visible:ring-ring rounded-md p-1.5 transition-colors focus-visible:ring-2 focus-visible:outline-none"
                        >
                            {visible ? (
                                <EyeOff className="size-4" aria-hidden="true" />
                            ) : (
                                <Eye className="size-4" aria-hidden="true" />
                            )}
                        </button>
                    }
                />
            </Field>
            <div id={listId} className="flex flex-col gap-2">
                <div
                    className="flex gap-1"
                    role="meter"
                    aria-label="Password strength"
                    aria-valuemin={0}
                    aria-valuemax={4}
                    aria-valuenow={strength}
                    aria-valuetext={STRENGTH[strength]}
                >
                    {[0, 1, 2, 3].map((index) => (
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
                                    strokeWidth={3}
                                    className={cn('size-3.5 shrink-0', met ? 'opacity-100' : 'opacity-30')}
                                />
                                {rule.label}
                                <span className="sr-only">{met ? 'met' : 'not met'}</span>
                            </li>
                        )
                    })}
                </ul>
            </div>
        </div>
    )
}

/* ── Choices ─────────────────────────────────────────────────────────────── */

export interface ChoiceOption<T extends string> {
    value: T
    title: string
    description: string
    icon?: LucideIcon
    badge?: string
    /** Longer detail for hover and keyboard focus. */
    detail?: ReactNode
}

/**
 * A single choice among a few, as cards. A real radio group: one tab stop, arrow
 * keys move and select, and a screen reader hears "2 of 3, selected".
 */
export function ChoiceGroup<T extends string>({
    label,
    value,
    onChange,
    options,
    columns = 1,
}: {
    label: string
    value: T | null
    onChange: (value: T) => void
    options: readonly ChoiceOption<T>[]
    columns?: 1 | 2
}) {
    const onKeyDown = (event: KeyboardEvent<HTMLButtonElement>, index: number) => {
        const keys: Record<string, number> = {
            ArrowDown: 1,
            ArrowRight: 1,
            ArrowUp: -1,
            ArrowLeft: -1,
        }
        const step = keys[event.key]
        if (step === undefined) return
        event.preventDefault()
        const next = options[(index + step + options.length) % options.length]
        if (next === undefined) return
        onChange(next.value)
        const radios =
            event.currentTarget.parentElement?.querySelectorAll<HTMLElement>(
                '[role="radio"]'
            )
        radios?.[(index + step + options.length) % options.length]?.focus()
    }
    const focusable = value ?? options[0]?.value
    return (
        <div
            role="radiogroup"
            aria-label={label}
            className={cn('grid gap-3', columns === 2 && 'sm:grid-cols-2')}
        >
            {options.map((option, index) => {
                const selected = value === option.value
                const Icon = option.icon
                return (
                    <button
                        key={option.value}
                        type="button"
                        role="radio"
                        aria-checked={selected}
                        tabIndex={focusable === option.value ? 0 : -1}
                        title={typeof option.detail === 'string' ? option.detail : undefined}
                        onClick={() => {
                            onChange(option.value)
                        }}
                        onKeyDown={(event) => {
                            onKeyDown(event, index)
                        }}
                        className={cn(
                            'group relative flex gap-3.5 rounded-xl border p-4 text-left transition-colors',
                            'focus-visible:ring-ring focus-visible:ring-2 focus-visible:outline-none',
                            selected
                                ? 'border-primary bg-primary/[0.06] ring-primary ring-1'
                                : 'border-border hover:border-foreground/30 hover:bg-muted/40'
                        )}
                    >
                        {Icon ? (
                            <span
                                className={cn(
                                    'flex size-10 shrink-0 items-center justify-center rounded-lg transition-colors',
                                    selected
                                        ? 'bg-primary text-primary-foreground'
                                        : 'bg-muted text-foreground'
                                )}
                            >
                                <Icon className="size-5" aria-hidden="true" />
                            </span>
                        ) : null}
                        <span className="flex min-w-0 flex-1 flex-col gap-1">
                            <span className="flex items-center gap-2 text-sm font-semibold">
                                {option.title}
                                {option.badge ? (
                                    <span className="bg-primary/10 text-primary rounded-full px-2 py-0.5 text-[10px] font-medium tracking-wide uppercase">
                                        {option.badge}
                                    </span>
                                ) : null}
                            </span>
                            <span className="text-muted-foreground text-sm leading-relaxed">
                                {option.description}
                            </span>
                        </span>
                        <span
                            aria-hidden="true"
                            className={cn(
                                'mt-0.5 flex size-5 shrink-0 items-center justify-center rounded-full border transition-colors',
                                selected
                                    ? 'border-primary bg-primary text-primary-foreground'
                                    : 'border-border'
                            )}
                        >
                            {selected ? <Check className="size-3" strokeWidth={3} /> : null}
                        </span>
                    </button>
                )
            })}
        </div>
    )
}

/* ── Action bar ──────────────────────────────────────────────────────────── */

/**
 * Back and Continue, in the same place on every step. The line above them says
 * why Continue is off, and is ALWAYS in the layout (invisible when empty), so
 * nothing moves when the reason appears or goes away.
 */
export function ActionBar({
    onBack,
    next,
}: {
    onBack: (() => void) | null
    next: {
        label: string
        icon?: 'next' | 'start'
        disabled?: boolean
        loading?: boolean
        reason?: string | null
        /** Submit the form with this id instead of calling a handler. */
        form?: string
        onClick?: () => void
    }
}) {
    const NextIcon = next.icon === 'start' ? Rocket : ArrowRight
    const reason = next.disabled ? next.reason : null
    return (
        <div className="flex flex-col gap-2">
            <p
                role="status"
                aria-live="polite"
                className={cn(
                    'text-muted-foreground min-h-4 text-xs leading-4',
                    reason ? null : 'invisible'
                )}
            >
                {reason ?? ' '}
            </p>
            <div className="flex items-center gap-3">
                <Button
                    type="button"
                    variant="ghost"
                    onClick={onBack ?? undefined}
                    disabled={onBack === null}
                    className="gap-2"
                >
                    <ArrowLeft className="size-4" aria-hidden="true" />
                    Back
                </Button>
                <Button
                    type={next.form ? 'submit' : 'button'}
                    form={next.form}
                    size="lg"
                    onClick={next.form ? undefined : next.onClick}
                    disabled={next.disabled || next.loading}
                    aria-busy={next.loading || undefined}
                    className="min-w-0 flex-1 gap-2"
                >
                    {next.loading ? (
                        <Loader2 className="size-4 animate-spin" aria-hidden="true" />
                    ) : null}
                    {next.label}
                    {next.loading ? null : <NextIcon className="size-4" aria-hidden="true" />}
                </Button>
            </div>
        </div>
    )
}

/* ── Progress ────────────────────────────────────────────────────────────── */

/**
 * One segment per step, so the whole journey is visible at a glance. Finished
 * steps are buttons that go back; answers are kept, so going back loses nothing.
 */
export function ProgressBar({
    steps,
    current,
    onSelect,
}: {
    steps: readonly { id: string; label: string }[]
    current: number
    onSelect: (index: number) => void
}) {
    return (
        <nav aria-label="Setup progress" className="flex flex-col gap-2.5">
            <p className="flex items-baseline justify-between text-xs sm:hidden">
                <span className="text-muted-foreground">
                    Step {current + 1} of {steps.length}
                </span>
                <span className="font-medium">{steps[current]?.label}</span>
            </p>
            <ol className="grid auto-cols-fr grid-flow-col gap-1.5 sm:gap-3">
                {steps.map((step, index) => {
                    const done = index < current
                    const active = index === current
                    return (
                        <li key={step.id} className="min-w-0">
                            <button
                                type="button"
                                disabled={!done}
                                onClick={() => {
                                    onSelect(index)
                                }}
                                aria-current={active ? 'step' : undefined}
                                className="group focus-visible:ring-ring flex w-full flex-col gap-2 rounded-sm py-1 text-left focus-visible:ring-2 focus-visible:outline-none disabled:cursor-default"
                            >
                                <span
                                    aria-hidden="true"
                                    className={cn(
                                        'h-1 w-full rounded-full transition-colors duration-300',
                                        done || active ? 'bg-primary' : 'bg-border'
                                    )}
                                />
                                <span
                                    className={cn(
                                        'hidden items-center gap-1 truncate text-xs sm:flex',
                                        active
                                            ? 'text-foreground font-medium'
                                            : done
                                              ? 'text-foreground/70 group-hover:text-foreground'
                                              : 'text-muted-foreground/70'
                                    )}
                                >
                                    {done ? (
                                        <Check className="text-primary size-3 shrink-0" strokeWidth={3} aria-hidden="true" />
                                    ) : null}
                                    <span className="truncate">{step.label}</span>
                                </span>
                            </button>
                        </li>
                    )
                })}
            </ol>
        </nav>
    )
}
