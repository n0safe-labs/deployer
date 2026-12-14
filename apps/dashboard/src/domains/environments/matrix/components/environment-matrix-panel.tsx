'use client'

import { useState } from 'react'

import {
    Badge,
    Button,
    errorMessage,
    Field,
    FormSheet,
    Panel,
    TextInput,
} from '@deployer/ui/dashboard'

import {
    useClearEnvironmentMatrixOverride,
    useEnvironmentMatrix,
    useSetEnvironmentMatrixDefault,
    useSetEnvironmentMatrixOverride,
} from '../hooks'
import {
    cellDisplay,
    defaultDisplay,
    groupMatrixRows,
    inheritLabel,
    isMaskedCell,
    isValidReplicaBounds,
    MATRIX_REPLICAS_KEY,
    parseReplicaBounds,
    type EnvironmentMatrixCell,
    type EnvironmentMatrixRow,
    type EnvironmentMatrixView,
} from '../model'

/**
 * The environment override matrix panel: one project default per key,
 * one column per environment, inherit-vs-override stated per cell.
 *
 * The panel renders ONLY the server's view — effective displays, masks
 * and inheritance come from the read, and a write re-reads through
 * invalidation (no optimistic equality). Secret cells show the mask and
 * nothing else; editing one asks for a NEW value. Typed refusals
 * (environment mismatch, key not inherited, replica range) surface as
 * the server's sentence in the form/toast, unchanged.
 *
 * `environments` is the service route's own environment list, used only
 * as a label fallback; the columns themselves are the view's.
 */
