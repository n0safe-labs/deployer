'use client'

import { Plus, X } from 'lucide-react'
import {
    useEffect,
    useRef,
    useState,
    type ComponentProps,
    type KeyboardEvent,
} from 'react'

import {
    Button,
    Checkbox,
    cn,
    Select,
    Switch,
    TextInput,
    type SelectOption,
} from '@deployer/ui/dashboard'

import { AppLink } from '@/lib/nav/app-link'
import {
    AccessRoles,
    AccessUsers,
    Fleet,
    NetworkProviders,
    SettingsIntegrations,
    SettingsIntegrationsNotifications,
    SettingsRegistries,
} from '@/routes'

import { optionLabel, unitWord } from './spec-model'

import type {
    Control,
    ProviderKind,
    ResolvedOption,
    SchemaContext,
    SettingSpec,
} from '../../schema/types'
import type { SettingValue } from '../../core/types'

/**
 * The control of one setting, chosen by what the schema says the setting IS. Nothing here is a raw
 * string where a choice exists: toggles, selects and checkbox lists are built from the schema's
 * options, numbers and durations carry their unit and limits, free text carries its format, and a
 * map is a table of rows each checked on its own.
 *
 * Toggles, selects and checkbox lists save when changed. Text, numbers, durations and maps save when
 * focus leaves the field or Enter is pressed, and only when they are valid.
 */

type Of<T extends Control['type']> = Extract<Control, { type: T }>

export interface ControlProps {
    spec: SettingSpec
    /** What the control starts from: this level's own value, or what applies now. */
    value: SettingValue | undefined
    /** Choices for a select or multiselect, each with whether it is available and why not. */
    options: readonly ResolvedOption[]
    schemaCtx: SchemaContext
    /** The data behind the choices is still being read. */
    pending: boolean
    disabled: boolean
    id: string
    describedBy?: string
    /** Why a whole value would be refused here, or null. */
    check: (value: SettingValue) => string | null
    /** Why a map key would be refused here, or null. */
    checkKey: (name: string) => string | null
    /** The schema's own words for "there is nothing to choose from". */
    emptyMessage: string
    onCommit: (value: SettingValue) => void
}

type Props<T extends Control['type']> = ControlProps & { control: Of<T> }

const MONO_FORMATS = new Set([
    'domain',
    'hostname',
    'url-pattern',
    'cidr',
    'slug',
    'env-name',
])
const LOWER_FORMATS = new Set([
    'domain',
    'hostname',
    'url-pattern',
    'slug',
    'env-name',
])

/** Pages where each kind of provider is connected. Only routes that exist; the others get words only. */
const PROVIDER_ROUTES: Partial<
    Record<ProviderKind, { href: string; label: string }>
> = {
    dns: { href: NetworkProviders(), label: 'Open DNS accounts' },
    git: { href: SettingsIntegrations(), label: 'Open integrations' },
    registry: { href: SettingsRegistries(), label: 'Open registries' },
    notification: {
        href: SettingsIntegrationsNotifications(),
        label: 'Open channels',
    },
}

const join = (...parts: (string | undefined | false)[]) =>
    parts
        .filter(
            (part): part is string => typeof part === 'string' && part !== ''
        )
        .join(' ') || undefined

/** A draft that starts over whenever the saved value (its `key`) changes underneath it. */
function useSyncedDraft<T>(
    key: string,
    make: () => T
): readonly [T, (next: T) => void] {
    const [state, setState] = useState(() => ({ key, draft: make() }))
    let current = state
    if (state.key !== key) {
        current = { key, draft: make() }
        setState(current)
    }
    return [
        current.draft,
        (draft: T) => {
            setState({ key, draft })
        },
    ] as const
}

function Problem({ id, children }: { id: string; children: string }) {
    return (
        <p id={id} aria-live="polite" className="text-fault text-sm">
            {children}
        </p>
    )
}

// ── empty choices ────────────────────────────────────────────────────────────

