'use client'

import { TriangleAlert, Undo2 } from 'lucide-react'
import { useId, useMemo, useState } from 'react'

import {
    Button,
    Checkbox,
    Disclosure,
    InlineAlert,
    Select,
    Switch,
} from '@deployer/ui/dashboard'

import { useSchemaContext, useSettingsSchema } from '@/domains/tree/schema'
import { AppLink } from '@/lib/nav/app-link'

import { removeSetting, setSetting } from '../../core/state'
import { useTree } from '../../core/store'
import { ProvenanceChip } from '../provenance-chip'

import {
    buildRows,
    chooseProblem,
    narrowingNote,
    nextAllowList,
    providerName,
    selectChoices,
    type UseRow,
} from './uses-model'

import type { TreeState } from '../../core/types'

/**
 * The panel behind the header button: one row for each kind of provider the group can declare,
 * each a strict choice from what is connected and allowed, with where the value comes from, an
 * enforce switch, and an optional limit on what the groups below may choose.
 */
export function UsesPanel({
    groupId,
    heading = true,
    onOpenSettings,
}: {
    groupId: string
    heading?: boolean
    onOpenSettings: (section: string) => void
}) {
    const { state, apply } = useTree()
    const { context, isPending } = useSchemaContext()
    const { schema } = useSettingsSchema()
    const rows = useMemo(
        () => buildRows(state, groupId, schema, context),
        [state, groupId, schema, context]
    )
    const [problems, setProblems] = useState<Record<string, string>>({})
    const idBase = useId()

    const report = (key: string, message: string | null) => {
        setProblems((previous) => {
            const rest = Object.fromEntries(
                Object.entries(previous).filter(([name]) => name !== key)
            )
            return message === null ? rest : { ...rest, [key]: message }
        })
    }

    const choose = (row: UseRow, value: string) => {
        const problem = chooseProblem(row.spec, value, state, groupId, context)
        if (problem !== null) {
            report(row.kind, problem)
            return
        }
        report(row.kind, null)
        const name = providerName(context, row.kind, value) ?? value
        apply(
            (current) =>
                setSetting(current, groupId, row.key, value, {
                    enforced: row.enforcedHere,
                }),
            `Chose ${name} for ${row.def.purpose}`
        )
    }

    const reset = (row: UseRow) => {
        report(row.kind, null)
        apply(
            (current) => removeSetting(current, groupId, row.key),
            row.fromAbove === null
                ? `Cleared the ${row.label.toLowerCase()}`
                : `Now using the ${row.label.toLowerCase()} from ${row.fromAbove.fromGroupName ?? 'above'}`
        )
    }

    const enforce = (row: UseRow, next: boolean) => {
        const value = row.use.value
        if (value === null || !row.setHere) return
        const problem = chooseProblem(row.spec, value, state, groupId, context)
        if (problem !== null) {
            report(row.kind, problem)
            return
        }
        report(row.kind, null)
        const name = row.use.valueLabel ?? value
        apply(
            (current) =>
                setSetting(current, groupId, row.key, value, {
                    enforced: next,
                }),
            next
                ? `Everything below must use ${name} for ${row.def.purpose}`
                : `Groups below may choose their own ${row.label.toLowerCase()} again`
        )
    }

    const changeAllow = (row: UseRow, value: string, checked: boolean) => {
        const allow = row.allow
        if (allow === null) return
        const key = `allow:${row.kind}`
        const selected = checked
            ? [...allow.selected, value]
            : allow.selected.filter((entry) => entry !== value)
        const change = nextAllowList(row, selected)
        if (change.action === 'refuse') {
            report(key, change.reason)
            return
        }
        if (change.action === 'remove') {
            report(key, null)
            if (allow.limited)
                apply(
                    (current) => removeSetting(current, groupId, allow.key),
                    `Removed the limit on ${row.plural.toLowerCase()} below`
                )
            return
        }
        const problem = chooseProblem(
            allow.spec,
            change.value,
            state,
            groupId,
            context
        )
        if (problem !== null) {
            report(key, problem)
            return
        }
        report(key, null)
        const names = change.value
            .map((id) => providerName(context, row.kind, id) ?? id)
            .join(', ')
        apply(
            (current) =>
                setSetting(current, groupId, allow.key, change.value, {
                    enforced: allow.enforced,
                }),
            `Limited ${row.plural.toLowerCase()} below to ${names}`
        )
    }

    const clearLimit = (row: UseRow) => {
        const allow = row.allow
        if (!allow?.limited) return
        report(`allow:${row.kind}`, null)
        apply(
            (current) => removeSetting(current, groupId, allow.key),
            `Removed the limit on ${row.plural.toLowerCase()} below`
        )
    }

    return (
        <div>
            <div
                className={
                    heading ? 'border-border border-b px-4 py-3' : 'pb-3'
                }
            >
                {heading ? (
                    <h2 className="font-display text-xl font-semibold">
                        What this group uses
                    </h2>
                ) : null}
                <p className="text-muted-foreground text-sm">
                    Each choice goes to everything below, unless a group below
                    picks its own. Choose from what is connected.
                </p>
            </div>
            <ul className="divide-border divide-y">
                {rows.map((row) => (
                    <li key={row.kind}>
                        <UseRowView
                            row={row}
                            state={state}
                            groupId={groupId}
                            pending={isPending}
                            idBase={`${idBase}-${row.kind}`}
                            problem={problems[row.kind] ?? null}
                            allowProblem={problems[`allow:${row.kind}`] ?? null}
                            padded={heading}
                            onChoose={(value) => {
                                choose(row, value)
                            }}
                            onReset={() => {
                                reset(row)
                            }}
                            onEnforce={(next) => {
                                enforce(row, next)
                            }}
                            onAllow={(value, checked) => {
                                changeAllow(row, value, checked)
                            }}
                            onClearLimit={() => {
                                clearLimit(row)
                            }}
                            onSetDomain={() => {
                                onOpenSettings('domains')
                            }}
                        />
                    </li>
                ))}
            </ul>
        </div>
    )
}

