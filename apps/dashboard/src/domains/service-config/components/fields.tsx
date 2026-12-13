'use client'

import { useCallback, useEffect, useId, useRef, useState } from 'react'

import { Button, Select, TextInput } from '@deployer/ui/dashboard'

import { parseDecimal } from '../model'

import type { ComponentProps } from 'react'

/**
 * Small controls shared by the Build and Runtime tabs: a numeric input that lets you type, a
 * memory input with a unit, the bar that appears while edits are unsaved, and the draft hook.
 */

// ── draft ────────────────────────────────────────────────────────────────────

/**
 * Local edits over a saved value. `value` is the draft while it differs from `saved`, so when a
 * save lands (the saved value catches up) the form simply stops being dirty.
 */
export function useDraft<T>(saved: T) {
    const [draft, setDraft] = useState<T | null>(null)
    const dirty =
        draft !== null && JSON.stringify(draft) !== JSON.stringify(saved)
    const value: T = draft !== null && dirty ? draft : saved
    const update = useCallback(
        (change: (current: T) => T) => {
            setDraft((previous) => change(previous ?? saved))
        },
        [saved]
    )
    const discard = useCallback(() => {
        setDraft(null)
    }, [])
    return { value, update, dirty, discard }
}

// ── number input ─────────────────────────────────────────────────────────────

type InputRest = Omit<
    ComponentProps<'input'>,
    'value' | 'onChange' | 'type' | 'inputMode'
>

type NumberFieldProps = InputRest & { integer?: boolean } & (
        | {
              allowEmpty: true
              value: number | null
              onValueChange: (value: number | null) => void
          }
        | {
              allowEmpty?: false
              value: number
              onValueChange: (value: number) => void
          }
    )

function format(value: number | null): string {
    return value === null ? '' : String(value)
}

function parse(raw: string, integer: boolean): number | null | 'invalid' {
    if (integer) {
        const trimmed = raw.trim()
        if (trimmed === '') return null
        return /^\d+$/.test(trimmed) ? Number(trimmed) : 'invalid'
    }
    return parseDecimal(raw)
}

/**
 * A text input that holds a number. You can type "1." on the way to "1.5"; the number only
 * reaches the parent when the text is a valid number, and on blur the text snaps back to it.
 * Put it inside a `Field`.
 */
export function NumberField(props: NumberFieldProps) {
    const {
        value,
        onValueChange,
        allowEmpty,
        integer = false,
        onBlur,
        ...rest
    } = props
    const [text, setText] = useState(format(value))
    const emitted = useRef<number | null>(value)

    useEffect(() => {
        if (value !== emitted.current) {
            emitted.current = value
            setText(format(value))
        }
    }, [value])

    return (
        <TextInput
            {...rest}
            inputMode={integer ? 'numeric' : 'decimal'}
            autoComplete="off"
            value={text}
            onChange={(event) => {
                const raw = event.target.value
                setText(raw)
                const parsed = parse(raw, integer)
                if (parsed === 'invalid') return
                if (parsed === null && !allowEmpty) return
                emitted.current = parsed
                ;(onValueChange as (next: number | null) => void)(parsed)
            }}
            onBlur={(event) => {
                setText(format(value))
                onBlur?.(event)
            }}
        />
    )
}

// ── memory input ─────────────────────────────────────────────────────────────

type Unit = 'MiB' | 'GiB'
const MULTIPLIER: Record<Unit, number> = { MiB: 1, GiB: 1024 }
const UNIT_OPTIONS = [
    { value: 'MiB', label: 'MiB' },
    { value: 'GiB', label: 'GiB' },
]

type QuantityFieldProps = Omit<InputRest, 'id'> & { unitLabel?: string } & (
        | {
              allowEmpty: true
              value: number | null
              onValueChange: (value: number | null) => void
          }
        | {
              allowEmpty?: false
              value: number
              onValueChange: (value: number) => void
          }
    )

/** A size in MiB, typed in MiB or GiB. Put it inside a `Field`; the number is the labelled control. */
export function QuantityField(props: QuantityFieldProps) {
    const {
        value,
        onValueChange,
        allowEmpty,
        unitLabel = 'Unit',
        ...rest
    } = props
    const unitId = useId()
    const [unit, setUnit] = useState<Unit>(
        value !== null && value >= 1024 && value % 1024 === 0 ? 'GiB' : 'MiB'
    )
    const amount =
        value === null
            ? null
            : Math.round((value / MULTIPLIER[unit]) * 1000) / 1000
    const emit = (next: number | null) => {
        ;(onValueChange as (value: number | null) => void)(next)
    }
    const common = { ...rest, className: 'min-w-0 flex-1' }

    return (
        <div className="flex gap-2">
            {allowEmpty ? (
                <NumberField
                    {...common}
                    allowEmpty
                    value={amount}
                    onValueChange={(next) => {
                        emit(
                            next === null
                                ? null
                                : Math.round(next * MULTIPLIER[unit])
                        )
                    }}
                />
            ) : (
                <NumberField
                    {...common}
                    value={amount ?? 0}
                    onValueChange={(next) => {
                        emit(Math.round(next * MULTIPLIER[unit]))
                    }}
                />
            )}
            <Select
                id={unitId}
                aria-label={unitLabel}
                className="w-24 shrink-0"
                value={unit}
                options={UNIT_OPTIONS}
                onValueChange={(next) => {
                    const nextUnit: Unit = next === 'GiB' ? 'GiB' : 'MiB'
                    setUnit(nextUnit)
                    if (amount !== null)
                        emit(Math.round(amount * MULTIPLIER[nextUnit]))
                }}
            />
        </div>
    )
}

// ── unsaved bar ──────────────────────────────────────────────────────────────

/**
 * Sticks to the bottom of the page while there are unsaved edits. Save is blocked, with the
 * reason in words, while the form has errors.
 */
export function UnsavedBar({
    dirty,
    pending,
    saveLabel,
    onSave,
    onDiscard,
    blockedReason,
}: {
    dirty: boolean
    pending: boolean
    saveLabel: string
    onSave: () => void
    onDiscard: () => void
    /** Why Save is disabled ("Fix 2 fields first"); omit when it can be saved. */
    blockedReason?: string
}) {
    if (!dirty) return null
    return (
        <div
            role="region"
            aria-label="Unsaved changes"
            className="border-border bg-card sticky bottom-4 z-10 flex flex-wrap items-center justify-between gap-3 rounded-lg border px-4 py-3"
        >
            <p className="text-sm">
                <span className="font-medium">You have unsaved changes.</span>{' '}
                {blockedReason ? (
                    <span className="text-fault">{blockedReason}</span>
                ) : null}
            </p>
            <div className="flex items-center gap-2">
                <Button variant="quiet" onClick={onDiscard} disabled={pending}>
                    Discard changes
                </Button>
                <Button
                    variant="primary"
                    onClick={onSave}
                    loading={pending}
                    disabled={blockedReason !== undefined}
                >
                    {saveLabel}
                </Button>
            </div>
        </div>
    )
}