function EmptyChoices({
    spec,
    schemaCtx,
    pending,
    emptyMessage,
}: Pick<ControlProps, 'spec' | 'schemaCtx' | 'pending' | 'emptyMessage'>) {
    const control = spec.control
    if (control.type !== 'select' && control.type !== 'multiselect') return null
    if (pending)
        return (
            <p className="text-muted-foreground text-sm">
                Reading the choices…
            </p>
        )
    const source = control.source
    let message = emptyMessage
    let route: { href: string; label: string } | null = null
    if (source.kind === 'provider') {
        if (schemaCtx.providers[source.provider].length > 0) {
            message =
                'A group above allows none of the ones you have connected. Widen its allow list to choose one here.'
        } else {
            route = PROVIDER_ROUTES[source.provider] ?? null
        }
    } else if (source.kind === 'owners') {
        route = { href: AccessUsers(), label: 'Open people' }
    } else if (source.kind === 'roles') {
        route = { href: AccessRoles(), label: 'Open roles' }
    } else if (source.kind === 'regions') {
        message =
            'No node reports a region yet. Give a node a region label in Fleet.'
        route = { href: Fleet(), label: 'Open fleet' }
    }
    return (
        <div className="border-border max-w-prose space-y-2 rounded-lg border border-dashed px-3 py-3 text-sm">
            <p>{message}</p>
            {route === null ? null : (
                <Button asChild size="sm">
                    <AppLink href={route.href}>{route.label}</AppLink>
                </Button>
            )}
        </div>
    )
}

// ── toggle ───────────────────────────────────────────────────────────────────

function ToggleControl({
    control,
    spec,
    value,
    disabled,
    id,
    describedBy,
    onCommit,
}: Props<'toggle'>) {
    return (
        <div className="flex items-center gap-2">
            <Switch
                id={id}
                aria-label={spec.label}
                aria-describedby={describedBy}
                checked={value === true}
                disabled={disabled}
                onCheckedChange={(checked) => {
                    onCommit(checked)
                }}
            />
            <span
                className={cn(
                    'text-sm',
                    value === undefined && 'text-muted-foreground'
                )}
            >
                {value === undefined
                    ? 'Not set'
                    : value === true
                      ? (control.onLabel ?? 'On')
                      : (control.offLabel ?? 'Off')}
            </span>
        </div>
    )
}

// ── select ───────────────────────────────────────────────────────────────────

function SelectControl({
    spec,
    value,
    options,
    schemaCtx,
    pending,
    emptyMessage,
    disabled,
    id,
    describedBy,
    onCommit,
}: Props<'select'>) {
    const current = typeof value === 'string' ? value : ''
    if (options.length === 0)
        return (
            <EmptyChoices
                spec={spec}
                schemaCtx={schemaCtx}
                pending={pending}
                emptyMessage={emptyMessage}
            />
        )
    const list: SelectOption[] = options.map((option) => ({
        value: option.value,
        label: option.label,
        description: option.reason ?? option.hint,
        disabled: option.disabled,
    }))
    if (current !== '' && !options.some((option) => option.value === current)) {
        list.unshift({
            value: current,
            label: optionLabel(spec, schemaCtx, options, current),
            description: 'Not available here any more. Choose another.',
            disabled: true,
        })
    }
    return (
        <Select
            id={id}
            aria-label={spec.label}
            aria-describedby={describedBy}
            value={current}
            disabled={disabled}
            placeholder="Choose one"
            options={list}
            onValueChange={(next) => {
                onCommit(next)
            }}
            className="w-full max-w-sm"
        />
    )
}

// ── multiselect ──────────────────────────────────────────────────────────────

