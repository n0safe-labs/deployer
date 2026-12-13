'use client'

import { Check, ChevronDown, Plus } from 'lucide-react'
import { useMemo, useRef, useState, type KeyboardEvent } from 'react'

import {
    Button,
    cn,
    InlineAlert,
    Popover,
    PopoverContent,
    PopoverTrigger,
    SearchInput,
    StatusMark,
} from '@deployer/ui/dashboard'

import { exposureLabel } from '../../network/exposure'
import {
    describeChange,
    describeImpact,
    describePolicy,
    type PolicyDraft,
    type PolicyShape,
    policyImpact,
    policyProblem,
    redundantPolicy,
} from '../../network/network'
import { pathOfNode, servicesBelow } from '../../core/path'
import { addPolicy } from '../../core/state'
import { useTree } from '../../core/store'

export interface PickOption {
    /** Must not be empty: the empty value is reserved for the "any" choice. */
    value: string
    label: string
    /** A second line: a path, an exposure. */
    secondary?: string
}

/**
 * A strict choice that reads inside a sentence: a quiet button showing the current choice, which
 * opens a short list (with search when the list is long). `anyLabel` adds the empty choice, worded
 * the way the sentence needs it ("any service"); without it the choice is required.
 */
export function InlinePicker({
    value,
    onValueChange,
    options,
    label,
    anyLabel,
    placeholder = 'choose one',
    disabled = false,
    className,
}: {
    value: string
    onValueChange: (value: string) => void
    options: readonly PickOption[]
    /** What the control is, for screen readers and the list: "Calling service". */
    label: string
    anyLabel?: string
    /** Shown only when the choice is required and nothing is chosen yet. */
    placeholder?: string
    disabled?: boolean
    className?: string
}) {
    const [open, setOpen] = useState(false)
    const [query, setQuery] = useState('')
    const listRef = useRef<HTMLDivElement>(null)
    const selected = options.find((option) => option.value === value)
    const shown =
        selected?.label ??
        (value === '' && anyLabel !== undefined ? anyLabel : placeholder)
    const searchable = options.length > 6
    const needle = query.trim().toLowerCase()
    const visible =
        needle === ''
            ? options
            : options.filter((option) =>
                  `${option.label} ${option.secondary ?? ''}`
                      .toLowerCase()
                      .includes(needle)
              )
    const showAny = anyLabel !== undefined && needle === ''

    function pick(next: string) {
        onValueChange(next)
        setOpen(false)
        setQuery('')
    }

    function move(event: KeyboardEvent<HTMLDivElement>) {
        if (event.key !== 'ArrowDown' && event.key !== 'ArrowUp') return
        const items = Array.from(
            listRef.current?.querySelectorAll<HTMLButtonElement>(
                '[role="option"]'
            ) ?? []
        )
        if (items.length === 0) return
        event.preventDefault()
        const index = items.findIndex((item) => item === document.activeElement)
        const next =
            event.key === 'ArrowDown'
                ? Math.min(index + 1, items.length - 1)
                : Math.max(index - 1, 0)
        items[next]?.focus()
    }

    const rowClass =
        'hover:bg-muted focus-visible:bg-muted flex w-full items-start gap-2 rounded-md px-2 py-1.5 text-left text-sm'

    return (
        <Popover
            open={open}
            onOpenChange={(next) => {
                setOpen(next)
                if (!next) setQuery('')
            }}
        >
            <PopoverTrigger asChild>
                <button
                    type="button"
                    disabled={disabled}
                    aria-label={`${label}: ${shown}`}
                    className={cn(
                        'border-border bg-card hover:bg-muted inline-flex h-8 max-w-full items-center gap-1.5 rounded-md border px-2 text-sm font-medium disabled:cursor-not-allowed disabled:opacity-60',
                        className
                    )}
                >
                    <span className="min-w-0 truncate">{shown}</span>
                    <ChevronDown
                        aria-hidden
                        className="text-muted-foreground size-4 shrink-0"
                    />
                </button>
            </PopoverTrigger>
            <PopoverContent className="w-80 space-y-2 p-2" aria-label={label}>
                {searchable ? (
                    <SearchInput
                        aria-label={`Search ${label.toLowerCase()}`}
                        placeholder="Search"
                        value={query}
                        onValueChange={setQuery}
                        onKeyDown={(event) => {
                            if (event.key === 'Enter') {
                                event.preventDefault()
                                const first = visible[0]
                                if (first !== undefined) pick(first.value)
                            }
                        }}
                    />
                ) : null}
                <div
                    ref={listRef}
                    role="listbox"
                    aria-label={label}
                    onKeyDown={move}
                    className="max-h-64 space-y-0.5 overflow-y-auto"
                >
                    {showAny ? (
                        <button
                            type="button"
                            role="option"
                            aria-selected={value === ''}
                            className={rowClass}
                            onClick={() => {
                                pick('')
                            }}
                        >
                            <span className="mt-0.5 grid size-4 shrink-0 place-items-center">
                                {value === '' ? (
                                    <Check aria-hidden className="size-4" />
                                ) : null}
                            </span>
                            <span className="min-w-0 truncate">{anyLabel}</span>
                        </button>
                    ) : null}
                    {visible.map((option) => (
                        <button
                            key={option.value}
                            type="button"
                            role="option"
                            aria-selected={option.value === value}
                            className={rowClass}
                            onClick={() => {
                                pick(option.value)
                            }}
                        >
                            <span className="mt-0.5 grid size-4 shrink-0 place-items-center">
                                {option.value === value ? (
                                    <Check aria-hidden className="size-4" />
                                ) : null}
                            </span>
                            <span className="min-w-0">
                                <span className="block truncate">
                                    {option.label}
                                </span>
                                {option.secondary === undefined ? null : (
                                    <span className="text-muted-foreground block truncate text-xs">
                                        {option.secondary}
                                    </span>
                                )}
                            </span>
                        </button>
                    ))}
                    {visible.length === 0 ? (
                        <p className="text-muted-foreground px-2 py-1.5 text-sm">{`Nothing matches “${query.trim()}”.`}</p>
                    ) : null}
                </div>
            </PopoverContent>
        </Popover>
    )
}

