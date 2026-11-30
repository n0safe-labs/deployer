'use client'

import { useState } from 'react'

import { Input } from '@n0safe-labs/ui/components/shadcn/input'
import { Label } from '@n0safe-labs/ui/components/shadcn/label'
import {
    Select,
    SelectContent,
    SelectItem,
    SelectTrigger,
    SelectValue,
} from '@n0safe-labs/ui/components/shadcn/select'
import { Switch } from '@n0safe-labs/ui/components/shadcn/switch'

import { displayValue, type ConfigField } from './config-fields'

/**
 * JSON field. Keeps the typed text so a half-written object stays visible, and
 * says why it is refused instead of silently dropping keystrokes (D15).
 */
function JsonField({
    id,
    value,
    onChange,
    placeholder,
}: {
    id: string
    value: unknown
    onChange: (val: unknown) => void
    placeholder?: string
}) {
    const initial = value ? JSON.stringify(value, null, 2) : '{}'
    const [draft, setDraft] = useState({
        basedOn: initial,
        text: initial,
        error: null as string | null,
    })

    // A save or a provider switch replaces the value: reset during render so the
    // stale draft never paints and no effect is needed.
    if (draft.basedOn !== initial) {
        setDraft({ basedOn: initial, text: initial, error: null })
    }

    const { text, error } = draft
    const setText = (next: string) => {
        setDraft((current) => ({ ...current, text: next }))
    }
    const setError = (next: string | null) => {
        setDraft((current) => ({ ...current, error: next }))
    }

    return (
        <>
            <textarea
                id={id}
                className="border-input flex min-h-20 w-full rounded-md border bg-transparent px-3 py-2 font-mono text-sm"
                value={text}
                aria-invalid={error ? true : undefined}
                aria-describedby={error ? `${id}-error` : undefined}
                onChange={(e) => {
                    const next = e.target.value
                    setText(next)
                    try {
                        onChange(JSON.parse(next))
                        setError(null)
                    } catch {
                        setError('Not valid JSON yet — the last valid value is kept until this parses.')
                    }
                }}
                placeholder={placeholder ?? '{}'}
            />
            {error ? (
                <p
                    id={`${id}-error`}
                    role="alert"
                    className="text-destructive text-sm"
                >
                    {error}
                </p>
            ) : null}
        </>
    )
}

/** One schema-driven config field. */
export function DynamicField({
    field,
    value,
    onChange,
}: {
    field: ConfigField
    value: unknown
    onChange: (val: unknown) => void
}) {
    const id = `field-${field.key}`
    const hasValue = value !== null && value !== undefined
    const strVal = displayValue(hasValue ? value : field.defaultValue)
    const boolVal = hasValue ? Boolean(value) : Boolean(field.defaultValue)
    const label = field.required ? (
        <>
            {field.label}
            <span className="text-destructive" aria-hidden="true">
                {' '}
                *
            </span>
            <span className="sr-only">(required)</span>
        </>
    ) : (
        field.label
    )

    switch (field.type) {
        case 'text':
        case 'url':
            return (
                <div className="space-y-1.5">
                    <Label htmlFor={id}>{label}</Label>
                    {field.description ? (
                        <p className="text-muted-foreground text-sm">
                            {field.description}
                        </p>
                    ) : null}
                    <Input
                        id={id}
                        type={field.type === 'url' ? 'url' : 'text'}
                        required={field.required}
                        value={strVal}
                        onChange={(e) => {
                            onChange(e.target.value)
                        }}
                        placeholder={field.placeholder}
                    />
                </div>
            )
        case 'boolean':
            return (
                <div className="flex items-center gap-3">
                    <Switch
                        id={id}
                        checked={boolVal}
                        onCheckedChange={onChange}
                    />
                    <Label htmlFor={id}>{field.label}</Label>
                </div>
            )
        case 'select':
            return (
                <div className="space-y-1.5">
                    <Label htmlFor={id}>{label}</Label>
                    <Select
                        value={strVal}
                        required={field.required}
                        onValueChange={(v) => {
                            onChange(v)
                        }}
                    >
                        <SelectTrigger id={id}>
                            <SelectValue
                                placeholder={`Select ${field.label}`}
                            />
                        </SelectTrigger>
                        <SelectContent>
                            {(field.options ?? []).map((opt) => (
                                <SelectItem
                                    key={displayValue(opt.value)}
                                    value={displayValue(opt.value)}
                                >
                                    {opt.label}
                                </SelectItem>
                            ))}
                        </SelectContent>
                    </Select>
                </div>
            )
        case 'json': {
            const source = hasValue ? value : field.defaultValue
            return (
                <div className="space-y-1.5">
                    <Label htmlFor={id}>{label}</Label>
                    {field.description ? (
                        <p className="text-muted-foreground text-sm">
                            {field.description}
                        </p>
                    ) : null}
                    <JsonField
                        id={id}
                        value={source}
                        onChange={onChange}
                        placeholder={field.placeholder}
                    />
                </div>
            )
        }
        default:
            return (
                <div className="space-y-1.5">
                    <Label htmlFor={id}>{field.label}</Label>
                    <Input id={id} value={strVal} disabled />
                    <p className="text-muted-foreground text-sm">
                        This field type ({field.type}) cannot be edited here.
                    </p>
                </div>
            )
    }
}