function MultiControl({
    control,
    spec,
    value,
    options,
    schemaCtx,
    pending,
    emptyMessage,
    disabled,
    id,
    describedBy,
    onCommit,
}: Props<'multiselect'>) {
    const current = Array.isArray(value) ? value : []
    // A sensitive list asks first, so it is edited as a draft and applied once, not box by box.
    const deferred = spec.sensitive === true
    const [draft, setDraft] = useSyncedDraft(
        JSON.stringify(current),
        () => current
    )
    const [needle, setNeedle] = useState('')
    const shown = deferred ? draft : current
    if (options.length === 0 && current.length === 0)
        return (
            <EmptyChoices
                spec={spec}
                schemaCtx={schemaCtx}
                pending={pending}
                emptyMessage={emptyMessage}
            />
        )

    const query = needle.trim().toLowerCase()
    const visible =
        query === ''
            ? options
            : options.filter(
                  (option) =>
                      option.label.toLowerCase().includes(query) ||
                      (option.hint ?? '').toLowerCase().includes(query)
              )
    const stale = shown.filter(
        (item) => !options.some((option) => option.value === item)
    )
    const atMax = control.max !== undefined && shown.length >= control.max
    const dirty = deferred && JSON.stringify(draft) !== JSON.stringify(current)

    function change(item: string, on: boolean) {
        const chosen = new Set(shown)
        if (on) chosen.add(item)
        else chosen.delete(item)
        const next = [
            ...options
                .map((option) => option.value)
                .filter((entry) => chosen.has(entry)),
            ...stale.filter((entry) => chosen.has(entry)),
        ]
        if (deferred) setDraft(next)
        else onCommit(next)
    }

    return (
        <fieldset
            id={id}
            aria-describedby={describedBy}
            className="max-w-md min-w-0 space-y-2"
        >
            <legend className="sr-only">{spec.label}</legend>
            {options.length > 8 ? (
                <TextInput
                    aria-label={`Filter ${spec.label}`}
                    placeholder="Filter the list"
                    value={needle}
                    onChange={(event) => {
                        setNeedle(event.target.value)
                    }}
                />
            ) : null}
            <div className="border-border max-h-64 space-y-2.5 overflow-y-auto rounded-lg border p-3">
                {visible.map((option) => {
                    const checked = shown.includes(option.value)
                    const blocked = !checked && (option.disabled || atMax)
                    return (
                        <Checkbox
                            key={option.value}
                            checked={checked}
                            disabled={disabled || blocked}
                            label={option.label}
                            description={
                                option.disabled && !checked
                                    ? (option.reason ?? 'Not available here.')
                                    : atMax && !checked
                                      ? 'The limit is reached.'
                                      : option.hint
                            }
                            onCheckedChange={(on) => {
                                change(option.value, on)
                            }}
                        />
                    )
                })}
                {stale.map((item) => (
                    <Checkbox
                        key={item}
                        checked
                        disabled={disabled}
                        label={optionLabel(spec, schemaCtx, options, item)}
                        description="Not available here any more. Untick it to save the rest."
                        onCheckedChange={() => {
                            change(item, false)
                        }}
                    />
                ))}
                {visible.length === 0 && stale.length === 0 ? (
                    <p className="text-muted-foreground text-sm">
                        Nothing matches that.
                    </p>
                ) : null}
            </div>
            <p className="text-muted-foreground text-xs">
                {control.max === undefined
                    ? `${String(shown.length)} chosen`
                    : `${String(shown.length)} of ${String(control.max)} chosen`}
            </p>
            {dirty ? (
                <div className="flex flex-wrap gap-2">
                    <Button
                        size="sm"
                        disabled={disabled}
                        onClick={() => {
                            onCommit(draft)
                        }}
                    >
                        Apply choice
                    </Button>
                    <Button
                        size="sm"
                        variant="quiet"
                        onClick={() => {
                            setDraft(current)
                        }}
                    >
                        Revert
                    </Button>
                </div>
            ) : null}
        </fieldset>
    )
}

// ── number ───────────────────────────────────────────────────────────────────

function rangeText(
    min: number | undefined,
    max: number | undefined,
    step: number | undefined,
    unit: string | undefined
): string | null {
    const tail = unit === undefined ? '' : ` ${unit}`
    const steps =
        step !== undefined && step !== 1 ? ` in steps of ${String(step)}` : ''
    if (min !== undefined && max !== undefined)
        return `Between ${String(min)} and ${String(max)}${tail}${steps}.`
    if (min !== undefined) return `${String(min)}${tail} or more${steps}.`
    if (max !== undefined) return `${String(max)}${tail} or less${steps}.`
    return step !== undefined && step !== 1
        ? `In steps of ${String(step)}.`
        : null
}

