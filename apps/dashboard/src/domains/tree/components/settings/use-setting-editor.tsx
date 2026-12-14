'use client'

import { useEffect, useRef, useState, type ReactNode } from 'react'

import { ConfirmDialog } from '@deployer/ui/dashboard'

import {
    availabilityOf,
    optionsOf,
    validateValue,
} from '../../schema/availability'
import {
    hasValue,
    resolveSetting,
    sameValue,
    validateWrite,
    type Resolved,
} from '../../settings-previews/settings'
import { removeSetting, setSetting } from '../../core/state'

import { kindLabel } from './lens'
import {
    describeImpact,
    lockImpact,
    type LockImpact,
} from './lock-impact/lock-impact'
import { describeValue, short } from './spec-model'

import type { SchemaEditorContext } from './types'
import type { ControlProps } from './value-control'
import type {
    Availability,
    ResolvedOption,
    SettingSpec,
} from '../../schema/types'
import type { EnvKind, SettingEntry, SettingValue } from '../../core/types'

interface PendingWrite {
    value: SettingValue
    enforced: boolean
    label: string
}

interface PendingLock {
    value: SettingValue
    impact: LockImpact
}

export interface SettingEditor {
    availability: Availability
    resolved: Resolved | null
    /** This level's entry for the scope being edited (null is "everywhere"). */
    own: SettingEntry | undefined
    /** What the control starts from. */
    base: SettingValue | undefined
    options: ResolvedOption[]
    disabled: boolean
    merge: boolean
    /** A refused write, in words. */
    error: string | null
    saved: boolean
    /** Props for `ValueControl`, minus the element ids. */
    controlProps: Omit<ControlProps, 'id' | 'describedBy'>
    commit: (value: SettingValue) => boolean
    /** Write the value in effect as this level's own, so it stops following the levels above. False when there is none to write. */
    pin: () => boolean
    /** Lock (or unlock) for everything below. Asks first only when a lock would change what is below. */
    requestLock: (next: boolean) => void
    enforce: (next: boolean) => void
    reset: () => void
    /** The "are you sure" dialogs of a sensitive setting and of a lock. Render once, outside any popover. */
    confirmNode: ReactNode
}

/**
 * Everything one setting needs to be edited at one level for one scope of environment: what the
 * control starts from, whether it can be changed and why not, and a single `commit` that checks the
 * value against the schema and the tree, asks first when the setting is sensitive, and writes.
 * Every write goes through `apply` with a sentence, which is what the Undo toast says.
 */
