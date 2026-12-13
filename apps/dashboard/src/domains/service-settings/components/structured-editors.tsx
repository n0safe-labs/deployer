'use client'

import type { RowColumn, SettingControl } from '@deployer/capabilities'
import {
    Button,
    Checkbox,
    IconButton,
    Select,
    TextInput,
} from '@deployer/ui/dashboard'

import { textValue } from '@/lib/format/text-humanize/text'

import { NumberField } from './number-field'

type Row = Record<string, unknown>

const asRows = (value: unknown): Row[] =>
    Array.isArray(value)
        ? value.filter(
              (entry): entry is Row =>
                  entry !== null &&
                  typeof entry === 'object' &&
                  !Array.isArray(entry)
          )
        : []

function CellControl({
    column,
    value,
    onChange,
}: {
    column: RowColumn
    value: unknown
    onChange: (next: unknown) => void
}) {
    switch (column.control.kind) {
        case 'number':
        case 'quantity':
            return (
                <NumberField
                    value={value}
                    onChange={onChange}
                    min={
                        column.control.kind === 'number'
                            ? column.control.min
                            : undefined
                    }
                    max={
                        column.control.kind === 'number'
                            ? column.control.max
                            : undefined
                    }
                    ariaLabel={column.label}
                />
            )
        case 'boolean':
            return (
                <Checkbox
                    checked={value === true}
                    onCheckedChange={(next) => {
                        onChange(next)
                    }}
                    label={column.label}
                />
            )
        case 'select':
            return (
                <Select
                    value={typeof value === 'string' ? value : undefined}
                    onValueChange={(next) => {
                        onChange(next)
                    }}
                    options={column.control.options.map((option) => ({
                        value: option.value,
                        label: option.label ?? option.value,
                    }))}
                    aria-label={column.label}
                />
            )
        default:
            return (
                <TextInput
                    value={textValue(value)}
                    onChange={(event) => {
                        onChange(event.target.value)
                    }}
                    mono
                    aria-label={column.label}
                />
            )
    }
}

/** Rows of structured values (`rows` control): add, edit, remove; ordered rows can move. */
export function RowsEditor({
    control,
    value,
    onChange,
    disabled,
}: {
    control: Extract<SettingControl, { kind: 'rows' }>
    value: unknown
    onChange: (next: Row[]) => void
    disabled?: boolean
}) {
    const rows = asRows(value)
    const update = (index: number, key: string, next: unknown) => {
        onChange(
            rows.map((row, current) =>
                current === index ? { ...row, [key]: next } : row
            )
        )
    }
    const move = (index: number, offset: number) => {
        const next = [...rows]
        const target = index + offset
        if (target < 0 || target >= next.length) return
        const [item] = next.splice(index, 1)
        if (item !== undefined) next.splice(target, 0, item)
        onChange(next)
    }

    const uniqueBy = control.uniqueBy
    const duplicates =
        uniqueBy === undefined
            ? new Set<string>()
            : new Set(
                  rows
                      .map((row) => textValue(row[uniqueBy]))
                      .filter(
                          (id, index, all) =>
                              id !== '' && all.indexOf(id) !== index
                      )
              )

    return (
        <div className="space-y-2">
            {rows.length === 0 ? (
                <p className="text-muted-foreground text-sm">No rows yet.</p>
            ) : null}
            {rows.map((row, index) => {
                const duplicateKey =
                    control.uniqueBy === undefined
                        ? ''
                        : textValue(row[control.uniqueBy])
                return (
                    <div
                        key={`${control.uniqueBy ?? 'row'}-${String(index)}`}
                        className="flex flex-wrap items-end gap-2"
                    >
                        {control.columns.map((column) => (
                            <div key={column.key} className="min-w-40 flex-1">
                                <span className="text-muted-foreground text-xs">
                                    {column.label}
                                </span>
                                <CellControl
                                    column={column}
                                    value={row[column.key]}
                                    onChange={(next) => {
                                        update(index, column.key, next)
                                    }}
                                />
                            </div>
                        ))}
                        {duplicates.has(duplicateKey) ? (
                            <span className="text-destructive text-xs">
                                {duplicateKey} repeats
                            </span>
                        ) : null}
                        {control.ordered === true ? (
                            <div className="flex gap-1">
                                <Button
                                    size="sm"
                                    variant="secondary"
                                    disabled={disabled ?? index === 0}
                                    onClick={() => {
                                        move(index, -1)
                                    }}
                                >
                                    Up
                                </Button>
                                <Button
                                    size="sm"
                                    variant="secondary"
                                    disabled={
                                        disabled ?? index === rows.length - 1
                                    }
                                    onClick={() => {
                                        move(index, 1)
                                    }}
                                >
                                    Down
                                </Button>
                            </div>
                        ) : null}
                        <IconButton
                            aria-label={`Remove row ${String(index + 1)}`}
                            disabled={disabled}
                            onClick={() => {
                                onChange(
                                    rows.filter(
                                        (_, current) => current !== index
                                    )
                                )
                            }}
                        >
                            ×
                        </IconButton>
                    </div>
                )
            })}
            <Button
                size="sm"
                variant="secondary"
                disabled={disabled}
                onClick={() => {
                    onChange([
                        ...rows,
                        Object.fromEntries(
                            control.columns.map((column) => [
                                column.key,
                                column.control.kind === 'select'
                                    ? (column.control.options[0]?.value ?? '')
                                    : column.control.kind === 'boolean'
                                      ? false
                                      : undefined,
                            ])
                        ),
                    ])
                }}
            >
                Add row
            </Button>
        </div>
    )
}