function onEnter(commit: () => void) {
    return (event: KeyboardEvent<HTMLInputElement>) => {
        if (event.key === 'Enter') {
            event.preventDefault()
            commit()
        }
    }
}

function NumberControl({
    control,
    value,
    disabled,
    id,
    describedBy,
    check,
    onCommit,
}: Props<'number'>) {
    const saved = typeof value === 'number' ? String(value) : ''
    const [draft, setDraft] = useSyncedDraft(saved, () => saved)
    const [blankAt, setBlankAt] = useState<string | null>(null)
    const trimmed = draft.trim()
    const parsed = Number(trimmed)
    const problem =
        trimmed === ''
            ? null
            : Number.isFinite(parsed)
              ? check(parsed)
              : 'Enter a number.'
    const blank = blankAt === draft && trimmed === ''
    const range = rangeText(
        control.min,
        control.max,
        control.step,
        control.unit
    )
    const errorId = `${id}-problem`
    const rangeId = `${id}-range`

    function commit() {
        if (disabled) return
        if (trimmed === '') {
            if (saved !== '') setBlankAt(draft)
            return
        }
        if (problem !== null || parsed === value) return
        onCommit(parsed)
    }

    return (
        <div className="space-y-1.5">
            <div className="flex items-center gap-2">
                <TextInput
                    id={id}
                    type="number"
                    inputMode="decimal"
                    min={control.min}
                    max={control.max}
                    step={control.step}
                    value={draft}
                    disabled={disabled}
                    aria-invalid={problem !== null || blank}
                    aria-describedby={join(
                        describedBy,
                        range === null ? undefined : rangeId,
                        (problem !== null || blank) && errorId
                    )}
                    className="w-32"
                    onChange={(event) => {
                        setDraft(event.target.value)
                    }}
                    onBlur={commit}
                    onKeyDown={onEnter(commit)}
                />
                {control.unit === undefined ? null : (
                    <span className="text-muted-foreground text-sm">
                        {control.unit}
                    </span>
                )}
            </div>
            {range === null ? null : (
                <p id={rangeId} className="text-muted-foreground text-xs">
                    {range}
                </p>
            )}
            {problem !== null ? (
                <Problem id={errorId}>{problem}</Problem>
            ) : blank ? (
                <Problem id={errorId}>
                    Enter a number, or reset to inherited.
                </Problem>
            ) : null}
        </div>
    )
}

// ── duration ─────────────────────────────────────────────────────────────────

