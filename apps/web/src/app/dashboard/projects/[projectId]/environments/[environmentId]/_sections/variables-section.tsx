'use client'

import { useMemo, useState } from 'react'
import { toast } from 'sonner'

import { Button } from '@n0safe-labs/ui/components/shadcn/button'
import { Input } from '@n0safe-labs/ui/components/shadcn/input'
import { Switch } from '@n0safe-labs/ui/components/shadcn/switch'

import { EmptyState } from '@/components/dashboard/EmptyState'
import {
    DecisionDialog,
    Form,
    FormField,
    FormSheet,
} from '@/components/forms'
import {
    getErrorMessage,
    isDefinedORPCError,
    UNKNOWN_ORPC_ERROR_MESSAGE,
} from '@/lib/orpc/typed-errors'

import {
    useCreateEnvironmentVariable,
    useDeleteEnvironmentVariable,
    useEnvironmentVariables,
    useResolvedEnvironmentVariables,
    useUpdateEnvironmentVariable,
} from '../../_hooks/use-environment-variables'
import { EditorSection } from '../_components/section'

type StoredVariable = NonNullable<
    ReturnType<typeof useEnvironmentVariables>['data']
>['variables'][number]

const SOURCE_WORD = {
    project: 'from project',
    environment: 'set here',
    service: 'from service',
} as const

interface VariableRow {
    key: string
    value: string | null
    isSecret: boolean
    source: keyof typeof SOURCE_WORD
    stored?: StoredVariable
}

/**
 * Variables: every key that will be handed to a deploy here, with the layer it
 * resolves from (`project → environment → service`). Rows this environment owns
 * are editable; a row that resolves from the project or a service is read-only
 * and says so, instead of pretending to be local.
 */