function Problem({ id, children }: { id: string; children: string }) {
    return (
        <p
            id={id}
            role="alert"
            className="text-fault flex items-start gap-1.5 text-sm"
        >
            <TriangleAlert aria-hidden className="mt-0.5 size-4 shrink-0" />
            <span>
                <span className="font-medium">Not saved. </span>
                {children}
            </span>
        </p>
    )
}

function UseRowView({
    row,
    state,
    groupId,
    pending,
    idBase,
    problem,
    allowProblem,
    padded,
    onChoose,
    onReset,
    onEnforce,
    onAllow,
    onClearLimit,
    onSetDomain,
}: {
    row: UseRow
    state: TreeState
    groupId: string
    pending: boolean
    idBase: string
    problem: string | null
    allowProblem: string | null
    padded: boolean
    onChoose: (value: string) => void
    onReset: () => void
    onEnforce: (next: boolean) => void
    onAllow: (value: string, checked: boolean) => void
    onClearLimit: () => void
    onSetDomain: () => void
}) {
    const availability = row.availability
    const closed = availability.state === 'disabled'
    const problemId = `${idBase}-problem`
    const plural = row.plural.toLowerCase()
    const allow = row.allow
    const allowEditable =
        allow !== null && allow.availability.state === 'editable'

    return (
        <section
            aria-labelledby={`${idBase}-label`}
            className={padded ? 'space-y-3 px-4 py-4' : 'space-y-3 py-4'}
        >
            <div className="flex flex-wrap items-center justify-between gap-x-3 gap-y-1">
                <h3 id={`${idBase}-label`} className="text-sm font-semibold">
                    {row.label}
                </h3>
                <ProvenanceChip
                    state={state}
                    nodeId={groupId}
                    resolved={row.resolved}
                />
            </div>

            {availability.state === 'disabled' ? (
                <InlineAlert
                    title={
                        availability.because === 'enforced'
                            ? 'Locked'
                            : 'Not yet'
                    }
                    action={
                        row.kind === 'dns' &&
                        availability.because === 'requires' ? (
                            <Button size="sm" onClick={onSetDomain}>
                                Set the domain
                            </Button>
                        ) : undefined
                    }
                >
                    {availability.reason}
                </InlineAlert>
            ) : null}

            {row.state === 'none-connected' ? (
                pending ? (
                    <p
                        aria-busy="true"
                        className="text-muted-foreground text-sm"
                    >
                        Checking which {plural} are connected…
                    </p>
                ) : (
                    <p className="text-muted-foreground text-sm">
                        <span className="text-foreground font-medium">
                            No {plural} connected yet.
                        </span>{' '}
                        {row.connectHint}{' '}
                        <AppLink
                            href={row.def.connectHref}
                            className="text-primary font-medium underline underline-offset-2"
                        >
                            {row.def.connectLabel}
                        </AppLink>
                    </p>
                )
            ) : row.state === 'none-allowed' ? (
                <p className="text-muted-foreground text-sm">
                    <span className="text-foreground font-medium">
                        No {plural} are allowed here.
                    </span>{' '}
                    The groups above limit the choice to providers that are not
                    connected. Ask them to widen the list.
                </p>
            ) : (
                <>
                    <Select
                        aria-label={row.label}
                        aria-describedby={
                            problem === null ? undefined : problemId
                        }
                        aria-invalid={problem === null ? undefined : true}
                        value={row.use.value ?? undefined}
                        placeholder={`Choose a ${row.label.toLowerCase()}`}
                        disabled={closed}
                        options={selectChoices(row)}
                        onValueChange={onChoose}
                    />
                    {problem === null ? null : (
                        <Problem id={problemId}>{problem}</Problem>
                    )}
                    <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-2">
                        <Switch
                            checked={row.enforcedHere}
                            disabled={
                                closed || !row.setHere || row.use.value === null
                            }
                            onCheckedChange={onEnforce}
                            label="Everything below must use this"
                            description={
                                row.setHere
                                    ? undefined
                                    : row.use.value === null
                                      ? 'Choose a provider first.'
                                      : 'Choose it here to enforce it.'
                            }
                        />
                        {row.setHere && !closed ? (
                            <Button
                                size="sm"
                                variant="quiet"
                                iconStart={<Undo2 aria-hidden />}
                                onClick={onReset}
                            >
                                {row.fromAbove === null
                                    ? 'Clear this choice'
                                    : 'Use the value from above'}
                            </Button>
                        ) : null}
                    </div>
                </>
            )}

            {allow !== null && row.state !== 'none-connected' ? (
                <Disclosure
                    title="Limit what groups below may choose"
                    meta={
                        allow.limited
                            ? `${String(allow.selected.length)} of ${String(allow.choices.length)} allowed`
                            : 'No limit'
                    }
                >
                    <div className="space-y-3">
                        {allow.inherited === null ? null : (
                            <p className="text-sm font-medium">
                                {narrowingNote(allow.inherited)}. A group can
                                only narrow what the groups above allow.
                            </p>
                        )}
                        {allow.availability.state === 'disabled' ? (
                            <p className="text-muted-foreground text-sm">
                                {allow.availability.reason}
                            </p>
                        ) : null}
                        {allow.choices.length === 0 ? (
                            <p className="text-muted-foreground text-sm">
                                There is nothing to limit yet.
                            </p>
                        ) : (
                            <fieldset className="space-y-2">
                                <legend className="text-muted-foreground mb-2 text-sm">
                                    Allowed below
                                </legend>
                                {allow.choices.map((option) => (
                                    <Checkbox
                                        key={option.value}
                                        checked={allow.selected.includes(
                                            option.value
                                        )}
                                        disabled={
                                            !allowEditable || option.disabled
                                        }
                                        onCheckedChange={(checked) => {
                                            onAllow(option.value, checked)
                                        }}
                                        label={option.label}
                                        description={
                                            option.disabled
                                                ? (option.reason ?? undefined)
                                                : option.hint
                                        }
                                    />
                                ))}
                            </fieldset>
                        )}
                        {allowProblem === null ? null : (
                            <Problem id={`${idBase}-allow-problem`}>
                                {allowProblem}
                            </Problem>
                        )}
                        {allow.limited && allowEditable ? (
                            <Button
                                size="sm"
                                variant="quiet"
                                iconStart={<Undo2 aria-hidden />}
                                onClick={onClearLimit}
                            >
                                Remove the limit
                            </Button>
                        ) : null}
                    </div>
                </Disclosure>
            ) : null}
        </section>
    )
}