function DurationControl({
    control,
    value,
    disabled,
    id,
    describedBy,
    check,
    onCommit,
}: Props<'duration'>) {
    const match =
        typeof value === 'string' ? /^(\d+)([mhd])$/.exec(value) : null
    const saved = typeof value === 'string' ? value : ''
    const [draft, setDraft] = useSyncedDraft(saved, () => ({
        amount: match?.[1] ?? '',
        unit: (match?.[2] ?? control.units[0] ?? 'h') as 'm' | 'h' | 'd',
    }))
    const amount = Number(draft.amount)
    const text = `${draft.amount.trim()}${draft.unit}`
    const filled = draft.amount.trim() !== ''
    const problem = !filled
        ? null
        : !Number.isInteger(amount)
          ? 'Use a whole number.'
          : check(text)
    const range = rangeText(
        control.min,
        control.max,
        1,
        unitWord(draft.unit, 2)
    )
    const errorId = `${id}-problem`
    const rangeId = `${id}-range`

    function commit(next = draft) {
        if (
            disabled ||
            next.amount.trim() === '' ||
            !Number.isInteger(Number(next.amount))
        )
            return
        const joined = `${next.amount.trim()}${next.unit}`
        if (joined === value || check(joined) !== null) return
        onCommit(joined)
    }

    return (
        <div className="space-y-1.5">
            <div className="flex flex-wrap items-center gap-2">
                <TextInput
                    id={id}
                    type="number"
                    inputMode="numeric"
                    min={1}
                    step={1}
                    value={draft.amount}
                    disabled={disabled}
                    aria-invalid={problem !== null}
                    aria-describedby={join(
                        describedBy,
                        rangeId,
                        problem !== null && errorId
                    )}
                    aria-label="Amount"
                    className="w-24"
                    onChange={(event) => {
                        setDraft({ ...draft, amount: event.target.value })
                    }}
                    onBlur={() => {
                        commit()
                    }}
                    onKeyDown={onEnter(commit)}
                />
                <Select
                    aria-label="Unit"
                    value={draft.unit}
                    disabled={disabled}
                    options={control.units.map((unit) => ({
                        value: unit,
                        label: unitWord(unit, 2),
                    }))}
                    onValueChange={(unit) => {
                        const next = { ...draft, unit: unit as 'm' | 'h' | 'd' }
                        setDraft(next)
                        commit(next)
                    }}
                    className="w-32"
                />
            </div>
            <p id={rangeId} className="text-muted-foreground text-xs">
                {range ?? 'Use a whole number.'}
            </p>
            {problem !== null ? (
                <Problem id={errorId}>{problem}</Problem>
            ) : null}
        </div>
    )
}

// ── text ─────────────────────────────────────────────────────────────────────

function TextControl({
    control,
    value,
    disabled,
    id,
    describedBy,
    check,
    onCommit,
}: Props<'text'>) {
    const saved = typeof value === 'string' ? value : ''
    const [draft, setDraft] = useSyncedDraft(saved, () => saved)
    const [blankAt, setBlankAt] = useState<string | null>(null)
    const lower = LOWER_FORMATS.has(control.format)
    const normal = lower ? draft.trim().toLowerCase() : draft.trim()
    const problem = normal === '' ? null : check(normal)
    const blank = blankAt === draft && normal === ''
    const errorId = `${id}-problem`

    function commit() {
        if (disabled) return
        if (normal === '') {
            if (saved !== '') setBlankAt(draft)
            return
        }
        if (problem !== null || normal === saved) return
        onCommit(normal)
    }

    return (
        <div className="space-y-1.5">
            <TextInput
                id={id}
                mono={MONO_FORMATS.has(control.format)}
                value={draft}
                disabled={disabled}
                placeholder={control.placeholder}
                autoCapitalize="none"
                autoCorrect="off"
                spellCheck={false}
                aria-invalid={problem !== null || blank}
                aria-describedby={join(
                    describedBy,
                    (problem !== null || blank) && errorId
                )}
                className="w-full max-w-md"
                onChange={(event) => {
                    setDraft(event.target.value)
                }}
                onBlur={commit}
                onKeyDown={onEnter(commit)}
            />
            {problem !== null ? (
                <Problem id={errorId}>{problem}</Problem>
            ) : blank ? (
                <Problem id={errorId}>
                    Enter a value, or reset to inherited.
                </Problem>
            ) : null}
        </div>
    )
}

// ── map ──────────────────────────────────────────────────────────────────────

interface MapRow {
    id: number
    key: string
    value: string
    /** A field of the row has been left once, so its problems may show. */
    touched: boolean
    /** Added by the person this visit: its name field takes focus. */
    fresh: boolean
}

let rowCounter = 0
const newRow = (key = '', value = '', fresh = false): MapRow => {
    rowCounter += 1
    return { id: rowCounter, key, value, touched: false, fresh }
}

/** A text input that takes focus when its row was just added. */
function FreshTextInput({
    fresh,
    ...props
}: ComponentProps<typeof TextInput> & { readonly fresh: boolean }) {
    const inputRef = useRef<HTMLInputElement>(null)
    useEffect(() => {
        if (fresh) inputRef.current?.focus({ preventScroll: true })
    }, [fresh])
    return <TextInput ref={inputRef} {...props} />
}