/** Key/value pairs (`map` control). */
export function MapEditor({
    value,
    onChange,
    disabled,
}: {
    value: unknown
    onChange: (next: Record<string, string>) => void
    disabled?: boolean
}) {
    const entries =
        value !== null && typeof value === 'object' && !Array.isArray(value)
            ? Object.entries(value as Record<string, unknown>).map(
                  ([key, entry]) => [key, String(entry)] as [string, string]
              )
            : []

    const commit = (next: [string, string][]) => {
        onChange(Object.fromEntries(next))
    }

    return (
        <div className="space-y-2">
            {entries.map(([key, entry], index) => (
                <div key={`${key}-${String(index)}`} className="flex gap-2">
                    <TextInput
                        value={key}
                        mono
                        aria-label="Key"
                        onChange={(event) => {
                            commit(
                                entries.map((pair, current) =>
                                    current === index
                                        ? [event.target.value, pair[1]]
                                        : pair
                                )
                            )
                        }}
                    />
                    <TextInput
                        value={entry}
                        mono
                        aria-label="Value"
                        onChange={(event) => {
                            commit(
                                entries.map((pair, current) =>
                                    current === index
                                        ? [pair[0], event.target.value]
                                        : pair
                                )
                            )
                        }}
                    />
                    <IconButton
                        aria-label={`Remove ${key}`}
                        disabled={disabled}
                        onClick={() => {
                            commit(
                                entries.filter(
                                    (_, current) => current !== index
                                )
                            )
                        }}
                    >
                        ×
                    </IconButton>
                </div>
            ))}
            <Button
                size="sm"
                variant="secondary"
                disabled={disabled}
                onClick={() => {
                    commit([...entries, ['', '']])
                }}
            >
                Add entry
            </Button>
        </div>
    )
}

/** A list of scalars (`list` control). */
export function ListEditor({
    control,
    value,
    onChange,
    disabled,
}: {
    control: Extract<SettingControl, { kind: 'list' }>
    value: unknown
    onChange: (next: unknown[]) => void
    disabled?: boolean
}) {
    const items: unknown[] = Array.isArray(value) ? value : []
    const itemAt = (index: number, next: unknown) =>
        items.map((item, current) => (current === index ? next : item))

    return (
        <div className="space-y-2">
            {items.map((item, index) => (
                <div key={String(index)} className="flex gap-2">
                    <TextInput
                        value={textValue(item)}
                        mono={control.item === 'text'}
                        inputMode={
                            control.item === 'number' ? 'decimal' : undefined
                        }
                        aria-label={`Item ${String(index + 1)}`}
                        onChange={(event) => {
                            if (control.item === 'number') {
                                const parsed = Number(event.target.value)
                                onChange(
                                    itemAt(
                                        index,
                                        Number.isFinite(parsed)
                                            ? parsed
                                            : event.target.value
                                    )
                                )
                            } else {
                                onChange(itemAt(index, event.target.value))
                            }
                        }}
                    />
                    <IconButton
                        aria-label={`Remove item ${String(index + 1)}`}
                        disabled={disabled}
                        onClick={() => {
                            onChange(
                                items.filter((_, current) => current !== index)
                            )
                        }}
                    >
                        ×
                    </IconButton>
                </div>
            ))}
            <Button
                size="sm"
                variant="secondary"
                disabled={disabled}
                onClick={() => {
                    onChange([...items, control.item === 'number' ? 0 : ''])
                }}
            >
                Add item
            </Button>
        </div>
    )
}

/** A subset of fixed options (`multiselect` control). */
export function MultiSelectEditor({
    control,
    value,
    onChange,
    disabled,
}: {
    control: Extract<SettingControl, { kind: 'multiselect' }>
    value: unknown
    onChange: (next: string[]) => void
    disabled?: boolean
}) {
    const selected = new Set(
        Array.isArray(value)
            ? value.filter((item): item is string => typeof item === 'string')
            : []
    )

    return (
        <div className="space-y-2">
            {control.options.map((option) => (
                <Checkbox
                    key={option.value}
                    checked={selected.has(option.value)}
                    disabled={disabled ?? option.disabled === true}
                    onCheckedChange={(next) => {
                        const result = new Set(selected)
                        if (next) result.add(option.value)
                        else result.delete(option.value)
                        onChange([...result])
                    }}
                    label={option.label ?? option.value}
                />
            ))}
        </div>
    )
}