export function VariablesSection({
    projectId,
    environmentId,
    canWrite,
}: {
    projectId: string
    environmentId: string
    canWrite: boolean
}) {
    const variables = useEnvironmentVariables(projectId, environmentId)
    const resolved = useResolvedEnvironmentVariables(projectId, environmentId)
    const createVariable = useCreateEnvironmentVariable(
        projectId,
        environmentId
    )
    const updateVariable = useUpdateEnvironmentVariable(
        projectId,
        environmentId
    )
    const deleteVariable = useDeleteEnvironmentVariable(
        projectId,
        environmentId
    )

    const [editing, setEditing] = useState<
        { mode: 'create' } | { mode: 'replace'; variable: StoredVariable } | null
    >(null)
    const [deleting, setDeleting] = useState<StoredVariable | null>(null)
    const [sheetError, setSheetError] = useState<string | null>(null)
    const [deleteError, setDeleteError] = useState<string | null>(null)

    const rows = useMemo((): VariableRow[] => {
        const storedByKey = new Map(
            (variables.data?.variables ?? []).map((variable) => [
                variable.key,
                variable,
            ])
        )
        const resolvedRows = (resolved.data?.variables ?? []).map(
            (variable): VariableRow => ({
                key: variable.key,
                value: variable.value,
                isSecret: variable.isSecret,
                source: variable.source,
                stored: storedByKey.get(variable.key),
            })
        )
        const seen = new Set(resolvedRows.map((row) => row.key))
        const orphans = (variables.data?.variables ?? [])
            .filter((variable) => !seen.has(variable.key))
            .map(
                (variable): VariableRow => ({
                    key: variable.key,
                    value: variable.value,
                    isSecret: variable.isSecret,
                    source: 'environment',
                    stored: variable,
                })
            )
        return [...resolvedRows, ...orphans].sort((a, b) =>
            a.key.localeCompare(b.key)
        )
    }, [variables.data, resolved.data])

    const displayValue = (row: VariableRow): string => {
        if (!row.stored && row.value === null && row.isSecret) return 'set'
        if (row.isSecret) return row.stored?.hasValue ? '••••••' : 'not set'
        return row.value ?? '—'
    }

    if (variables.isLoading) {
        return (
            <EditorSection
                id="variables"
                title="Variables"
                description="The keys a deploy here receives, and the layer each resolves from."
            >
                <p className="text-muted-foreground text-sm" aria-busy>
                    Loading variables…
                </p>
            </EditorSection>
        )
    }

    if (variables.error) {
        return (
            <EditorSection
                id="variables"
                title="Variables"
                description="The keys a deploy here receives, and the layer each resolves from."
            >
                <p role="alert" className="text-destructive text-sm">
                    Could not load variables.{' '}
                    {isDefinedORPCError(variables.error)
                        ? getErrorMessage(variables.error)
                        : UNKNOWN_ORPC_ERROR_MESSAGE}
                </p>
            </EditorSection>
        )
    }

    return (
        <EditorSection
            id="variables"
            title="Variables"
            description="The keys a deploy here receives. Precedence is service, then this environment, then the project, so a key shown as “set here” overrides the project's copy."
        >
            {rows.length === 0 ? (
                <EmptyState
                    variant="zero"
                    title="No variables reach this environment"
                    reason="Add a key here, or set it once on the project for every environment."
                    action={{
                        label: 'Add variable',
                        can: canWrite,
                        onClick: () => {
                            setEditing({ mode: 'create' })
                        },
                    }}
                    compact
                />
            ) : (
                <div
                    role="region"
                    aria-label="Environment variables (scrolls horizontally)"
                    tabIndex={0}
                    className="focus-visible:outline-ring overflow-auto rounded-xl focus-visible:outline-2 focus-visible:-outline-offset-2"
                >
                    <table className="w-full text-sm">
                        <caption className="sr-only">
                            Variables reaching this environment, with their
                            source layer
                        </caption>
                        <thead>
                            <tr className="text-muted-foreground border-border/60 border-b text-left text-xs">
                                <th scope="col" className="py-2 pr-3 font-medium">
                                    Key
                                </th>
                                <th scope="col" className="py-2 pr-3 font-medium">
                                    Source
                                </th>
                                <th scope="col" className="py-2 pr-3 font-medium">
                                    Value
                                </th>
                                <th scope="col" className="py-2 font-medium">
                                    <span className="sr-only">Actions</span>
                                </th>
                            </tr>
                        </thead>
                        <tbody>
                            {rows.map((row) => {
                                const stored = row.stored
                                return (
                                    <tr
                                        key={row.key}
                                        className="border-border/40 border-b last:border-0"
                                    >
                                        <th
                                            scope="row"
                                            className="py-1.5 pr-3 text-left font-mono font-normal"
                                        >
                                            {row.key}
                                        </th>
                                        <td className="text-muted-foreground py-1.5 pr-3">
                                            {SOURCE_WORD[row.source]}
                                        </td>
                                        <td className="py-1.5 pr-3 font-mono text-xs">
                                            {displayValue(row)}
                                        </td>
                                        <td className="py-1.5 text-right">
                                            {canWrite && stored ? (
                                                <span className="inline-flex gap-1">
                                                    <Button
                                                        variant="link"
                                                        size="sm"
                                                        className="h-auto p-0"
                                                        onClick={() => {
                                                            setEditing({
                                                                mode: 'replace',
                                                                variable: stored,
                                                            })
                                                        }}
                                                    >
                                                        Replace…
                                                    </Button>
                                                    <Button
                                                        variant="link"
                                                        size="sm"
                                                        className="text-destructive h-auto p-0"
                                                        onClick={() => {
                                                            setDeleting(stored)
                                                        }}
                                                    >
                                                        Delete…
                                                    </Button>
                                                </span>
                                            ) : (
                                                <span className="text-muted-foreground text-xs">
                                                    read-only
                                                </span>
                                            )}
                                        </td>
                                    </tr>
                                )
                            })}
                        </tbody>
                    </table>
                </div>
            )}

            {canWrite ? (
                <Button
                    variant="outline"
                    size="sm"
                    onClick={() => {
                        setEditing({ mode: 'create' })
                    }}
                >
                    Add variable
                </Button>
            ) : null}

            {editing ? (
                <VariableSheet
                    mode={editing.mode}
                    initial={
                        editing.mode === 'replace'
                            ? {
                                  key: editing.variable.key,
                                  isSecret: editing.variable.isSecret,
                                  description:
                                      editing.variable.description ?? '',
                              }
                            : { key: '', isSecret: false, description: '' }
                    }
                    pending={
                        createVariable.isPending || updateVariable.isPending
                    }
                    error={sheetError}
                    onClose={() => {
                        setEditing(null)
                        setSheetError(null)
                    }}
                    onSubmit={(values) => {
                        setSheetError(null)
                        const write =
                            editing.mode === 'create'
                                ? createVariable.mutateAsync({
                                      params: {
                                          id: projectId,
                                          environmentId,
                                      },
                                      body: {
                                          key: values.key,
                                          value: values.value,
                                          isSecret: values.isSecret,
                                          description:
                                              values.description || undefined,
                                      },
                                  })
                                : updateVariable.mutateAsync({
                                      params: {
                                          id: projectId,
                                          environmentId,
                                          variableId: editing.variable.id,
                                      },
                                      body: {
                                          key: values.key,
                                          isSecret: values.isSecret,
                                          description:
                                              values.description || null,
                                          ...(values.value === ''
                                              ? {}
                                              : { value: values.value }),
                                      },
                                  })
                        void write
                            .then(() => {
                                toast.success(
                                    editing.mode === 'create'
                                        ? 'Variable added'
                                        : 'Variable updated',
                                    { description: values.key }
                                )
                                setEditing(null)
                            })
                            .catch((err: unknown) => {
                                setSheetError(
                                    isDefinedORPCError(err)
                                        ? getErrorMessage(err)
                                        : UNKNOWN_ORPC_ERROR_MESSAGE
                                )
                            })
                    }}
                />
            ) : null}

            {deleting ? (
                <DecisionDialog
                    level="consequence"
                    open
                    onOpenChange={(open) => {
                        if (!open) {
                            setDeleting(null)
                            setDeleteError(null)
                        }
                    }}
                    title="Delete variable"
                    objectName={deleting.key}
                    confirmLabel="Delete variable"
                    consequence="A deploy after this will no longer receive this key from this environment; a project or service value of the same name, if any, applies again."
                    pending={deleteVariable.isPending}
                    error={deleteError}
                    onConfirm={async () => {
                        setDeleteError(null)
                        await deleteVariable
                            .mutateAsync({
                                params: {
                                    id: projectId,
                                    environmentId,
                                    variableId: deleting.id,
                                },
                            })
                            .then(() => {
                                toast.success('Variable deleted', {
                                    description: deleting.key,
                                })
                                setDeleting(null)
                            })
                            .catch((err: unknown) => {
                                setDeleteError(
                                    isDefinedORPCError(err)
                                        ? getErrorMessage(err)
                                        : UNKNOWN_ORPC_ERROR_MESSAGE
                                )
                                throw err
                            })
                    }}
                />
            ) : null}
        </EditorSection>
    )
}

