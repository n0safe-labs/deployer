'use client'

import { useState } from 'react'

import { Checkbox, Field, Select, TextInput, Textarea } from '@deployer/ui/dashboard'

/**
 * The instance-config form, generated from a middleware kind's JSON Schema.
 *
 * The schema is the same object that validates the write (`listMiddlewareKinds().configSchema`),
 * so a new kind gets its fields with no editor change. Four shapes cover every current kind:
 * scalars, booleans, string arrays and string maps; anything else falls back to a JSON field, which
 * is honest rather than silently dropping the property.
 */
type Schema = {
    type?: string | readonly string[]
    title?: string
    description?: string
    enum?: readonly unknown[]
    properties?: Record<string, Schema>
    required?: readonly string[]
    items?: Schema
    additionalProperties?: boolean | Schema
    minimum?: number
}

const humanize = (key: string): string => {
    const words = key
        .replace(/([a-z0-9])([A-Z])/g, '$1 $2')
        .replace(/[._-]+/g, ' ')
        .toLowerCase()
    return words.charAt(0).toUpperCase() + words.slice(1)
}

const typeOf = (schema: Schema): string => {
    const type = schema.type
    if (type === undefined) return ''
    return typeof type === 'string' ? type : (type[0] ?? '')
}

function JsonField({
    value,
    onChange,
    placeholder,
}: {
    value: unknown
    onChange: (value: unknown) => void
    placeholder: string
}) {
    const [text, setText] = useState(() =>
        value === undefined ? '' : JSON.stringify(value, null, 2)
    )
    const [error, setError] = useState<string | null>(null)

    return (
        <div className="grid gap-1">
            <Textarea
                value={text}
                onChange={(event) => {
                    setText(event.target.value)
                    if (event.target.value.trim() === '') {
                        setError(null)
                        onChange(undefined)
                        return
                    }
                    try {
                        onChange(JSON.parse(event.target.value))
                        setError(null)
                    } catch {
                        setError('Not valid JSON.')
                    }
                }}
                placeholder={placeholder}
                rows={4}
                aria-invalid={error !== null}
            />
            {error !== null ? (
                <p className="text-xs text-destructive">{error}</p>
            ) : null}
        </div>
    )
}

export function ConfigFields({
    schema,
    value,
    onChange,
}: {
    schema: Record<string, unknown>
    value: Record<string, unknown>
    onChange: (next: Record<string, unknown>) => void
}) {
    const root = schema as Schema
    const properties = root.properties ?? {}
    const required = new Set(root.required ?? [])

    const set = (key: string, next: unknown) => {
        const copy = { ...value }
        if (next === undefined) delete copy[key]
        else copy[key] = next
        onChange(copy)
    }

    if (Object.keys(properties).length === 0) {
        return (
            <Field
                label="Config"
                hint="This kind takes no fields."
                group
            >
                <p className="text-sm text-muted-foreground">Nothing to configure.</p>
            </Field>
        )
    }

    return (
        <div className="grid gap-4">
            {Object.entries(properties).map(([key, property]) => {
                const label = property.title ?? humanize(key)
                const hint = property.description
                const isRequired = required.has(key)

                if (property.enum !== undefined) {
                    return (
                        <Field
                            key={key}
                            label={label}
                            hint={hint}
                            required={isRequired}
                        >
                            <Select
                                value={
                                    value[key] === undefined
                                        ? ''
                                        : String(value[key])
                                }
                                onValueChange={(next) => {
                                    set(key, next === '' ? undefined : next)
                                }}
                                options={property.enum.map((option) => ({
                                    value: String(option),
                                    label: String(option),
                                }))}
                            />
                        </Field>
                    )
                }

                const type = typeOf(property)

                if (type === 'boolean') {
                    return (
                        <Field key={key} label={label} hint={hint} group>
                            <Checkbox
                                label={label}
                                description={hint}
                                checked={value[key] === true}
                                onCheckedChange={(checked) => {
                                    set(key, checked ? true : undefined)
                                }}
                            />
                        </Field>
                    )
                }

                if (type === 'integer' || type === 'number') {
                    return (
                        <Field
                            key={key}
                            label={label}
                            hint={hint}
                            required={isRequired}
                        >
                            <TextInput
                                type="number"
                                inputMode="numeric"
                                value={
                                    value[key] === undefined
                                        ? ''
                                        : String(value[key])
                                }
                                onChange={(event) => {
                                    const raw = event.target.value
                                    set(
                                        key,
                                        raw === ''
                                            ? undefined
                                            : type === 'integer'
                                              ? Number.parseInt(raw, 10)
                                              : Number.parseFloat(raw)
                                    )
                                }}
                            />
                        </Field>
                    )
                }

                if (type === 'array' && typeOf(property.items ?? {}) === 'string') {
                    const current = Array.isArray(value[key])
                        ? (value[key] as string[])
                        : []
                    return (
                        <Field
                            key={key}
                            label={label}
                            hint={`${hint ?? ''}${hint ? ' ' : ''}One per line.`.trim()}
                            required={isRequired}
                        >
                            <Textarea
                                value={current.join('\n')}
                                onChange={(event) => {
                                    const items = event.target.value
                                        .split('\n')
                                        .map((entry) => entry.trim())
                                        .filter((entry) => entry.length > 0)
                                    set(key, items.length === 0 ? undefined : items)
                                }}
                                rows={Math.max(2, current.length)}
                            />
                        </Field>
                    )
                }

                if (
                    type === 'object' &&
                    root.properties?.[key]?.additionalProperties !== undefined &&
                    root.properties?.[key]?.additionalProperties !== false &&
                    typeOf(
                        (root.properties[key]?.additionalProperties ??
                            {}) as Schema
                    ) === 'string'
                ) {
                    const current =
                        typeof value[key] === 'object' && value[key] !== null
                            ? (value[key] as Record<string, string>)
                            : {}
                    const text = Object.entries(current)
                        .map(([name, entry]) => `${name}: ${String(entry)}`)
                        .join('\n')
                    return (
                        <Field
                            key={key}
                            label={label}
                            hint={`${hint ?? ''}${hint ? ' ' : ''}One \`name: value\` per line.`.trim()}
                            required={isRequired}
                        >
                            <Textarea
                                key={`${key}-${JSON.stringify(current)}`}
                                defaultValue={text}
                                onChange={(event) => {
                                    const next: Record<string, string> = {}
                                    for (const line of event.target.value.split(
                                        '\n'
                                    )) {
                                        const separator = line.indexOf(':')
                                        if (separator <= 0) continue
                                        const name = line
                                            .slice(0, separator)
                                            .trim()
                                        const entry = line
                                            .slice(separator + 1)
                                            .trim()
                                        if (name.length > 0) next[name] = entry
                                    }
                                    set(
                                        key,
                                        Object.keys(next).length === 0
                                            ? undefined
                                            : next
                                    )
                                }}
                                rows={Math.max(2, Object.keys(current).length)}
                            />
                        </Field>
                    )
                }

                return (
                    <Field
                        key={key}
                        label={label}
                        hint={hint}
                        required={isRequired}
                    >
                        <JsonField
                            value={value[key]}
                            onChange={(next) => {
                                set(key, next)
                            }}
                            placeholder={JSON.stringify(property, null, 2)}
                        />
                    </Field>
                )
            })}
        </div>
    )
}
