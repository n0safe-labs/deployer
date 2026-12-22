'use client'

import { Check, TriangleAlert } from 'lucide-react'
import {
    useId,
    useRef,
    useState,
    type KeyboardEvent,
    type ReactNode,
    type RefObject,
} from 'react'

import { cn, SegmentedControl, Switch } from '@deployer/ui/dashboard'

import { describeState, type StateFacts } from './describe-state/describe-state'
import { DomainSetup } from './domain-setup'
import { hasScopedValue, nodeName } from './ladder-model'
import { LadderPopover } from './ladder-popover'
import { envScopable } from './lens-model'
import { NarrowingControl } from './narrowing-control'
import { violationsCopy } from './narrowing-copy'
import { describeValue } from './spec-model'
import { RULE_CLASS, StateMarker } from './state-marker'
import { useSettingEditor } from './use-setting-editor'
import { summarise, ValueEditor } from './value-editor'
import { constraintOf } from '../../routing-policy/policy'
import { rowViolationOf } from '../../routing-policy/violations-view'

import type { SchemaEditorContext } from './types'
import type { SettingSpec } from '../../schema/types'

/** Move the keyboard focus to the control that edits a row: open a value, focus a switch or a choice. */
function focusEditor(rowRef: RefObject<HTMLLIElement | null>) {
    const row = rowRef.current
    if (row === null) return
    const value = row.querySelector<HTMLElement>('[data-primary]')
    if (value !== null) {
        value.click()
        return
    }
    const group = row.querySelector<HTMLElement>('[data-primary-group]')
    const target = group?.querySelector<HTMLElement>(
        '[role="switch"], [role="radio"][data-state="checked"], [role="radio"]'
    )
    target?.focus()
}

/**
 * One setting as one line that never expands: label and hint, the state of the value (a glyph, a
 * 2px rule at the edge and a word), the control, and a button for the inheritance ladder. A switch
 * or a short choice is the control itself; anything else is a value button that opens its editor.
 *
 * Keys when the row itself has focus: j/k or arrows move, Enter or e edits, i opens the ladder, r
 * resets, l locks for everything below (groups). Saving happens as you commit; the Undo toast comes
 * from `apply`.
 */