interface VariableValues {
    key: string
    value: string
    isSecret: boolean
    description: string
}

function validateKey(key: string): string | null {
    if (key.trim().length === 0) return 'Give the variable a key.'
    if (!/^[A-Za-z_][A-Za-z0-9_-]*$/.test(key.trim())) {
        return 'Letters, digits, underscores and dashes, not starting with a digit.'
    }
    return null
}

function VariableSheet({
    mode,
    initial,
    pending,
    error,
    onSubmit,
    onClose,
}: {
    mode: 'create' | 'replace'
    initial: { key: string; isSecret: boolean; description: string }
    pending: boolean
    error: string | null
    onSubmit: (values: VariableValues) => void
    onClose: () => void
}) {
    const [values, setValues] = useState<VariableValues>({
        key: initial.key,
        value: '',
        isSecret: initial.isSecret,
        description: initial.description,
    })
    const replacing = mode === 'replace'

    return (
        <FormSheet
            open
            onOpenChange={(open) => {
                if (!open) onClose()
            }}
            title={replacing ? `Replace ${initial.key}` : 'Add variable'}
            description={
                replacing
                    ? 'Only this environment changes. Leave the value empty to keep the stored one.'
                    : 'Stored on this environment and handed to every deploy here. Values are encrypted at rest.'
            }
            pending={pending}
        >
            <Form
                onSubmit={() => {
                    if (validateKey(values.key) !== null) return
                    onSubmit({ ...values, key: values.key.trim() })
                }}
                pending={pending}
                className="space-y-4"
            >
                <FormField
                    id="variable-key"
                    label="Key"
                    hint="Uppercase by convention, e.g. DATABASE_URL."
                    required
                    validate={validateKey}
                >
                    <Input
                        value={values.key}
                        autoComplete="off"
                        autoFocus={!replacing}
                        onChange={(event) => {
                            setValues((prev) => ({
                                ...prev,
                                key: event.target.value,
                            }))
                        }}
                    />
                </FormField>
                <FormField
                    label="Value"
                    hint={
                        replacing
                            ? 'Empty keeps the stored value; a secret is never shown back.'
                            : 'Encrypted at rest whether or not it is marked secret.'
                    }
                >
                    <Input
                        value={values.value}
                        autoComplete="off"
                        onChange={(event) => {
                            setValues((prev) => ({
                                ...prev,
                                value: event.target.value,
                            }))
                        }}
                    />
                </FormField>
                <div className="flex items-start justify-between gap-4">
                    <div className="space-y-1">
                        <p className="text-sm font-medium">Secret</p>
                        <p className="text-muted-foreground text-sm">
                            Marks the value as sensitive: it is never returned
                            by a read.
                        </p>
                    </div>
                    <Switch
                        checked={values.isSecret}
                        aria-label="Secret"
                        onCheckedChange={(checked) => {
                            setValues((prev) => ({
                                ...prev,
                                isSecret: checked,
                            }))
                        }}
                    />
                </div>
                {error === null ? null : (
                    <p role="alert" className="text-destructive text-sm">
                        {error}
                    </p>
                )}
                <div className="flex justify-end gap-2">
                    <Button
                        type="button"
                        variant="outline"
                        disabled={pending}
                        onClick={onClose}
                    >
                        Cancel
                    </Button>
                    <Button type="submit" disabled={pending}>
                        {pending
                            ? 'Saving…'
                            : replacing
                              ? 'Replace value'
                              : 'Add variable'}
                    </Button>
                </div>
            </Form>
        </FormSheet>
    )
}
