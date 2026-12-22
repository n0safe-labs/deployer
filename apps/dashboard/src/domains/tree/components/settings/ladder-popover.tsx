'use client'

import { Lock, Waypoints } from 'lucide-react'
import { useRef } from 'react'

import {
    Button,
    cn,
    Popover,
    PopoverContent,
    PopoverTrigger,
} from '@deployer/ui/dashboard'

import { allowedSet, allowText } from '../../routing-policy/policy'

import { buildLadder } from './ladder-model'
import { narrowingCopy } from './narrowing-copy'
import { summarise } from './value-editor'

import type { DescribedState } from './describe-state/describe-state'
import type { SchemaEditorContext } from './types'
import type { SettingEditor } from './use-setting-editor'
import type { SettingSpec } from '../../schema/types'

/**
 * The inheritance ladder of one setting: every level from the platform down to this node with its
 * value, whether it locks, and the one that decides. The verbs live in the footer, one per state
 * change, in the same place every time: set a value here, use the inherited one, lock for everything below.
 */
export function LadderPopover({
    ctx,
    spec,
    editor,
    described,
    open,
    onOpenChange,
    onEdit,
    hasScoped,
}: {
    ctx: SchemaEditorContext
    spec: SettingSpec
    editor: SettingEditor
    described: DescribedState
    open: boolean
    onOpenChange: (open: boolean) => void
    /** Opens the value editor of the row, for when there is no value to pin yet. */
    onEdit: () => void
    /** The setting has a value scoped to an environment, here or above. */
    hasScoped: boolean
}) {
    const { state, nodeId, schemaCtx, isGroup } = ctx
    const rungs = buildLadder(state, nodeId, spec, editor.resolved)
    const winner = rungs.find((rung) => rung.winner)
    const allowed = allowedSet(state, nodeId, spec, schemaCtx, ctx.scope)
    const allowedText = !allowed.limited
        ? null
        : allowed.values !== null
          ? allowed.values.length === 0
              ? narrowingCopy.ladderNoAllowed
              : allowText({ kind: 'values', values: allowed.values }, spec)
          : allowText(
                {
                    kind: 'range',
                    ...(allowed.range ?? {}),
                },
                spec
            )
    const allowedBy = [
        ...new Set(allowed.limitedBy.map((entry) => entry.groupName)),
    ].join(', ')
    const node = isGroup ? 'group' : 'service'
    const text = summarise(
        spec,
        editor.resolved?.value ?? spec.default,
        schemaCtx,
        editor.options
    )

    let inEffect: string
    if (editor.resolved === null)
        inEffect =
            spec.default === undefined
                ? 'Nothing sets a value yet.'
                : `In effect: ${text}, the platform default.`
    else if (editor.merge)
        inEffect = `In effect: ${text}, added up from every level.`
    else
        inEffect = `In effect: ${text}, from ${winner === undefined ? 'above' : winner.self ? `this ${node}` : winner.name}.`

    const editable = !editor.disabled
    const setHere = editor.own !== undefined
    const lockedHere = editor.own?.enforced === true
    const canLock =
        isGroup && editable && (setHere || editor.base !== undefined)
    const close = () => {
        onOpenChange(false)
    }
    // Opening the value editor while this popover is still closing would lose the focus to the
    // trigger this popover hands it back to; the editor opens once the focus has been returned.
    const editAfterClose = useRef(false)

    return (
        <Popover open={open} onOpenChange={onOpenChange}>
            <PopoverTrigger asChild>
                <button
                    type="button"
                    data-ladder=""
                    aria-label={`Where ${spec.label} comes from`}
                    className="text-muted-foreground hover:text-foreground hover:bg-muted inline-flex size-11 shrink-0 items-center justify-center rounded-lg sm:size-8"
                >
                    <Waypoints aria-hidden className="size-4" />
                </button>
            </PopoverTrigger>
            <PopoverContent
                align="end"
                aria-label={`${spec.label}: where it comes from`}
                className="w-[min(26rem,calc(100vw-1rem))] space-y-3"
                onCloseAutoFocus={(event) => {
                    if (!editAfterClose.current) return
                    editAfterClose.current = false
                    event.preventDefault()
                    onEdit()
                }}
            >
                <p className="text-sm font-medium">{spec.label}</p>
                <dl className="border-border divide-border divide-y rounded-lg border text-sm">
                    {rungs.map((rung) => (
                        <div
                            key={rung.id}
                            className={cn(
                                'flex items-baseline justify-between gap-3 px-3 py-2',
                                rung.winner && 'bg-muted'
                            )}
                        >
                            <dt
                                className={cn(
                                    'min-w-0 truncate',
                                    rung.winner
                                        ? 'font-medium'
                                        : 'text-muted-foreground'
                                )}
                            >
                                {rung.name}
                                {rung.allow === undefined ? null : (
                                    <span className="text-muted-foreground block text-xs">
                                        {narrowingCopy.ladderNarrowed(
                                            allowText(rung.allow, spec)
                                        )}
                                    </span>
                                )}
                                {rung.skipped === true ? (
                                    <span className="text-muted-foreground block text-xs">
                                        {narrowingCopy.ladderSkipped}
                                    </span>
                                ) : null}
                                {rung.self ? (
                                    <span className="text-muted-foreground font-normal">
                                        {' '}
                                        (this {node})
                                    </span>
                                ) : null}
                            </dt>
                            <dd className="flex min-w-0 shrink-0 items-center gap-1.5 text-right">
                                {rung.value === undefined ? (
                                    <span className="text-muted-foreground">
                                        Not set
                                    </span>
                                ) : (
                                    <span
                                        className={cn(
                                            'max-w-40 truncate',
                                            rung.winner && 'font-medium'
                                        )}
                                    >
                                        {summarise(
                                            spec,
                                            rung.value,
                                            schemaCtx,
                                            editor.options
                                        )}
                                    </span>
                                )}
                                {rung.adds ? (
                                    <span className="text-muted-foreground text-xs">
                                        adds
                                    </span>
                                ) : null}
                                {rung.scoped ? (
                                    <span className="text-muted-foreground text-xs">
                                        one environment
                                    </span>
                                ) : null}
                                {rung.enforced ? (
                                    <span className="text-foreground inline-flex items-center gap-1 text-xs font-medium">
                                        <Lock aria-hidden className="size-3" />
                                        Locked
                                    </span>
                                ) : null}
                                {rung.winner ? (
                                    <span className="sr-only">, in effect</span>
                                ) : null}
                            </dd>
                        </div>
                    ))}
                </dl>
                <p className="text-muted-foreground text-xs">
                    {inEffect}
                    {described.kind === 'locked-above' &&
                    described.detail !== null
                        ? ` ${described.detail}`
                        : ''}
                </p>
                {allowedText === null ? null : (
                    <p className="text-muted-foreground text-xs">
                        {narrowingCopy.ladderAllowedLine(
                            allowedText,
                            allowedBy
                        )}
                    </p>
                )}
                {editable || (hasScoped && ctx.lensName === null) ? (
                    <div className="flex flex-wrap gap-2">
                        {editable && !setHere ? (
                            <Button
                                size="sm"
                                onClick={() => {
                                    if (!editor.pin())
                                        editAfterClose.current = true
                                    close()
                                }}
                            >
                                Set a value here
                            </Button>
                        ) : null}
                        {editable && setHere ? (
                            <Button
                                size="sm"
                                onClick={() => {
                                    editor.reset()
                                    close()
                                }}
                            >
                                {ctx.lensName === null
                                    ? 'Use inherited value'
                                    : 'Use the everywhere value'}
                            </Button>
                        ) : null}
                        {canLock ? (
                            <Button
                                size="sm"
                                onClick={() => {
                                    editor.requestLock(!lockedHere)
                                    close()
                                }}
                            >
                                {lockedHere
                                    ? 'Stop locking below'
                                    : 'Lock for everything below'}
                            </Button>
                        ) : null}
                        {hasScoped && ctx.lensName === null ? (
                            <Button
                                size="sm"
                                variant="quiet"
                                onClick={() => {
                                    ctx.showByEnvironment()
                                    close()
                                }}
                            >
                                See values by environment
                            </Button>
                        ) : null}
                    </div>
                ) : null}
            </PopoverContent>
        </Popover>
    )
}
