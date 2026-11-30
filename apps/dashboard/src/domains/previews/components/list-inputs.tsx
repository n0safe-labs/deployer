'use client'

import { Plus, X } from 'lucide-react'
import { useState } from 'react'

import { Button, IconButton, TextInput } from '@deployer/ui/dashboard'

import { isValidEnvKey } from '../model'

import type { KeyboardEvent } from 'react'

/**
 * Chips for a short list of text values (branch patterns). Enter or a comma adds the typed
 * value, Backspace on an empty box removes the last chip, and leaving the box adds what is typed.
 * Place it inside a `Field` so the label names the text box.
 */
export function ChipsInput({
    value,
    onChange,
    placeholder,
    disabled,
}: {
    value: readonly string[]
    onChange: (next: string[]) => void
    placeholder?: string
    disabled?: boolean
}) {
    const [text, setText] = useState('')

    const commit = () => {
        const next = text
            .split(',')
            .map((part) => part.trim())
            .filter((part) => part !== '' && !value.includes(part))
        if (next.length > 0) onChange([...value, ...next])
        setText('')
    }

    const onKeyDown = (event: KeyboardEvent<HTMLInputElement>) => {
        if (event.key === 'Enter' || event.key === ',') {
            event.preventDefault()
            commit()
        } else if (event.key === 'Backspace' && text === '' && value.length > 0) {
            onChange(value.slice(0, -1))
        }
    }

    return (
        <div className="space-y-2">
            <TextInput
                mono
                value={text}
                disabled={disabled ?? false}
                placeholder={placeholder ?? ''}
                autoComplete="off"
                onChange={(event) => {
                    setText(event.target.value)
                }}
                onKeyDown={onKeyDown}
                onBlur={commit}
            />
            {value.length > 0 ? (
                <ul className="flex flex-wrap gap-2" aria-label="Added patterns">
                    {value.map((chip) => (
                        <li
                            key={chip}
                            className="bg-muted inline-flex items-center gap-1 rounded-lg py-0.5 pr-0.5 pl-2 font-mono text-sm"
                        >
                            {chip}
                            <IconButton
                                size="sm"
                                variant="quiet"
                                aria-label={`Remove ${chip}`}
                                disabled={disabled ?? false}
                                onClick={() => {
                                    onChange(value.filter((entry) => entry !== chip))
                                }}
                            >
                                <X aria-hidden />
                            </IconButton>
                        </li>
                    ))}
                </ul>
            ) : null}
        </div>
    )
}

export interface OverrideRow {
    key: string
    value: string
}

/** A list of KEY / value rows with add and remove. Keys are checked as the user types. */
export function OverridesEditor({
    value,
    onChange,
    disabled,
}: {
    value: readonly OverrideRow[]
    onChange: (next: OverrideRow[]) => void
    disabled?: boolean
}) {
    const update = (index: number, patch: Partial<OverrideRow>) => {
        onChange(value.map((row, at) => (at === index ? { ...row, ...patch } : row)))
    }
    const duplicate = (key: string, index: number) =>
        key.trim() !== '' &&
        value.some((row, at) => at !== index && row.key.trim() === key.trim())

    return (
        <div className="space-y-2">
            {value.length === 0 ? (
                <p className="text-muted-foreground text-sm">
                    No overrides. Previews use the variables as they are.
                </p>
            ) : (
                <ul className="space-y-2">
                    {value.map((row, index) => {
                        const problem =
                            row.key.trim() !== '' && !isValidEnvKey(row.key.trim())
                                ? 'Start with a letter or underscore, then letters, numbers or underscores'
                                : duplicate(row.key, index)
                                  ? 'Another override already uses this name'
                                  : null
                        return (
                            <li key={index} className="space-y-1">
                                <div className="flex items-center gap-2">
                                    <TextInput
                                        mono
                                        className="min-w-0 flex-1"
                                        aria-label={`Override ${String(index + 1)} name`}
                                        placeholder="NAME"
                                        value={row.key}
                                        disabled={disabled ?? false}
                                        aria-invalid={problem !== null}
                                        autoComplete="off"
                                        onChange={(event) => {
                                            update(index, { key: event.target.value })
                                        }}
                                    />
                                    <TextInput
                                        mono
                                        className="min-w-0 flex-1"
                                        aria-label={`Override ${String(index + 1)} value`}
                                        placeholder="value"
                                        value={row.value}
                                        disabled={disabled ?? false}
                                        autoComplete="off"
                                        onChange={(event) => {
                                            update(index, { value: event.target.value })
                                        }}
                                    />
                                    <IconButton
                                        variant="quiet"
                                        aria-label={`Remove override ${row.key === '' ? String(index + 1) : row.key}`}
                                        disabled={disabled ?? false}
                                        onClick={() => {
                                            onChange(value.filter((_, at) => at !== index))
                                        }}
                                    >
                                        <X aria-hidden />
                                    </IconButton>
                                </div>
                                {problem === null ? null : (
                                    <p className="text-fault text-xs">{problem}</p>
                                )}
                            </li>
                        )
                    })}
                </ul>
            )}
            <Button
                size="sm"
                iconStart={<Plus aria-hidden />}
                disabled={disabled ?? false}
                onClick={() => {
                    onChange([...value, { key: '', value: '' }])
                }}
            >
                Add override
            </Button>
        </div>
    )
}

/** True when every non-blank key is a valid, unique variable name. */
export function overridesValid(rows: readonly OverrideRow[]): boolean {
    const seen = new Set<string>()
    for (const row of rows) {
        const key = row.key.trim()
        if (key === '') continue
        if (!isValidEnvKey(key) || seen.has(key)) return false
        seen.add(key)
    }
    return true
}
