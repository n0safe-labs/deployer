'use client'

import { Copy, Eye, Plus, Save } from 'lucide-react'
import { useState } from 'react'

import type {
    MatrixCopyResult,
    MatrixPreview,
    MatrixView,
} from '@deployer/bff-contracts/modules/declarative'
import {
    Badge,
    Button,
    Checkbox,
    ConfirmDialog,
    EmptyState,
    Field,
    InlineAlert,
    Panel,
    Select,
    SkeletonRows,
    StatusMark,
    TextInput,
} from '@deployer/ui/dashboard'

import { useMatrixCopy, useMatrixPreview, useMatrixSave } from '../hooks'
import {
    allowedValuesLabel,
    blankEditableRow,
    cellState,
    copyPreviewSummary,
    declarativeErrorKind,
    draftFingerprint,
    editableRowsFromView,
    matrixChangeSummaryText,
    newRowProblem,
    previewSummary,
    rowMeta,
    shortHash,
    summarizeMatrixChanges,
    toMatrixRowInputs,
} from '../model'

import type { EditableMatrixRow } from '../model'

type SaveProblem = 'stale' | 'paused' | null

/**
 * The declarative environment matrix for one project: every variable × every
 * environment, with the selected environment editable as a local draft.
 *
 * Secret cells are masked end to end. A read shows `•••• <short hash>` and
 * never a value (`model.maskedCellDisplay` ignores any value a payload might
 * carry), a secret draft starts empty, and a typed secret value lives only
 * in a password field until the preview/save round-trip clears it.
 *
 * Saving is gated on a preview: "Preview diff" sends no write and answers
 * with a hash; "Save matrix" sends that hash as `expectedHash`. Any edit
 * after the preview invalidates it, and a stale-hash refusal clears it so
 * the next save must preview again — there is no blind retry.
 */