export function SettingLine({
    ctx,
    spec,
    active,
    onActivate,
    crumb,
}: {
    ctx: SchemaEditorContext
    spec: SettingSpec
    active: boolean
    onActivate: () => void
    crumb?: string | undefined
}) {
    const uid = useId()
    const rowRef = useRef<HTMLLIElement>(null)
    const [ladderOpen, setLadderOpen] = useState(false)
    const edit = () => {
        focusEditor(rowRef)
    }

    // Under a lens a setting that cannot differ by environment shows the everywhere value, read-only.
    const frozen = ctx.lensName !== null && !envScopable(spec)
    const rowCtx: SchemaEditorContext = frozen
        ? { ...ctx, readOnly: true, scope: null, lens: null }
        : ctx
    const editor = useSettingEditor(rowCtx, spec, rowCtx.scope)
    const { state, nodeId, schemaCtx, isGroup } = ctx
    const lastDomainKey = ctx.specs
        .filter((entry) => entry.section === 'domains')
        .at(-1)?.key
    const resolved = editor.resolved
    const ownLayer = resolved?.layers.find((layer) => layer.nodeId === nodeId)
    const text = (value: Parameters<typeof describeValue>[1]) =>
        summarise(spec, value, schemaCtx, editor.options)

    const lockedBy =
        resolved !== null && resolved.locked && resolved.enforcedBy !== null
            ? nodeName(state, resolved.enforcedBy)
            : null
    const availability = editor.availability
    const rowViolation = rowViolationOf(
        state,
        schemaCtx,
        ctx.specs,
        nodeId,
        spec.key
    )
    const parentConstraint = constraintOf(
        state,
        nodeId,
        spec.key,
        rowCtx.scope,
        false
    )
    const narrowedByNames = [
        ...new Set(
            parentConstraint.steps.map((step) => nodeName(state, step.nodeId))
        ),
    ]
    const facts: StateFacts = {
        setHere: ownLayer !== undefined,
        enforcedHere: ownLayer?.enforced === true,
        lockedBy,
        from:
            resolved !== null && resolved.fromNodeId !== nodeId
                ? nodeName(state, resolved.fromNodeId)
                : null,
        hasValue: resolved !== null,
        hasDefault: spec.default !== undefined,
        adds:
            spec.mode === 'merge' && resolved !== null
                ? resolved.layers
                      .filter((layer) => layer.nodeId !== nodeId)
                      .map((layer) => ({
                          from: nodeName(state, layer.nodeId),
                          text: text(layer.value),
                      }))
                : null,
        ownText: ownLayer === undefined ? null : text(ownLayer.value),
        lens: frozen ? null : ctx.lensName,
        lensScoped: ownLayer !== undefined && ownLayer.envKind !== null,
        reason: frozen
            ? 'Same in every environment.'
            : availability.state === 'disabled' && lockedBy === null
              ? availability.reason
              : null,
        isGroup,
        narrowedBy:
            narrowedByNames.length === 0 ? null : narrowedByNames.join(', '),
        violation: rowViolation === null ? null : rowViolation.message,
    }
    const described = describeState(facts)
    const hintId = `${uid}-hint`
    const stateId = `${uid}-state`
    const unavailable = editor.disabled && described.kind !== 'locked-above'

    function moveFocus(step: number) {
        const items = Array.from(
            rowRef.current?.parentElement?.querySelectorAll<HTMLElement>(
                ':scope > [data-setting-row]'
            ) ?? []
        )
        const index =
            rowRef.current === null ? -1 : items.indexOf(rowRef.current)
        items[Math.max(0, Math.min(items.length - 1, index + step))]?.focus()
    }

    function onKeyDown(event: KeyboardEvent<HTMLLIElement>) {
        // Only the row itself: keys typed inside a control or an editor are theirs.
        if (
            event.target !== event.currentTarget ||
            event.metaKey ||
            event.ctrlKey ||
            event.altKey
        )
            return
        switch (event.key) {
            case 'j':
            case 'ArrowDown':
                moveFocus(1)
                break
            case 'k':
            case 'ArrowUp':
                moveFocus(-1)
                break
            case 'Home':
                moveFocus(-Infinity)
                break
            case 'End':
                moveFocus(Infinity)
                break
            case 'Enter':
            case 'e':
                edit()
                break
            case 'i':
                setLadderOpen(true)
                break
            case 'r':
                if (editor.own !== undefined && !editor.disabled) editor.reset()
                break
            case 'l':
                if (
                    isGroup &&
                    !editor.disabled &&
                    (editor.own !== undefined || editor.base !== undefined)
                )
                    editor.requestLock(editor.own?.enforced !== true)
                break
            default:
                return
        }
        event.preventDefault()
    }

    const control = spec.control
    const current = editor.resolved?.value ?? spec.default
    let inline: ReactNode
    if (control.type === 'toggle') {
        inline = (
            <div data-primary-group="" className="flex items-center gap-2">
                <Switch
                    aria-label={spec.label}
                    aria-describedby={`${hintId} ${stateId}`}
                    checked={current === true}
                    disabled={editor.disabled}
                    onCheckedChange={(checked) => {
                        editor.commit(checked)
                    }}
                />
                <span
                    className={cn(
                        'min-w-16 text-sm',
                        current === undefined && 'text-muted-foreground'
                    )}
                >
                    {current === undefined
                        ? 'Not set'
                        : describeValue(
                              spec,
                              current,
                              schemaCtx,
                              editor.options
                          )}
                </span>
            </div>
        )
    } else if (
        control.type === 'select' &&
        control.source.kind === 'static' &&
        editor.options.length >= 2 &&
        editor.options.length <= 4 &&
        editor.options.every((option) => !option.disabled) &&
        (current === undefined ||
            (typeof current === 'string' &&
                editor.options.some((option) => option.value === current)))
    ) {
        inline = (
            <div data-primary-group="" className="max-w-full">
                <SegmentedControl
                    aria-label={spec.label}
                    size="sm"
                    value={typeof current === 'string' ? current : ''}
                    onValueChange={(next) => {
                        editor.commit(next)
                    }}
                    options={editor.options.map((option) => ({
                        value: option.value,
                        label: option.label,
                        disabled: editor.disabled,
                    }))}
                />
            </div>
        )
    } else {
        inline = (
            <ValueEditor
                spec={spec}
                editor={editor}
                schemaCtx={schemaCtx}
                scopeText={
                    ctx.lensName === null
                        ? 'Everywhere'
                        : `Only for ${ctx.lensName}`
                }
            />
        )
    }

    return (
        <li
            ref={rowRef}
            id={`row-${spec.key}`}
            data-setting-row=""
            data-setting-key={spec.key}
            tabIndex={active ? 0 : -1}
            aria-label={`${spec.label}. ${described.announce}`}
            onFocus={(event) => {
                if (event.target === event.currentTarget) onActivate()
            }}
            onKeyDown={onKeyDown}
            className={cn(
                'border-l-2 px-4 py-3 scroll-mt-24 focus-visible:-outline-offset-2',
                RULE_CLASS[described.rule],
                unavailable && 'bg-muted/40'
            )}
        >
            <div className="grid gap-x-4 gap-y-2 sm:min-h-[3.75rem] sm:grid-cols-[minmax(0,1fr)_auto] sm:items-center">
                <div className="min-w-0 space-y-0.5">
                    <p className="text-sm leading-5 font-medium">
                        {spec.label}
                        {crumb === undefined ? null : (
                            <span className="text-muted-foreground font-normal">
                                {' '}
                                · {crumb}
                            </span>
                        )}
                    </p>
                    <p
                        id={hintId}
                        title={spec.hint}
                        className="text-muted-foreground text-xs leading-4 sm:truncate"
                    >
                        {spec.hint}
                    </p>
                    <p
                        id={stateId}
                        className="flex min-w-0 items-center gap-x-2 text-xs leading-4"
                    >
                        {editor.error === null ? (
                            <>
                                <StateMarker state={described} />
                                {described.detail === null ? null : (
                                    <span
                                        title={described.detail}
                                        className="text-muted-foreground min-w-0 sm:truncate"
                                    >
                                        {described.detail}
                                    </span>
                                )}
                            </>
                        ) : (
                            <span
                                role="alert"
                                className="text-fault inline-flex items-center gap-1.5"
                            >
                                <TriangleAlert
                                    aria-hidden
                                    className="size-3.5 shrink-0"
                                />
                                {editor.error}
                            </span>
                        )}
                        <span
                            aria-live="polite"
                            className={cn(
                                'text-live inline-flex shrink-0 items-center gap-1 font-medium transition-opacity duration-300 motion-reduce:transition-none',
                                editor.saved ? 'opacity-100' : 'opacity-0'
                            )}
                        >
                            {editor.saved ? (
                                <>
                                    <Check aria-hidden className="size-3.5" />
                                    Saved
                                </>
                            ) : null}
                        </span>
                    </p>
                </div>
                <div className="flex w-full items-center gap-2 sm:w-auto sm:justify-end">
                    <div className="min-w-0 flex-1 sm:flex-none">{inline}</div>
                    <NarrowingControl ctx={rowCtx} spec={spec} />
                    <LadderPopover
                        ctx={rowCtx}
                        spec={spec}
                        editor={editor}
                        described={described}
                        open={ladderOpen}
                        onOpenChange={setLadderOpen}
                        onEdit={edit}
                        hasScoped={
                            envScopable(spec) &&
                            hasScopedValue(state, nodeId, spec.key)
                        }
                    />
                </div>
            </div>
            {rowViolation === null ? null : (
                <p role="alert" className="text-fault mt-2 text-xs">
                    {violationsCopy.rowText(rowViolation.message)}
                </p>
            )}
            {editor.confirmNode}
            {spec.key === lastDomainKey &&
            crumb === undefined &&
            ctx.isGroup ? (
                <DomainSetup ctx={ctx} />
            ) : null}
        </li>
    )
}

/**
 * A list of setting lines with one tab stop: the row that last had focus. Tab leaves the list; the
 * arrows and j/k move between rows (handled by the row).
 */
export function SettingList({
    ctx,
    items,
    label,
    activeKey,
    onActiveChange,
}: {
    ctx: SchemaEditorContext
    items: readonly { spec: SettingSpec; crumb?: string | undefined }[]
    label: string
    activeKey: string | null
    onActiveChange: (key: string) => void
}) {
    const firstKey = items[0]?.spec.key ?? null
    const active =
        activeKey !== null && items.some((item) => item.spec.key === activeKey)
            ? activeKey
            : firstKey
    return (
        <ul
            aria-label={label}
            className="border-border bg-card divide-border divide-y overflow-hidden rounded-lg border"
        >
            {items.map(({ spec, crumb }) => (
                <SettingLine
                    key={spec.key}
                    ctx={ctx}
                    spec={spec}
                    crumb={crumb}
                    active={spec.key === active}
                    onActivate={() => {
                        onActiveChange(spec.key)
                    }}
                />
            ))}
        </ul>
    )
}