export function EnvironmentMatrixPanel({
    projectId,
    environments,
}: {
    projectId: string
    environments?: readonly { id: string; name: string }[]
}) {
    const query = useEnvironmentMatrix(projectId)
    const setDefault = useSetEnvironmentMatrixDefault()
    const setOverride = useSetEnvironmentMatrixOverride()
    const clearOverride = useClearEnvironmentMatrixOverride()

    const [editing, setEditing] = useState<EditTarget | null>(null)
    const [draftValue, setDraftValue] = useState('')
    const [draftMin, setDraftMin] = useState('')
    const [draftMax, setDraftMax] = useState('')
    const [formError, setFormError] = useState<string | undefined>(undefined)

    const view = query.data

    const openDefaultEdit = (row: EnvironmentMatrixRow) => {
        setFormError(undefined)
        if (row.kind === 'replicas') {
            const bounds = parseReplicaBounds(row.defaultDisplay) ?? {
                min: 1,
                max: 1,
            }
            setDraftMin(String(bounds.min))
            setDraftMax(String(bounds.max))
        } else {
            setDraftValue(row.defaultDisplay)
        }
        setEditing({ scope: 'default', row })
    }

    const openOverrideEdit = (
        row: EnvironmentMatrixRow,
        cell: EnvironmentMatrixCell,
        environmentName: string
    ) => {
        setFormError(undefined)
        if (row.kind === 'replicas') {
            const bounds = parseReplicaBounds(
                cell.value ?? cell.effectiveDisplay
            ) ?? {
                min: 1,
                max: 1,
            }
            setDraftMin(String(bounds.min))
            setDraftMax(String(bounds.max))
        } else {
            // A masked secret arrives with no value: the draft starts empty
            // and the operator types the new one.
            setDraftValue(cell.value ?? '')
        }
        setEditing({ scope: 'override', row, cell, environmentName })
    }

    const closeEdit = () => {
        setEditing(null)
        setFormError(undefined)
    }

    const submitEdit = () => {
        if (!editing) return
        const { row } = editing
        const onSuccess = () => {
            closeEdit()
        }

        if (row.kind === 'replicas') {
            const min = Number(draftMin)
            const max = Number(draftMax)
            const bounds = { min, max }
            if (
                draftMin.trim() === '' ||
                draftMax.trim() === '' ||
                !isValidReplicaBounds(bounds)
            ) {
                setFormError(
                    'Replica bounds must be integers with 0 <= min <= max <= 100.'
                )
                return
            }
            if (editing.scope === 'override') {
                setOverride.mutate(
                    {
                        projectId,
                        body: {
                            environmentId: editing.cell.environmentId,
                            key: MATRIX_REPLICAS_KEY,
                            kind: 'replicas',
                            value: bounds,
                        },
                    },
                    { onSuccess }
                )
            } else {
                setDefault.mutate(
                    {
                        projectId,
                        body: {
                            key: MATRIX_REPLICAS_KEY,
                            kind: 'replicas',
                            value: bounds,
                        },
                    },
                    { onSuccess }
                )
            }
            return
        }

        if (
            editing.scope === 'override' &&
            isMaskedCell(editing.cell) &&
            draftValue === ''
        ) {
            setFormError(
                'Enter the new secret value to replace the stored one.'
            )
            return
        }
        if (editing.scope === 'override') {
            setOverride.mutate(
                {
                    projectId,
                    body: {
                        environmentId: editing.cell.environmentId,
                        key: row.key,
                        kind: 'variable',
                        value: draftValue,
                    },
                },
                { onSuccess }
            )
        } else {
            setDefault.mutate(
                {
                    projectId,
                    body: { key: row.key, kind: 'variable', value: draftValue },
                },
                { onSuccess }
            )
        }
    }

    const activeMutation =
        editing?.scope === 'override' ? setOverride : setDefault
    const environmentNameFor = (environmentId: string) =>
        view?.environments.find((env) => env.id === environmentId)?.name ??
        environments?.find((env) => env.id === environmentId)?.name ??
        environmentId

    return (
        <Panel
            title="Environment defaults and overrides"
            description="One project default per key. An environment either inherits it or stores its own override; clearing an override returns to inherit. Secret values are masked."
            actions={
                <Button
                    size="sm"
                    disabled={query.isFetching}
                    onClick={() => void query.refetch()}
                >
                    Refresh
                </Button>
            }
        >
            {query.isPending ? (
                <p className="text-muted-foreground px-4 py-6 text-sm">
                    Loading the matrix…
                </p>
            ) : query.isError ? (
                <div className="px-4 py-6">
                    <p className="text-sm">
                        The matrix could not be loaded:{' '}
                        {errorMessage(query.error)}
                    </p>
                    <Button
                        size="sm"
                        className="mt-3"
                        onClick={() => void query.refetch()}
                    >
                        Retry
                    </Button>
                </div>
            ) : view ? (
                <MatrixTable
                    view={view}
                    onEditDefault={openDefaultEdit}
                    onEditOverride={openOverrideEdit}
                    onClear={(row, cell) => {
                        clearOverride.mutate({
                            projectId,
                            body: {
                                environmentId: cell.environmentId,
                                key: row.key,
                                kind: row.kind,
                            },
                        })
                    }}
                    clearing={clearOverride.isPending}
                    environmentNameFor={environmentNameFor}
                />
            ) : null}

            {editing ? (
                <FormSheet
                    open
                    onOpenChange={(open) => {
                        if (!open) closeEdit()
                    }}
                    title={
                        editing.scope === 'default'
                            ? `Edit default ${editing.row.key}`
                            : `Override ${editing.row.key} in ${editing.environmentName}`
                    }
                    description={
                        editing.scope === 'default'
                            ? 'The project default. Environments without their own override resolve to this value.'
                            : 'Stored only in this environment. Clearing the override returns the environment to the project default.'
                    }
                    submitLabel={
                        editing.scope === 'default'
                            ? 'Save default'
                            : 'Save override'
                    }
                    pending={activeMutation.isPending}
                    error={
                        formError ??
                        (activeMutation.error
                            ? errorMessage(activeMutation.error)
                            : undefined)
                    }
                    onSubmit={(event) => {
                        event.preventDefault()
                        submitEdit()
                    }}
                >
                    {editing.row.kind === 'replicas' ? (
                        <>
                            <Field label="Minimum replicas">
                                <TextInput
                                    mono
                                    inputMode="numeric"
                                    value={draftMin}
                                    onChange={(event) => {
                                        setDraftMin(event.target.value)
                                    }}
                                />
                            </Field>
                            <Field label="Maximum replicas">
                                <TextInput
                                    mono
                                    inputMode="numeric"
                                    value={draftMax}
                                    onChange={(event) => {
                                        setDraftMax(event.target.value)
                                    }}
                                />
                            </Field>
                        </>
                    ) : (
                        <Field
                            label={
                                editing.scope === 'override' &&
                                isMaskedCell(editing.cell)
                                    ? 'New secret value'
                                    : 'Value'
                            }
                        >
                            <TextInput
                                mono
                                type={
                                    editing.scope === 'override' &&
                                    isMaskedCell(editing.cell)
                                        ? 'password'
                                        : 'text'
                                }
                                value={draftValue}
                                onChange={(event) => {
                                    setDraftValue(event.target.value)
                                }}
                            />
                        </Field>
                    )}
                </FormSheet>
            ) : null}
        </Panel>
    )
}