function MapControl({
    control,
    spec,
    value,
    disabled,
    id,
    describedBy,
    checkKey,
    onCommit,
}: Props<'map'>) {
    const entries =
        typeof value === 'object' && !Array.isArray(value)
            ? Object.entries(value)
            : []
    const signature = JSON.stringify(
        [...entries].sort((a, b) => a[0].localeCompare(b[0]))
    )
    const [rows, setRows] = useSyncedDraft<MapRow[]>(signature, () =>
        entries.map(([key, text]) => newRow(key, text))
    )
    const secret = control.valueKind === 'secret-ref'

    const isBlank = (row: MapRow) => row.key.trim() === '' && row.value === ''
    const active = rows.filter((row) => !isBlank(row))
    const names = active.map((row) => row.key.trim())

    function valueProblem(text: string): string | null {
        if (secret)
            return /^secret:[\w./-]+$/.test(text)
                ? null
                : 'Refer to a secret, such as secret:stripe/key.'
        return text.length > 4096 ? 'Use at most 4096 characters.' : null
    }

    function problemsOf(row: MapRow): {
        key: string | null
        value: string | null
    } {
        if (isBlank(row)) return { key: null, value: null }
        const name = row.key.trim()
        const key =
            name === ''
                ? 'Enter a name.'
                : (checkKey(name) ??
                  (names.filter((entry) => entry === name).length > 1
                      ? 'Another row already uses this name.'
                      : null))
        return { key, value: valueProblem(row.value) }
    }

    function commit(next: MapRow[]) {
        if (disabled) return
        const live = next.filter((row) => !isBlank(row))
        const clash = live.some(
            (row) =>
                live.filter((other) => other.key.trim() === row.key.trim())
                    .length > 1
        )
        if (
            clash ||
            live.some(
                (row) =>
                    row.key.trim() === '' ||
                    checkKey(row.key.trim()) !== null ||
                    valueProblem(row.value) !== null
            )
        )
            return
        const out: Record<string, string> = {}
        for (const row of live) out[row.key.trim()] = row.value
        const sorted = JSON.stringify(
            Object.entries(out).sort((a, b) => a[0].localeCompare(b[0]))
        )
        if (sorted === signature) return
        onCommit(out)
    }

    function leave(row: MapRow) {
        const next = rows.map((entry) =>
            entry.id === row.id
                ? { ...entry, touched: true, fresh: false }
                : entry
        )
        setRows(next)
        commit(next)
    }

    function edit(row: MapRow, patch: Partial<Pick<MapRow, 'key' | 'value'>>) {
        setRows(
            rows.map((entry) =>
                entry.id === row.id ? { ...entry, ...patch } : entry
            )
        )
    }

    const full = control.max !== undefined && active.length >= control.max

    return (
        <div
            id={id}
            role="group"
            aria-label={spec.label}
            aria-describedby={describedBy}
            className="max-w-2xl min-w-0 space-y-2"
        >
            {rows.length === 0 ? (
                <p className="text-muted-foreground text-sm">No entries yet.</p>
            ) : (
                <div className="space-y-3 sm:space-y-2">
                    <div className="text-muted-foreground hidden grid-cols-[minmax(0,1fr)_minmax(0,1.4fr)_2rem] gap-2 text-xs sm:grid">
                        <span>Name</span>
                        <span>{secret ? 'Secret' : 'Value'}</span>
                        <span />
                    </div>
                    {rows.map((row, index) => {
                        const problems = problemsOf(row)
                        const keyShown =
                            row.touched && problems.key !== null
                                ? problems.key
                                : null
                        const valueShown =
                            row.touched && problems.value !== null
                                ? problems.value
                                : null
                        const keyId = `${id}-key-${String(row.id)}`
                        const valueId = `${id}-value-${String(row.id)}`
                        return (
                            <div
                                key={row.id}
                                className="grid grid-cols-[minmax(0,1fr)_2rem] gap-2 sm:grid-cols-[minmax(0,1fr)_minmax(0,1.4fr)_2rem]"
                            >
                                <FreshTextInput
                                    fresh={row.fresh}
                                    mono
                                    aria-label={`Name, row ${String(index + 1)}`}
                                    aria-invalid={keyShown !== null}
                                    aria-describedby={
                                        keyShown === null
                                            ? undefined
                                            : `${keyId}-problem`
                                    }
                                    placeholder={
                                        control.keyFormat === 'env-var'
                                            ? 'NAME'
                                            : 'name'
                                    }
                                    value={row.key}
                                    disabled={disabled}
                                    autoCapitalize="none"
                                    autoCorrect="off"
                                    spellCheck={false}
                                    onChange={(event) => {
                                        edit(row, { key: event.target.value })
                                    }}
                                    onBlur={() => {
                                        leave(row)
                                    }}
                                    onKeyDown={onEnter(() => {
                                        leave(row)
                                    })}
                                />
                                <Button
                                    variant="quiet"
                                    size="sm"
                                    className="order-2 px-0 sm:order-3"
                                    disabled={disabled}
                                    aria-label={`Remove ${row.key.trim() === '' ? `row ${String(index + 1)}` : row.key.trim()}`}
                                    onClick={() => {
                                        const next = rows.filter(
                                            (entry) => entry.id !== row.id
                                        )
                                        setRows(next)
                                        commit(next)
                                    }}
                                >
                                    <X aria-hidden />
                                </Button>
                                <TextInput
                                    mono
                                    aria-label={`${secret ? 'Secret' : 'Value'}, row ${String(index + 1)}`}
                                    aria-invalid={valueShown !== null}
                                    aria-describedby={
                                        valueShown === null
                                            ? undefined
                                            : `${valueId}-problem`
                                    }
                                    placeholder={
                                        secret ? 'secret:name' : 'value'
                                    }
                                    value={row.value}
                                    disabled={disabled}
                                    autoCapitalize="none"
                                    autoCorrect="off"
                                    spellCheck={false}
                                    className="order-3 col-span-2 sm:order-2 sm:col-span-1"
                                    onChange={(event) => {
                                        edit(row, { value: event.target.value })
                                    }}
                                    onBlur={() => {
                                        leave(row)
                                    }}
                                    onKeyDown={onEnter(() => {
                                        leave(row)
                                    })}
                                />
                                {keyShown === null &&
                                valueShown === null ? null : (
                                    <div className="order-4 col-span-2 space-y-0.5 sm:col-span-3">
                                        {keyShown === null ? null : (
                                            <Problem id={`${keyId}-problem`}>
                                                {keyShown}
                                            </Problem>
                                        )}
                                        {valueShown === null ? null : (
                                            <Problem id={`${valueId}-problem`}>
                                                {valueShown}
                                            </Problem>
                                        )}
                                    </div>
                                )}
                            </div>
                        )
                    })}
                </div>
            )}
            <div className="flex flex-wrap items-center gap-3">
                <Button
                    size="sm"
                    iconStart={<Plus aria-hidden />}
                    disabled={disabled || full}
                    onClick={() => {
                        setRows([...rows, newRow('', '', true)])
                    }}
                >
                    Add entry
                </Button>
                {control.max === undefined ? null : (
                    <span className="text-muted-foreground text-xs">
                        {String(active.length)} of {String(control.max)}
                    </span>
                )}
            </div>
        </div>
    )
}

// ── the dispatcher ───────────────────────────────────────────────────────────

export function ValueControl(props: ControlProps) {
    const control = props.spec.control
    switch (control.type) {
        case 'toggle':
            return <ToggleControl {...props} control={control} />
        case 'select':
            return <SelectControl {...props} control={control} />
        case 'multiselect':
            return <MultiControl {...props} control={control} />
        case 'number':
            return <NumberControl {...props} control={control} />
        case 'duration':
            return <DurationControl {...props} control={control} />
        case 'text':
            return <TextControl {...props} control={control} />
        case 'map':
            return <MapControl {...props} control={control} />
    }
}