export function DeclarativeMatrixPanel({
    projectId,
    view,
    pending = false,
    failed = false,
    onRetry,
}: {
    projectId: string
    view: MatrixView | undefined
    pending?: boolean
    failed?: boolean
    onRetry?: () => void
}) {
    const previewMutation = useMatrixPreview()
    const saveMutation = useMatrixSave()
    const copyMutation = useMatrixCopy()

    const environments = view?.environments ?? []
    const [envOverride, setEnvOverride] = useState<string | null>(null)
    const selected =
        environments.find((entry) => entry.id === envOverride) ??
        environments[0]
    const selectedId = selected?.id ?? ''

    // Reseed the draft when the project, the editing environment or the
    // server grid (its hash) changes. Adjusting state during render is
    // React's sanctioned pattern for "prop changed"; no effect needed.
    const seedKey =
        view === undefined ? 'none' : `${projectId}:${selectedId}:${view.hash}`
    const [seed, setSeed] = useState(seedKey)
    const [draftRows, setDraftRows] = useState<EditableMatrixRow[]>([])
    const [preview, setPreview] = useState<{
        result: MatrixPreview
        fingerprint: string
    } | null>(null)
    const [copyPreview, setCopyPreview] = useState<MatrixCopyResult | null>(
        null
    )
    const [confirmingCopy, setConfirmingCopy] = useState(false)
    const [saveProblem, setSaveProblem] = useState<SaveProblem>(null)
    const [newKey, setNewKey] = useState('')
    const [copyFrom, setCopyFrom] = useState<string | null>(null)
    const [copyTo, setCopyTo] = useState<string | null>(null)

    if (seedKey !== seed) {
        setSeed(seedKey)
        setDraftRows(
            view === undefined || selectedId === ''
                ? []
                : editableRowsFromView(view, selectedId)
        )
        setPreview(null)
        setCopyPreview(null)
        setSaveProblem(null)
    }

    const fingerprint = draftFingerprint(draftRows)
    const previewValid =
        preview !== null &&
        preview.fingerprint === fingerprint &&
        preview.result.environmentId === selectedId
    const previewStale = preview !== null && !previewValid
    const paused = selected?.paused ?? false
    const draftByKey = new Map(draftRows.map((row) => [row.key, row]))

    const fromId =
        copyFrom ??
        environments.find((entry) => entry.id !== selectedId)?.id ??
        ''
    const toId = copyTo ?? selectedId
    const copySummary =
        copyPreview === null ? null : copyPreviewSummary(copyPreview)

    const updateRow = (key: string, patch: Partial<EditableMatrixRow>) => {
        setDraftRows((rows) =>
            rows.map((row) => (row.key === key ? { ...row, ...patch } : row))
        )
    }

    const runPreview = async () => {
        if (selected === undefined) return
        try {
            const result = await previewMutation.mutateAsync({
                params: { projectId },
                body: {
                    environmentId: selected.id,
                    rows: toMatrixRowInputs(draftRows),
                },
            })
            setPreview({ result, fingerprint })
            setSaveProblem(null)
        } catch {
            // The mutation toast already said what failed.
        }
    }

    const runSave = async () => {
        if (selected === undefined || !previewValid || preview === null) return
        try {
            await saveMutation.mutateAsync({
                params: { projectId },
                body: {
                    environmentId: selected.id,
                    rows: toMatrixRowInputs(draftRows),
                    expectedHash: preview.result.hash,
                },
            })
            setPreview(null)
            setSaveProblem(null)
            // A typed secret value must not linger in this screen's state.
            setDraftRows((rows) =>
                rows.map((row) =>
                    row.isSecret ? { ...row, value: null } : row
                )
            )
        } catch (error) {
            const kind = declarativeErrorKind(error)
            if (kind === 'stale_hash') {
                // Never retry the same hash: force a fresh preview.
                setPreview(null)
                setSaveProblem('stale')
            } else if (kind === 'environment_paused') {
                setSaveProblem('paused')
            }
        }
    }

    const runCopyPreview = async () => {
        if (fromId === '' || toId === '' || fromId === toId) return
        try {
            const result = await copyMutation.mutateAsync({
                params: { projectId },
                body: {
                    fromEnvironmentId: fromId,
                    toEnvironmentId: toId,
                    dryRun: true,
                },
            })
            setCopyPreview(result)
        } catch {
            // The mutation toast already said what failed.
        }
    }

    const runCopyConfirm = async () => {
        if (copyPreview === null) return undefined
        await copyMutation.mutateAsync({
            params: { projectId },
            body: {
                fromEnvironmentId: fromId,
                toEnvironmentId: toId,
                dryRun: false,
            },
        })
        setCopyPreview(null)
    }

    const copyFromEnv = environments.find((entry) => entry.id === fromId)
    const copyToEnv = environments.find((entry) => entry.id === toId)

    return (
        <Panel
            title="Environment matrix"
            meta={
                view === undefined ? undefined : `Grid ${shortHash(view.hash)}`
            }
            description="Every variable in every environment. Secret cells show only a hash — a value is never read back. Preview a change before saving it."
            actions={
                environments.length > 0 ? (
                    <Field label="Editing environment" hideLabel>
                        <Select
                            value={selectedId === '' ? undefined : selectedId}
                            onValueChange={(value) => {
                                setEnvOverride(value)
                            }}
                            placeholder="Choose an environment"
                            options={environments.map((entry) => ({
                                value: entry.id,
                                label: entry.name,
                                ...(entry.paused
                                    ? { description: 'Paused' }
                                    : {}),
                            }))}
                            aria-label="Editing environment"
                        />
                    </Field>
                ) : undefined
            }
        >
            {pending ? (
                <div className="px-4 py-3">
                    <SkeletonRows rows={4} />
                </div>
            ) : failed ? (
                <div className="p-4">
                    <InlineAlert
                        tone="danger"
                        title="The matrix could not be read"
                    >
                        Nothing here is shown as empty on purpose: the read
                        failed, so the grid is unknown rather than blank.
                        {onRetry !== undefined ? (
                            <>
                                {' '}
                                <button
                                    type="button"
                                    className="text-primary font-medium underline-offset-2 hover:underline"
                                    onClick={onRetry}
                                >
                                    Try again
                                </button>
                            </>
                        ) : null}
                    </InlineAlert>
                </div>
            ) : view === undefined || environments.length === 0 ? (
                <EmptyState
                    title="No environments yet"
                    hint="This project has no environment to declare variables for. Create one, then its variables appear here as rows."
                />
            ) : (
                <div className="space-y-4">
                    {paused ? (
                        <div className="px-4 pt-4">
                            <InlineAlert
                                tone="warn"
                                title={`${selected?.name ?? 'This environment'} is paused`}
                            >
                                Paused environments accept no new values. Resume
                                it from Environment actions before saving here.
                            </InlineAlert>
                        </div>
                    ) : null}

                    {saveProblem === 'stale' ? (
                        <div className="px-4 pt-4">
                            <InlineAlert
                                tone="danger"
                                title="The matrix changed since the preview"
                            >
                                The save was refused and nothing was written.
                                Preview the current grid again, then save the
                                new preview.
                            </InlineAlert>
                        </div>
                    ) : null}
                    {saveProblem === 'paused' ? (
                        <div className="px-4 pt-4">
                            <InlineAlert
                                tone="danger"
                                title="This environment is paused"
                            >
                                The save was refused because{' '}
                                {selected?.name ?? 'the environment'} is paused.
                                Resume it, preview again, then save.
                            </InlineAlert>
                        </div>
                    ) : null}

                    {view.diagnostics.length > 0 ? (
                        <div className="px-4 pt-4">
                            <InlineAlert tone="warn" title="Matrix problems">
                                <ul className="list-disc pl-4">
                                    {view.diagnostics
                                        .slice(0, 5)
                                        .map((diagnostic, index) => (
                                            <li
                                                key={`${diagnostic.path}-${String(index)}`}
                                            >
                                                <span className="font-mono text-xs">
                                                    {diagnostic.path}
                                                </span>{' '}
                                                — {diagnostic.message}
                                            </li>
                                        ))}
                                </ul>
                            </InlineAlert>
                        </div>
                    ) : null}

                    <div className="overflow-x-auto">
                        <table className="w-full text-left text-sm">
                            <caption className="sr-only">
                                Declarative variables by environment for this
                                project
                            </caption>
                            <thead>
                                <tr className="border-border text-muted-foreground border-b text-xs">
                                    <th
                                        scope="col"
                                        className="px-4 py-2 font-medium"
                                    >
                                        Variable
                                    </th>
                                    {environments.map((entry) => (
                                        <th
                                            key={entry.id}
                                            scope="col"
                                            className="px-3 py-2 font-medium whitespace-nowrap"
                                        >
                                            <span className="inline-flex items-center gap-1.5">
                                                {entry.name}
                                                {entry.paused ? (
                                                    <Badge>Paused</Badge>
                                                ) : null}
                                            </span>
                                        </th>
                                    ))}
                                    <th
                                        scope="col"
                                        className="px-3 py-2 font-medium whitespace-nowrap"
                                    >
                                        Edit in {selected?.name ?? '—'}
                                    </th>
                                </tr>
                            </thead>
                            <tbody>
                                {view.rows.map((row) => {
                                    const draft = draftByKey.get(row.key)
                                    const metaCell =
                                        row.cells.find(
                                            (entry) =>
                                                entry.environmentId ===
                                                selectedId
                                        ) ?? row.cells[0]
                                    return (
                                        <tr
                                            key={row.key}
                                            className="border-border border-b align-top last:border-b-0"
                                        >
                                            <th
                                                scope="row"
                                                className="px-4 py-3 font-normal"
                                            >
                                                <span className="block font-mono text-sm font-medium break-all">
                                                    {row.key}
                                                </span>
                                                <span className="text-muted-foreground block text-xs">
                                                    {rowMeta(row, selectedId)}
                                                </span>
                                                {metaCell !== undefined &&
                                                allowedValuesLabel(metaCell) !==
                                                    '' ? (
                                                    <span className="text-muted-foreground block font-mono text-xs">
                                                        {allowedValuesLabel(
                                                            metaCell
                                                        )}
                                                    </span>
                                                ) : null}
                                            </th>
                                            {environments.map((entry) => {
                                                const cell = row.cells.find(
                                                    (candidate) =>
                                                        candidate.environmentId ===
                                                        entry.id
                                                )
                                                if (cell === undefined) {
                                                    return (
                                                        <td
                                                            key={entry.id}
                                                            className="px-3 py-3"
                                                        >
                                                            <StatusMark
                                                                tone="idle"
                                                                word="Missing"
                                                            />
                                                        </td>
                                                    )
                                                }
                                                const state = cellState(cell)
                                                return (
                                                    <td
                                                        key={entry.id}
                                                        className="px-3 py-3"
                                                    >
                                                        <StatusMark
                                                            tone={state.tone}
                                                            word={state.word}
                                                        />
                                                        <span className="text-muted-foreground mt-0.5 block max-w-40 truncate font-mono text-xs">
                                                            {state.display}
                                                        </span>
                                                        {state.problems.length >
                                                        0 ? (
                                                            <span className="text-fault block text-xs">
                                                                {
                                                                    state
                                                                        .problems[0]
                                                                }
                                                            </span>
                                                        ) : null}
                                                    </td>
                                                )
                                            })}
                                            <td className="min-w-56 px-3 py-3">
                                                {draft === undefined ? (
                                                    <span className="text-muted-foreground">
                                                        —
                                                    </span>
                                                ) : (
                                                    <div className="space-y-2">
                                                        <TextInput
                                                            mono={
                                                                !draft.isSecret
                                                            }
                                                            type={
                                                                draft.isSecret
                                                                    ? 'password'
                                                                    : 'text'
                                                            }
                                                            autoComplete="off"
                                                            spellCheck={false}
                                                            disabled={paused}
                                                            aria-label={`Value for ${row.key} in ${selected?.name ?? 'the selected environment'}`}
                                                            placeholder={
                                                                draft.isSecret
                                                                    ? 'Leave blank to keep the current secret'
                                                                    : 'Value'
                                                            }
                                                            value={
                                                                draft.value ??
                                                                ''
                                                            }
                                                            onChange={(
                                                                event
                                                            ) => {
                                                                updateRow(
                                                                    row.key,
                                                                    {
                                                                        value: event
                                                                            .target
                                                                            .value,
                                                                    }
                                                                )
                                                            }}
                                                        />
                                                        <div className="flex flex-wrap gap-x-4 gap-y-1">
                                                            <Checkbox
                                                                disabled={
                                                                    paused
                                                                }
                                                                checked={
                                                                    draft.required
                                                                }
                                                                onCheckedChange={(
                                                                    checked
                                                                ) => {
                                                                    updateRow(
                                                                        row.key,
                                                                        {
                                                                            required:
                                                                                checked,
                                                                        }
                                                                    )
                                                                }}
                                                                label="Required"
                                                                aria-label={`Required for ${row.key}`}
                                                            />
                                                            <Checkbox
                                                                disabled={
                                                                    paused
                                                                }
                                                                checked={
                                                                    draft.isSecret
                                                                }
                                                                onCheckedChange={(
                                                                    checked
                                                                ) => {
                                                                    updateRow(
                                                                        row.key,
                                                                        {
                                                                            isSecret:
                                                                                checked,
                                                                            // A newly-secret draft must not keep a plain-text value around.
                                                                            value: checked
                                                                                ? null
                                                                                : draft.value,
                                                                        }
                                                                    )
                                                                }}
                                                                label="Secret"
                                                                aria-label={`Secret for ${row.key}`}
                                                            />
                                                        </div>
                                                        <TextInput
                                                            mono
                                                            disabled={paused}
                                                            aria-label={`Allowed values for ${row.key}`}
                                                            placeholder="Allowed values, comma separated"
                                                            value={
                                                                draft.allowedValuesText
                                                            }
                                                            onChange={(
                                                                event
                                                            ) => {
                                                                updateRow(
                                                                    row.key,
                                                                    {
                                                                        allowedValuesText:
                                                                            event
                                                                                .target
                                                                                .value,
                                                                    }
                                                                )
                                                            }}
                                                        />
                                                    </div>
                                                )}
                                            </td>
                                        </tr>
                                    )
                                })}
                            </tbody>
                        </table>
                    </div>

                    {view.rows.length === 0 ? (
                        <EmptyState
                            title="No variables declared"
                            hint="Add a variable below, preview it, then save it into the selected environment."
                        />
                    ) : null}

                    <div className="border-border flex flex-wrap items-end gap-3 border-t px-4 py-3">
                        <Field
                            label="New variable"
                            hint={newRowProblem(
                                newKey,
                                draftRows.map((r) => r.key)
                            )}
                        >
                            <TextInput
                                mono
                                disabled={paused}
                                placeholder="NEW_VARIABLE"
                                value={newKey}
                                onChange={(event) => {
                                    setNewKey(event.target.value)
                                }}
                            />
                        </Field>
                        <Button
                            size="sm"
                            variant="secondary"
                            disabled={
                                paused ||
                                newRowProblem(
                                    newKey,
                                    draftRows.map((r) => r.key)
                                ) !== undefined
                            }
                            iconStart={<Plus aria-hidden />}
                            onClick={() => {
                                setDraftRows((rows) => [
                                    ...rows,
                                    blankEditableRow(newKey.trim()),
                                ])
                                setNewKey('')
                            }}
                        >
                            Add variable
                        </Button>
                    </div>

                    {preview !== null ? (
                        <div className="border-border border-t px-4 py-3">
                            <InlineAlert
                                tone={previewValid ? 'info' : 'warn'}
                                title={
                                    previewValid
                                        ? 'Preview — nothing saved yet'
                                        : 'Preview is out of date'
                                }
                            >
                                <p>
                                    {previewSummary(preview.result).text} ·
                                    preview{' '}
                                    {previewSummary(preview.result).shortHash}
                                    {previewStale
                                        ? '. The draft changed since this preview; preview again before saving.'
                                        : '.'}
                                </p>
                                <ul className="mt-1 list-disc pl-4">
                                    {preview.result.changes
                                        .slice(0, 8)
                                        .map((change) => (
                                            <li key={change.key}>
                                                <span className="font-mono text-xs">
                                                    {change.key}
                                                </span>{' '}
                                                — {change.action}
                                                {change.fields.length > 0
                                                    ? ` (${change.fields.join(', ')})`
                                                    : ''}
                                            </li>
                                        ))}
                                </ul>
                            </InlineAlert>
                        </div>
                    ) : null}

                    <div className="border-border flex flex-wrap items-center gap-2 border-t px-4 py-3">
                        <Button
                            variant="secondary"
                            loading={previewMutation.pending}
                            iconStart={<Eye aria-hidden />}
                            onClick={() => {
                                void runPreview()
                            }}
                        >
                            Preview diff
                        </Button>
                        <Button
                            variant="primary"
                            loading={saveMutation.pending}
                            disabled={!previewValid || paused}
                            iconStart={<Save aria-hidden />}
                            onClick={() => {
                                void runSave()
                            }}
                        >
                            Save matrix
                        </Button>
                        <span className="text-muted-foreground text-sm">
                            {paused
                                ? 'Resume the environment to save.'
                                : previewValid
                                  ? `Save sends preview hash ${preview.result?.hash.slice(0, 8) ?? ''}….`
                                  : 'Preview first — save is gated on that preview.'}
                        </span>
                    </div>

                    <div className="border-border space-y-3 border-t px-4 py-4">
                        <p className="font-medium">
                            Copy to another environment
                        </p>
                        <p className="text-muted-foreground text-sm">
                            A copy is a preview until you confirm it. The
                            preview shows names, counts and a hash only.
                        </p>
                        <div className="flex flex-wrap items-end gap-3">
                            <Field label="Copy from">
                                <Select
                                    value={fromId === '' ? undefined : fromId}
                                    onValueChange={(value) => {
                                        setCopyFrom(value)
                                        setCopyPreview(null)
                                    }}
                                    placeholder="Source environment"
                                    options={environments.map((entry) => ({
                                        value: entry.id,
                                        label: entry.name,
                                    }))}
                                    aria-label="Copy from environment"
                                />
                            </Field>
                            <Field label="Copy to">
                                <Select
                                    value={toId === '' ? undefined : toId}
                                    onValueChange={(value) => {
                                        setCopyTo(value)
                                        setCopyPreview(null)
                                    }}
                                    placeholder="Target environment"
                                    options={environments.map((entry) => ({
                                        value: entry.id,
                                        label: entry.name,
                                        ...(entry.paused
                                            ? { description: 'Paused' }
                                            : {}),
                                    }))}
                                    aria-label="Copy to environment"
                                />
                            </Field>
                            <Button
                                variant="secondary"
                                loading={copyMutation.pending}
                                disabled={
                                    fromId === '' ||
                                    toId === '' ||
                                    fromId === toId
                                }
                                iconStart={<Copy aria-hidden />}
                                onClick={() => {
                                    void runCopyPreview()
                                }}
                            >
                                Preview copy
                            </Button>
                        </div>
                        {copySummary !== null ? (
                            <InlineAlert
                                tone="info"
                                title="Copy preview — nothing copied yet"
                            >
                                <p>
                                    {copySummary.text} · target hash{' '}
                                    {copySummary.shortHash}
                                </p>
                                <ul className="mt-1 list-disc pl-4">
                                    {summarizeMatrixChanges(
                                        copyPreview?.changes ?? []
                                    ).total > 0
                                        ? (copyPreview?.changes ?? [])
                                              .slice(0, 8)
                                              .map((change) => (
                                                  <li key={change.key}>
                                                      <span className="font-mono text-xs">
                                                          {change.key}
                                                      </span>{' '}
                                                      — {change.action}
                                                  </li>
                                              ))
                                        : null}
                                </ul>
                                <div className="mt-2">
                                    <Button
                                        size="sm"
                                        variant="primary"
                                        onClick={() => {
                                            setConfirmingCopy(true)
                                        }}
                                    >
                                        Copy to{' '}
                                        {copyToEnv?.name ?? 'the target'}
                                    </Button>
                                </div>
                            </InlineAlert>
                        ) : null}
                        <p className="text-muted-foreground text-sm">
                            Copying from {copyFromEnv?.name ?? '—'} to{' '}
                            {copyToEnv?.name ?? '—'}.
                            {matrixChangeSummaryText(
                                summarizeMatrixChanges(
                                    copyPreview?.changes ?? []
                                )
                            ) === 'No changes' && copyPreview === null
                                ? ' Preview it to see the diff.'
                                : ''}
                        </p>
                    </div>
                </div>
            )}

            <ConfirmDialog
                open={confirmingCopy}
                onOpenChange={setConfirmingCopy}
                title={`Copy variables to ${copyToEnv?.name ?? 'the target environment'}?`}
                consequence={`Variables declared in ${copyFromEnv?.name ?? 'the source'} are copied into ${copyToEnv?.name ?? 'the target'}. ${copySummary?.text ?? ''} Secret values stay sealed and are never shown.`}
                confirmLabel={`Copy to ${copyToEnv?.name ?? 'target'}`}
                destructive={false}
                pending={copyMutation.pending}
                onConfirm={runCopyConfirm}
            />
        </Panel>
    )
}