export function useSettingEditor(
    ctx: SchemaEditorContext,
    spec: SettingSpec,
    kind: EnvKind | null
): SettingEditor {
    const { state, apply, nodeId, readOnly, schemaCtx, schemaPending } = ctx
    const [errorState, setErrorState] = useState<{
        kind: EnvKind | null
        text: string
    } | null>(null)
    const [saved, setSaved] = useState(false)
    const [confirming, setConfirming] = useState<PendingWrite | null>(null)
    const [locking, setLocking] = useState<PendingLock | null>(null)
    const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined)
    useEffect(
        () => () => {
            clearTimeout(timer.current)
        },
        []
    )

    const availability = availabilityOf(spec, state, nodeId, schemaCtx)
    const resolved = resolveSetting(state, nodeId, spec.key, kind)
    // An entry that only narrows (`allow`) holds no value, so it is not this level's own value.
    const own = state.settings.find(
        (entry) =>
            entry.nodeId === nodeId &&
            entry.key === spec.key &&
            entry.envKind === kind &&
            hasValue(entry)
    )
    const plainOwn =
        kind === null
            ? undefined
            : state.settings.find(
                  (entry) =>
                      entry.nodeId === nodeId &&
                      entry.key === spec.key &&
                      entry.envKind === null &&
                      hasValue(entry)
              )
    const merge = spec.mode === 'merge'
    // A merge key edits this level's own contribution; the others start from what applies now.
    const base: SettingValue | undefined = merge
        ? (own?.value ?? plainOwn?.value)
        : (own?.value ?? resolved?.value ?? spec.default)
    const disabled = readOnly || availability.state !== 'editable'
    const options = optionsOf(spec, state, nodeId, schemaCtx)
    const suffix = kind === null ? '' : ` for ${kindLabel(kind).toLowerCase()}`
    const error =
        errorState !== null && errorState.kind === kind ? errorState.text : null

    function fail(text: string | null) {
        setErrorState(text === null ? null : { kind, text })
    }

    function check(value: SettingValue): string | null {
        return (
            validateValue(spec, value, state, nodeId, schemaCtx) ??
            validateWrite(state, nodeId, spec.key, value, kind)
        )
    }

    function checkKey(name: string): string | null {
        const control = spec.control
        if (control.type !== 'map') return null
        const sample = control.valueKind === 'secret-ref' ? 'secret:sample' : ''
        const text = validateValue(
            spec,
            { [name]: sample },
            state,
            nodeId,
            schemaCtx
        )
        return text === null ? null : text.replace(/^"[^"]*":\s*/, '')
    }

    function write(pending: PendingWrite) {
        apply(
            (current) =>
                setSetting(current, nodeId, spec.key, pending.value, {
                    enforced: pending.enforced,
                    envKind: kind,
                }),
            pending.label
        )
        setSaved(true)
        clearTimeout(timer.current)
        timer.current = setTimeout(() => {
            setSaved(false)
        }, 1600)
    }

    function commit(value: SettingValue): boolean {
        if (disabled) return false
        const problem = check(value)
        if (problem !== null) {
            fail(problem)
            return false
        }
        fail(null)
        const pending: PendingWrite = {
            value,
            enforced: own?.enforced ?? false,
            label: `Set ${spec.label}${suffix} to ${short(describeValue(spec, value, schemaCtx, options))}`,
        }
        if (
            spec.sensitive === true &&
            (base === undefined || !sameValue(base, value))
        ) {
            setConfirming(pending)
            return true
        }
        write(pending)
        return true
    }

    function pin(): boolean {
        if (disabled || base === undefined) return false
        const problem = check(base)
        if (problem !== null) {
            fail(problem)
            return false
        }
        fail(null)
        write({
            value: base,
            enforced: false,
            label: `Set ${spec.label}${suffix} here`,
        })
        return true
    }

    function enforce(next: boolean) {
        const value = own?.value ?? base
        if (value === undefined || disabled) return
        const problem = check(value)
        if (problem !== null) {
            fail(problem)
            return
        }
        fail(null)
        write({
            value,
            enforced: next,
            label: `${next ? 'Lock' : 'Stop locking'} ${spec.label}${suffix}`,
        })
    }

    function requestLock(next: boolean) {
        const value = own?.value ?? base
        if (value === undefined || disabled) return
        if (!next) {
            enforce(false)
            return
        }
        const impact = lockImpact(state, nodeId, spec.key, value, kind, merge)
        if (impact.groups + impact.services === 0) {
            enforce(true)
            return
        }
        setLocking({ value, impact })
    }

    function reset() {
        fail(null)
        apply(
            (current) => removeSetting(current, nodeId, spec.key, kind),
            `Reset ${spec.label}${suffix}`
        )
    }

    // The schema's own words for "nothing to choose from": what validating any value says.
    const control = spec.control
    const emptyMessage =
        options.length === 0 &&
        (control.type === 'select' || control.type === 'multiselect')
            ? (validateValue(
                  spec,
                  control.type === 'select' ? 'none' : ['none'],
                  state,
                  nodeId,
                  schemaCtx
              ) ?? 'There is nothing to choose from yet.')
            : ''

    const lockText =
        locking === null
            ? ''
            : describeValue(spec, locking.value, schemaCtx, options)
    const confirmNode = (
        <>
            <ConfirmDialog
                open={confirming !== null}
                onOpenChange={(open) => {
                    if (!open) setConfirming(null)
                }}
                title={`Change ${spec.label}${suffix}?`}
                consequence={`${spec.hint} Everything below that inherits it will use the new value.`}
                confirmLabel="Apply change"
                destructive={false}
                onConfirm={() => {
                    if (confirming !== null) write(confirming)
                }}
            />
            <ConfirmDialog
                open={locking !== null}
                onOpenChange={(open) => {
                    if (!open) setLocking(null)
                }}
                title={`Lock ${spec.label} for everything below?`}
                consequence={
                    locking === null
                        ? ''
                        : `${describeImpact(locking.impact)} below currently differ and will be forced to ${lockText}.`
                }
                confirmLabel={`Lock ${spec.label}`}
                destructive={false}
                onConfirm={() => {
                    if (locking !== null)
                        write({
                            value: locking.value,
                            enforced: true,
                            label: `Lock ${spec.label}${suffix}`,
                        })
                }}
            />
        </>
    )

    return {
        availability,
        resolved,
        own,
        base,
        options,
        disabled,
        merge,
        error,
        saved,
        controlProps: {
            spec,
            value: base,
            options,
            schemaCtx,
            pending: schemaPending,
            disabled,
            check,
            checkKey,
            emptyMessage,
            onCommit: (value) => {
                commit(value)
            },
        },
        commit,
        pin,
        requestLock,
        enforce,
        reset,
        confirmNode,
    }
}