const EFFECTS: readonly PickOption[] = [
    {
        value: 'deny',
        label: 'Deny',
        secondary: 'Blocks the call, whatever else allows it',
    },
    {
        value: 'allow',
        label: 'Allow',
        secondary: 'Lets the call through when exposure reaches the caller',
    },
]

const REDUNDANCY_TITLE = {
    duplicate: 'Already added',
    covered: 'Already covered',
    shadowed: 'Never applies',
    'no-effect': 'No effect today',
} as const

/**
 * Writes one rule as a sentence: `[Deny] calls from [any service] to [any service] on [any port]`.
 * Under it the rule is read back in plain words with what it would change among the connections the
 * tree already knows, before anything is saved.
 */
export function PolicyBuilder({
    groupId,
    initial,
    onAdded,
    id,
}: {
    groupId: string
    /** Start from a pair, e.g. from a cell of the reach grid. */
    initial?: Partial<PolicyShape>
    onAdded?: () => void
    id?: string
}) {
    const { state, apply } = useTree()
    const [effect, setEffect] = useState<'allow' | 'deny'>(
        initial?.effect ?? 'deny'
    )
    const [from, setFrom] = useState(initial?.fromServiceId ?? '')
    const [to, setTo] = useState(initial?.toServiceId ?? '')
    const [port, setPort] = useState(
        initial?.port === undefined || initial.port === null
            ? ''
            : String(initial.port)
    )

    const draft = useMemo<PolicyDraft>(
        () => ({
            groupId,
            effect,
            fromServiceId: from === '' ? null : from,
            toServiceId: to === '' ? null : to,
            port: port === '' ? null : Number(port),
        }),
        [groupId, effect, from, to, port]
    )

    const callers = useMemo<PickOption[]>(
        () =>
            state.services
                .map((service) => ({
                    value: service.id,
                    label: service.name,
                    secondary: pathOfNode(state, service.id),
                }))
                .sort((a, b) => a.secondary.localeCompare(b.secondary)),
        [state]
    )
    const targets = useMemo<PickOption[]>(
        () =>
            servicesBelow(state, groupId)
                .map((service) => ({
                    value: service.id,
                    label: service.name,
                    secondary: pathOfNode(state, service.id),
                }))
                .sort((a, b) => a.secondary.localeCompare(b.secondary)),
        [state, groupId]
    )
    const portOptions = useMemo<PickOption[]>(() => {
        if (to === '') return []
        const seen = new Set<number>()
        const out: PickOption[] = []
        for (const entry of state.ports) {
            if (entry.serviceId !== to || seen.has(entry.number)) continue
            seen.add(entry.number)
            out.push({
                value: String(entry.number),
                label: `${entry.name} · ${String(entry.number)}`,
                secondary: `Reaches ${exposureLabel(state, entry.exposure).toLowerCase()}`,
            })
        }
        return out
    }, [state, to])

    const problem = useMemo(() => policyProblem(state, draft), [state, draft])
    const redundancy = useMemo(
        () => (problem === null ? redundantPolicy(state, draft) : null),
        [state, draft, problem]
    )
    const impact = useMemo(
        () => (problem === null ? policyImpact(state, draft) : null),
        [state, draft, problem]
    )
    const sentence = describePolicy(state, draft)
    const blocked =
        problem ??
        (redundancy?.kind === 'duplicate' ? redundancy.message : null)
    const changes = impact === null ? [] : [...impact.denied, ...impact.allowed]
    const reasonId = `${id ?? 'policy-builder'}-reason`

    function submit() {
        if (blocked !== null) return
        apply((current) => addPolicy(current, draft), `Added rule: ${sentence}`)
        setFrom('')
        setTo('')
        setPort('')
        onAdded?.()
    }

    return (
        <form
            id={id}
            className="space-y-4"
            onSubmit={(event) => {
                event.preventDefault()
                submit()
            }}
        >
            <div
                role="group"
                aria-label="New rule"
                className="flex flex-wrap items-center gap-x-2 gap-y-2 text-sm"
            >
                <InlinePicker
                    label="Effect"
                    value={effect}
                    options={EFFECTS}
                    onValueChange={(next) => {
                        setEffect(next === 'allow' ? 'allow' : 'deny')
                    }}
                />
                <span>calls from</span>
                <InlinePicker
                    label="Calling service"
                    value={from}
                    options={callers}
                    anyLabel="any service"
                    onValueChange={setFrom}
                />
                <span>to</span>
                <InlinePicker
                    label="Target service"
                    value={to}
                    options={targets}
                    anyLabel="any service"
                    onValueChange={(next) => {
                        setTo(next)
                        setPort('')
                    }}
                />
                <span>on</span>
                <InlinePicker
                    label="Port"
                    value={port}
                    options={portOptions}
                    anyLabel="any port"
                    disabled={to === ''}
                    onValueChange={setPort}
                />
            </div>

            <div
                aria-live="polite"
                className="border-border bg-muted/40 space-y-2 rounded-lg border p-3 text-sm"
            >
                <p className="font-medium">{`${sentence}.`}</p>
                {impact === null ? null : (
                    <ul className="space-y-1">
                        {describeImpact(state, impact).map((line) => (
                            <li key={line}>{line}</li>
                        ))}
                    </ul>
                )}
                {changes.length > 1 ? (
                    <ul className="border-border space-y-1 border-t pt-2">
                        {changes.slice(0, 6).map((change) => (
                            <li
                                key={`${change.consumerId}:${change.portId}`}
                                className="flex flex-wrap items-center gap-x-2"
                            >
                                <StatusMark
                                    tone={change.after ? 'live' : 'fault'}
                                    word={change.after ? 'Allowed' : 'Denied'}
                                />
                                <span>{describeChange(state, change)}</span>
                            </li>
                        ))}
                        {changes.length > 6 ? (
                            <li className="text-muted-foreground">{`and ${String(changes.length - 6)} more`}</li>
                        ) : null}
                    </ul>
                ) : null}
            </div>

            {redundancy === null ? null : (
                <InlineAlert
                    tone="warn"
                    title={REDUNDANCY_TITLE[redundancy.kind]}
                >
                    {redundancy.message}
                </InlineAlert>
            )}

            <div className="flex flex-wrap items-center gap-3">
                <Button
                    type="submit"
                    variant="primary"
                    iconStart={<Plus aria-hidden />}
                    disabled={blocked !== null}
                    aria-describedby={blocked === null ? undefined : reasonId}
                >
                    Add rule
                </Button>
                {blocked === null ? null : (
                    <p id={reasonId} className="text-muted-foreground text-sm">
                        {blocked}
                    </p>
                )}
            </div>
        </form>
    )
}
