'use client'

import { ChevronRight, ChevronsUpDown } from 'lucide-react'
import { useId, useState } from 'react'

import {
    Button,
    cn,
    Popover,
    PopoverClose,
    PopoverContent,
    PopoverTrigger,
    Sheet,
    SheetContent,
} from '@deployer/ui/dashboard'

import { describeValue, short } from './spec-model'
import { ValueControl } from './value-control'

import type { SettingEditor } from './use-setting-editor'
import type {
    ResolvedOption,
    SchemaContext,
    SettingSpec,
} from '../../schema/types'
import type { SettingValue } from '../../core/types'

/** Lists with many choices and maps are edited in a side sheet; everything else in a small popover. */
export function usesSheet(spec: SettingSpec, optionCount: number): boolean {
    const control = spec.control
    return (
        control.type === 'map' ||
        (control.type === 'multiselect' && optionCount > 8)
    )
}

/** A value as it reads on a button: the words, or a count for a long list or a map. */
export function summarise(
    spec: SettingSpec,
    value: SettingValue | undefined,
    ctx: SchemaContext,
    options: readonly ResolvedOption[]
): string {
    if (value === undefined) return 'Not set'
    const control = spec.control
    if (
        control.type === 'map' &&
        typeof value === 'object' &&
        !Array.isArray(value)
    ) {
        const count = Object.keys(value).length
        return count === 0
            ? 'None'
            : `${String(count)} ${count === 1 ? 'entry' : 'entries'}`
    }
    if (
        control.type === 'multiselect' &&
        Array.isArray(value) &&
        value.length > 2
    )
        return `${String(value.length)} chosen`
    return short(describeValue(spec, value, ctx, options), 36)
}

/** The value in effect for the editor's scope, as one short phrase. */
export function shownText(
    spec: SettingSpec,
    editor: SettingEditor,
    ctx: SchemaContext
): string {
    return summarise(
        spec,
        editor.resolved?.value ?? spec.default,
        ctx,
        editor.options
    )
}

const TRIGGER =
    'border-input bg-card hover:bg-muted inline-flex min-h-11 w-full max-w-full items-center justify-between gap-2 rounded-lg border px-3 text-left text-sm sm:min-h-8 sm:w-auto sm:min-w-32 disabled:cursor-not-allowed disabled:opacity-60'

/**
 * The value of one setting as a button that opens its editor: a popover for a single value, a side
 * sheet for a long list or a map. Changes save as they are made (the controls commit themselves);
 * "Done" only closes. Where a setting cannot be changed the value is plain text.
 */
export function ValueEditor({
    spec,
    editor,
    schemaCtx,
    scopeText,
    className,
}: {
    spec: SettingSpec
    editor: SettingEditor
    schemaCtx: SchemaContext
    scopeText?: string
    className?: string
}) {
    const [open, setOpen] = useState(false)
    const uid = useId()
    const text = shownText(spec, editor, schemaCtx)
    const mono = spec.control.type === 'text' || spec.control.type === 'map'
    const sheet = usesSheet(spec, editor.options.length)
    const keepOpen =
        spec.control.type === 'multiselect' || spec.control.type === 'map'
    const muted = (editor.resolved?.value ?? spec.default) === undefined

    if (editor.disabled) {
        return (
            <span
                data-value
                className={cn(
                    'inline-flex min-h-8 max-w-full items-center text-sm opacity-70',
                    mono && 'font-mono text-[13px]',
                    muted && 'text-muted-foreground',
                    className
                )}
            >
                <span className="sr-only">Value: </span>
                <span className="truncate">{text}</span>
            </span>
        )
    }

    const controls = (
        <>
            <ValueControl
                {...editor.controlProps}
                id={`${uid}-control`}
                onCommit={(value) => {
                    const accepted = editor.commit(value)
                    if (accepted && !keepOpen) setOpen(false)
                }}
            />
            {editor.error === null ? null : (
                <p role="alert" className="text-fault text-sm">
                    {editor.error}
                </p>
            )}
        </>
    )

    const label = `${spec.label}: ${text}`
    const body = (
        <>
            <span
                className={cn(
                    'min-w-0 truncate',
                    mono && 'font-mono text-[13px]',
                    muted && 'text-muted-foreground'
                )}
            >
                {text}
            </span>
            {sheet ? (
                <ChevronRight
                    aria-hidden
                    className="text-muted-foreground size-4 shrink-0"
                />
            ) : (
                <ChevronsUpDown
                    aria-hidden
                    className="text-muted-foreground size-4 shrink-0"
                />
            )}
        </>
    )

    if (sheet) {
        return (
            <>
                <button
                    type="button"
                    data-primary=""
                    aria-label={label}
                    aria-haspopup="dialog"
                    aria-expanded={open}
                    className={cn(TRIGGER, className)}
                    onClick={() => {
                        setOpen(true)
                    }}
                >
                    {body}
                </button>
                <Sheet open={open} onOpenChange={setOpen}>
                    <SheetContent
                        title={spec.label}
                        description={spec.hint}
                        size="lg"
                        footer={
                            <Button
                                variant="primary"
                                onClick={() => {
                                    setOpen(false)
                                }}
                            >
                                Done
                            </Button>
                        }
                    >
                        <div className="space-y-3">{controls}</div>
                    </SheetContent>
                </Sheet>
            </>
        )
    }

    return (
        <Popover open={open} onOpenChange={setOpen}>
            <PopoverTrigger asChild>
                <button
                    type="button"
                    data-primary=""
                    aria-label={label}
                    className={cn(TRIGGER, className)}
                >
                    {body}
                </button>
            </PopoverTrigger>
            <PopoverContent
                aria-label={spec.label}
                className="w-[min(24rem,calc(100vw-1rem))] space-y-3"
            >
                <div>
                    <p className="text-sm font-medium">{spec.label}</p>
                    {scopeText === undefined ? null : (
                        <p className="text-muted-foreground text-xs">
                            {scopeText}
                        </p>
                    )}
                </div>
                {controls}
                <div className="flex justify-end">
                    <PopoverClose asChild>
                        <Button size="sm">Done</Button>
                    </PopoverClose>
                </div>
            </PopoverContent>
        </Popover>
    )
}
