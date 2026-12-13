'use client'

import { useState, type ReactNode } from 'react'

import { Field, Select, Textarea, TextInput } from '@deployer/ui/dashboard'

import type { PreviewPolicy } from '../core/types'

/** How an editor changes the service's policy: it hands over a pure function of the old one. */
export type PolicyUpdater = (
    change: (policy: PreviewPolicy) => PreviewPolicy
) => void

// ── a list of words typed as text ────────────────────────────────────────────

export function parseList(text: string, mode: 'lines' | 'commas'): string[] {
    return text
        .split(mode === 'lines' ? /\r?\n/ : ',')
        .map((entry) => entry.trim())
        .filter((entry) => entry !== '')
}

function joinList(value: readonly string[], mode: 'lines' | 'commas'): string {
    return value.join(mode === 'lines' ? '\n' : ', ')
}

/**
 * A list of strings typed as text: one per line, or separated by commas. It keeps the raw text
 * while someone types (so a trailing comma or a blank line survives) and only hands over the clean
 * list; when the list changes from outside (a preset, another editor) it shows the new list.
 */
export function ListInput({
    value,
    onChange,
    mode,
    mono = false,
    placeholder = '',
    rows = 3,
    'aria-label': ariaLabel,
}: {
    value: readonly string[]
    onChange: (next: string[]) => void
    mode: 'lines' | 'commas'
    mono?: boolean
    placeholder?: string
    rows?: number
    'aria-label'?: string | undefined
}) {
    const key = value.join('\u0000')
    const [text, setText] = useState(() => joinList(value, mode))
    const [seen, setSeen] = useState(key)
    if (key !== seen) {
        setSeen(key)
        setText(joinList(value, mode))
    }
    const label = ariaLabel === undefined ? {} : { 'aria-label': ariaLabel }
    const handle = (next: string) => {
        setText(next)
        const list = parseList(next, mode)
        setSeen(list.join('\u0000'))
        onChange(list)
    }
    return mode === 'lines' ? (
        <Textarea
            {...label}
            mono={mono}
            rows={rows}
            placeholder={placeholder}
            value={text}
            onChange={(event) => {
                handle(event.target.value)
            }}
        />
    ) : (
        <TextInput
            {...label}
            mono={mono}
            placeholder={placeholder}
            value={text}
            onChange={(event) => {
                handle(event.target.value)
            }}
        />
    )
}

// ── numbers ──────────────────────────────────────────────────────────────────

/** A whole number that can be empty (`null`: "no limit"). Inside a `Field`, or give `aria-label`. */
export function NumberInput({
    value,
    onChange,
    min = 0,
    placeholder = '',
    'aria-label': ariaLabel,
}: {
    value: number | null
    onChange: (next: number | null) => void
    min?: number
    placeholder?: string
    'aria-label'?: string | undefined
}) {
    const label = ariaLabel === undefined ? {} : { 'aria-label': ariaLabel }
    return (
        <TextInput
            {...label}
            type="number"
            inputMode="numeric"
            min={min}
            placeholder={placeholder}
            value={value === null ? '' : String(value)}
            onChange={(event) => {
                const text = event.target.value.trim()
                if (text === '') {
                    onChange(null)
                    return
                }
                const parsed = Number(text)
                if (Number.isFinite(parsed))
                    onChange(Math.max(min, Math.round(parsed)))
            }}
        />
    )
}

// ── a choice from a typed list, without casts ────────────────────────────────

export interface Choice<T extends string> {
    value: T
    label: string
    description?: string
}

export function ChoiceSelect<T extends string>({
    value,
    options,
    onChange,
    className,
    placeholder = 'Choose…',
    disabled = false,
    'aria-label': ariaLabel,
}: {
    value: T | ''
    options: readonly Choice<T>[]
    onChange: (next: T) => void
    className?: string
    placeholder?: string
    disabled?: boolean
    'aria-label'?: string | undefined
}) {
    const label = ariaLabel === undefined ? {} : { 'aria-label': ariaLabel }
    const extra = className === undefined ? {} : { className }
    return (
        <Select
            {...label}
            {...extra}
            disabled={disabled}
            placeholder={placeholder}
            value={value}
            options={options}
            onValueChange={(next) => {
                const found = options.find((option) => option.value === next)
                if (found) onChange(found.value)
            }}
        />
    )
}

export function ChoiceField<T extends string>({
    label,
    hint,
    value,
    options,
    onChange,
    placeholder,
    disabled = false,
}: {
    label: string
    hint?: ReactNode
    value: T | ''
    options: readonly Choice<T>[]
    onChange: (next: T) => void
    placeholder?: string
    disabled?: boolean
}) {
    return (
        <Field label={label} hint={hint}>
            <ChoiceSelect
                value={value}
                options={options}
                onChange={onChange}
                disabled={disabled}
                {...(placeholder === undefined ? {} : { placeholder })}
            />
        </Field>
    )
}

/** A quiet bordered block that groups the controls of one rule or one entry. */
export function Card({ children }: { children: ReactNode }) {
    return (
        <div className="border-border bg-card space-y-3 rounded-lg border p-3">
            {children}
        </div>
    )
}

/** Plain sentence under a control group. */
export function Hint({ children }: { children: ReactNode }) {
    return <p className="text-muted-foreground text-sm">{children}</p>
}