type EditTarget =
    | { scope: 'default'; row: EnvironmentMatrixRow }
    | {
          scope: 'override'
          row: EnvironmentMatrixRow
          cell: EnvironmentMatrixCell
          environmentName: string
      }

function MatrixTable({
    view,
    onEditDefault,
    onEditOverride,
    onClear,
    clearing,
    environmentNameFor,
}: {
    view: EnvironmentMatrixView
    onEditDefault: (row: EnvironmentMatrixRow) => void
    onEditOverride: (
        row: EnvironmentMatrixRow,
        cell: EnvironmentMatrixCell,
        environmentName: string
    ) => void
    onClear: (row: EnvironmentMatrixRow, cell: EnvironmentMatrixCell) => void
    clearing: boolean
    environmentNameFor: (environmentId: string) => string
}) {
    const groups = groupMatrixRows(view)
    if (groups.length === 0) {
        return (
            <p className="text-muted-foreground px-4 py-6 text-sm">
                No variable defaults and no replica bounds yet. Set a project
                default from the variables editor above, then override it here
                per environment.
            </p>
        )
    }
    return (
        <div className="overflow-x-auto">
            <table className="w-full text-sm">
                <thead>
                    <tr>
                        <th className="border-b px-4 py-2 text-left font-medium">
                            Key
                        </th>
                        <th className="border-b px-4 py-2 text-left font-medium">
                            Default
                        </th>
                        {view.environments.map((environment) => (
                            <th
                                key={environment.id}
                                className="border-b px-4 py-2 text-left font-medium"
                            >
                                {environment.name}
                                {environment.paused ? (
                                    <Badge className="ml-2">Paused</Badge>
                                ) : null}
                            </th>
                        ))}
                    </tr>
                </thead>
                <tbody>
                    {groups.map((group) =>
                        group.rows.map((row) => (
                            <tr key={`${group.kind}:${row.key}`}>
                                <td className="border-b px-4 py-2 align-top font-mono font-medium">
                                    {row.key}
                                </td>
                                <td className="border-b px-4 py-2 align-top">
                                    <span className="font-mono">
                                        {defaultDisplay(row)}
                                    </span>{' '}
                                    <Button
                                        size="sm"
                                        onClick={() => {
                                            onEditDefault(row)
                                        }}
                                    >
                                        Edit default
                                    </Button>
                                </td>
                                {row.cells.map((cell) => {
                                    const masked = isMaskedCell(cell)
                                    return (
                                        <td
                                            key={cell.environmentId}
                                            className="border-b px-4 py-2 align-top"
                                        >
                                            <span className="font-mono">
                                                {cellDisplay(cell)}
                                            </span>{' '}
                                            <Badge
                                                className={
                                                    cell.inherited
                                                        ? 'bg-muted'
                                                        : undefined
                                                }
                                            >
                                                {inheritLabel(cell)}
                                            </Badge>
                                            <div className="mt-1 flex gap-2">
                                                <Button
                                                    size="sm"
                                                    onClick={() => {
                                                        onEditOverride(
                                                            row,
                                                            cell,
                                                            environmentNameFor(
                                                                cell.environmentId
                                                            )
                                                        )
                                                    }}
                                                >
                                                    {cell.inherited
                                                        ? 'Override'
                                                        : 'Edit'}
                                                </Button>
                                                {!cell.inherited ? (
                                                    <Button
                                                        size="sm"
                                                        disabled={clearing}
                                                        onClick={() => {
                                                            onClear(row, cell)
                                                        }}
                                                    >
                                                        Clear
                                                    </Button>
                                                ) : null}
                                            </div>
                                            {masked ? (
                                                <p className="text-muted-foreground mt-1 text-xs">
                                                    Secret — value not shown.
                                                </p>
                                            ) : null}
                                        </td>
                                    )
                                })}
                            </tr>
                        ))
                    )}
                </tbody>
            </table>
        </div>
    )
}
