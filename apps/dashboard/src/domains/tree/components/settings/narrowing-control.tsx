'use client'

import { Filter } from 'lucide-react'
import { useState } from 'react'

import {
    Button,
    Checkbox,
    Popover,
    PopoverContent,
    PopoverTrigger,
    TextInput,
} from '@deployer/ui/dashboard'

import {
    allowText,
    narrowingChoicesFor,
    ownAllowOf,
    rangeAllowFor,
} from '../../routing-policy/policy'
import { allowProblem, clearAllow, setAllow } from '../../core/state'

import { narrowingCopy } from './narrowing-copy'

import type { SchemaEditorContext } from './types'
import type { Allow } from '../../core/types'
import type { SettingSpec } from '../../schema/types'

function numberOrUndefined(text: string): number | undefined {
    if (text.trim() === '') return undefined
    return Number(text)
}

function boundText(value: number | undefined): string {
    return value === undefined ? '' : String(value)
}

/**
 * Per-row narrowing control: the options the levels above still allow (disabled ones name the
 * limiting group), writing `allow` through the same state mutators the tree save wires.
 */
export function NarrowingControl({
    ctx,
    spec,
}: {
    ctx: SchemaEditorContext
    spec: SettingSpec
}) {
    const control = spec.control
    const kind =
        control.type === 'select' || control.type === 'multiselect'
            ? ('values' as const)
            : control.type === 'number' || control.type === 'duration'
              ? ('range' as const)
              : null
    const [open, setOpen] = useState(false)
    const choices =
        kind === 'values'
            ? narrowingChoicesFor(
                  ctx.state,
                  ctx.nodeId,
                  spec,
                  ctx.schemaCtx,
                  ctx.scope
              )
            : []
    const own = ownAllowOf(ctx.state, ctx.nodeId, spec.key, ctx.scope)
    const rangeInfo =
        kind === 'range'
            ? rangeAllowFor(ctx.state, ctx.nodeId, spec.key, ctx.scope)
            : null
    const [selected, setSelected] = useState<string[]>(() =>
        own?.kind === 'values'
            ? [...own.values]
            : choices
                  .filter((choice) => choice.available)
                  .map((choice) => choice.value)
    )
    const [minText, setMinText] = useState(() =>
        boundText(own?.kind === 'range' ? own.min : rangeInfo?.parent?.min)
    )
    const [maxText, setMaxText] = useState(() =>
        boundText(own?.kind === 'range' ? own.max : rangeInfo?.parent?.max)
    )

    if (
        !ctx.isGroup ||
        kind === null ||
        spec.narrowable === false ||
        (kind === 'range' && rangeInfo?.valuesLimited === true)
    )
        return null

    const ownAtOpen =
        kind === 'values'
            ? ownAllowOf(ctx.state, ctx.nodeId, spec.key, ctx.scope)
            : own
    const seedValues = (): string[] =>
        ownAtOpen?.kind === 'values'
            ? [...ownAtOpen.values]
            : choices
                  .filter((choice) => choice.available)
                  .map((choice) => choice.value)
    const seedRange = (): { min: string; max: string } => ({
        min: boundText(
            ownAtOpen?.kind === 'range' ? ownAtOpen.min : rangeInfo?.parent?.min
        ),
        max: boundText(
            ownAtOpen?.kind === 'range' ? ownAtOpen.max : rangeInfo?.parent?.max
        ),
    })

    const draftAllow: Allow =
        kind === 'values'
            ? {
                  kind: 'values',
                  values: choices
                      .filter((choice) => selected.includes(choice.value))
                      .map((choice) => choice.value),
              }
            : {
                  kind: 'range',
                  min: numberOrUndefined(minText),
                  max: numberOrUndefined(maxText),
              }
    const problem = allowProblem(
        ctx.state,
        ctx.nodeId,
        spec.key,
        draftAllow,
        ctx.schemaCtx,
        ctx.scope
    )
    const canSave = problem === null && !ctx.readOnly
    const limiting = rangeInfo?.limitedBy[0]?.groupName ?? null
    const activeText =
        own === null || own === undefined ? null : allowText(own, spec)

    const save = () => {
        if (!canSave) return
        ctx.apply(
            (current) =>
                setAllow(
                    current,
                    ctx.nodeId,
                    spec.key,
                    draftAllow,
                    ctx.scope,
                    ctx.schemaCtx
                ),
            narrowingCopy.limitSavedLabel(spec.label)
        )
        setOpen(false)
    }

    const clear = () => {
        if (ctx.readOnly) return
        ctx.apply(
            (current) => clearAllow(current, ctx.nodeId, spec.key, ctx.scope),
            narrowingCopy.limitClearedLabel(spec.label)
        )
        setOpen(false)
    }

    return (
        <Popover
            open={open}
            onOpenChange={(next) => {
                if (next) {
                    setSelected(seedValues())
                    const range = seedRange()
                    setMinText(range.min)
                    setMaxText(range.max)
                }
                setOpen(next)
            }}
        >
            <PopoverTrigger asChild>
                <Button
                    size="sm"
                    variant="quiet"
                    aria-label={narrowingCopy.triggerAria(spec.label)}
                    disabled={ctx.readOnly}
                >
                    <Filter aria-hidden className="size-3.5" />
                    {activeText === null
                        ? narrowingCopy.trigger
                        : narrowingCopy.triggerActive}
                </Button>
            </PopoverTrigger>
            <PopoverContent
                align="end"
                aria-label={narrowingCopy.title(spec.label)}
                className="w-[min(24rem,calc(100vw-1rem))] space-y-3"
            >
                <p className="text-sm font-medium">
                    {narrowingCopy.title(spec.label)}
                </p>
                <p className="text-muted-foreground text-xs">
                    {narrowingCopy.description}
                </p>
                {activeText === null ? (
                    <p className="text-muted-foreground text-xs">
                        {narrowingCopy.noLimit}
                    </p>
                ) : (
                    <p className="text-xs">
                        {narrowingCopy.ownLimit}{' '}
                        <span className="font-mono">{activeText}</span>
                    </p>
                )}
                {limiting === null ? null : (
                    <p className="text-muted-foreground text-xs">
                        {narrowingCopy.inheritedLimit(limiting)}
                    </p>
                )}
                {kind === 'values' ? (
                    <div className="max-h-64 space-y-2 overflow-y-auto">
                        <p className="text-muted-foreground text-xs">
                            {narrowingCopy.unavailableLegend}
                        </p>
                        {choices.map((choice) => {
                            const checked = selected.includes(choice.value)
                            return (
                                <Checkbox
                                    key={choice.value}
                                    checked={checked}
                                    disabled={!choice.available || ctx.readOnly}
                                    label={choice.label}
                                    description={
                                        choice.available
                                            ? choice.hint
                                            : (choice.reason ??
                                              narrowCopyFallback())
                                    }
                                    onCheckedChange={(on) => {
                                        setSelected((current) =>
                                            on
                                                ? [...current, choice.value]
                                                : current.filter(
                                                      (entry) =>
                                                          entry !== choice.value
                                                  )
                                        )
                                    }}
                                />
                            )
                        })}
                    </div>
                ) : (
                    <div className="space-y-2">
                        <p className="text-muted-foreground text-xs">
                            {narrowingCopy.rangeHint}
                        </p>
                        <label className="block text-xs">
                            {narrowingCopy.rangeMin}
                            <TextInput
                                type="number"
                                inputMode="decimal"
                                value={minText}
                                disabled={ctx.readOnly}
                                onChange={(event) => {
                                    setMinText(event.target.value)
                                }}
                            />
                        </label>
                        <label className="block text-xs">
                            {narrowingCopy.rangeMax}
                            <TextInput
                                type="number"
                                inputMode="decimal"
                                value={maxText}
                                disabled={ctx.readOnly}
                                onChange={(event) => {
                                    setMaxText(event.target.value)
                                }}
                            />
                        </label>
                    </div>
                )}
                {problem === null ? null : (
                    <p role="alert" className="text-fault text-xs">
                        {problem}
                    </p>
                )}
                <div className="flex flex-wrap justify-end gap-2">
                    {own === null || own === undefined ? null : (
                        <Button
                            size="sm"
                            variant="quiet"
                            disabled={ctx.readOnly}
                            onClick={clear}
                        >
                            {narrowingCopy.clear}
                        </Button>
                    )}
                    <Button
                        size="sm"
                        variant="secondary"
                        onClick={() => {
                            setOpen(false)
                        }}
                    >
                        {narrowingCopy.cancel}
                    </Button>
                    <Button size="sm" disabled={!canSave} onClick={save}>
                        {narrowingCopy.save}
                    </Button>
                </div>
            </PopoverContent>
        </Popover>
    )
}

function narrowCopyFallback(): string {
    return narrowingCopy.unavailableLegend
}
