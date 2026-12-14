'use client'

import { useEffect, useMemo, useState } from 'react'

import {
    Badge,
    Button,
    Checkbox,
    FormSheet,
    InlineAlert,
    Textarea,
    errorMessage,
} from '@deployer/ui/dashboard'

import {
    useApplyVariablesImport,
    useDeleteVariables,
    usePreviewVariableDelete,
    usePreviewVariablesImport,
} from '@/domains/service-runtime/hooks'
import {
    dryRunEnvImport,
    type EnvImportItemState,
    type ServiceVariable,
} from '@/domains/service-runtime/variables'

const MASK = '••••••••••••'

const STATE_LABEL: Record<EnvImportItemState, string> = {
    new: 'New',
    changed: 'Changed',
    unchanged: 'Unchanged',
    invalid: 'Invalid',
}

/**
 * Paste a `.env` blob, see a per-key dry run, confirm only the keys to write.
 *
 * Two previews, honestly labelled: the LOCAL classification (shared grammar
 * against the rows this screen already loaded — a stored secret is masked
 * there, so its state is provisional) and the SERVER preview
 * (`previewVariablesImport`, which compares the decrypted stored rows and
 * echoes no value). Apply re-sends the pasted text plus the checked keys;
 * the server re-parses it and refuses any confirmed key it cannot find.
 */
export function EnvImportSheet({
    serviceId,
    environmentId,
    environmentName,
    rows,
    open,
    onOpenChange,
}: {
    serviceId: string
    environmentId: string
    environmentName: string
    rows: readonly ServiceVariable[]
    open: boolean
    onOpenChange: (open: boolean) => void
}) {
    const [text, setText] = useState('')
    const [checkedState, setCheckedState] = useState<{
        signature: string
        checked: ReadonlySet<string>
    } | null>(null)
    const [serverCheckedAt, setServerCheckedAt] = useState<string | null>(null)
    const preview = usePreviewVariablesImport(serviceId, environmentId)
    const apply = useApplyVariablesImport(serviceId, environmentId)

    const local = useMemo(() => dryRunEnvImport(text, rows), [text, rows])
    const serverItems = useMemo(() => {
        if (serverCheckedAt !== text || preview.data === undefined) return null
        return new Map(preview.data.items.map((item) => [item.key, item]))
    }, [preview.data, serverCheckedAt, text])

    const stateOf = (key: string, localState: EnvImportItemState) =>
        serverItems?.get(key)?.state ?? localState

    // Default the selection to every new/changed key whenever the blob
    // changes; the operator then unchecks anything they do not mean to write.
    const selectableSignature = useMemo(
        () =>
            local.items
                .filter((item) => item.state !== 'unchanged')
                .map((item) => item.key)
                .join('\u0000'),
        [local.items]
    )
    const defaultChecked = useMemo(
        () =>
            new Set(
                selectableSignature === ''
                    ? []
                    : selectableSignature.split('\u0000')
            ),
        [selectableSignature]
    )
    const checked =
        checkedState?.signature === selectableSignature
            ? checkedState.checked
            : defaultChecked
    const setChecked = (
        update:
            | ReadonlySet<string>
            | ((previous: ReadonlySet<string>) => ReadonlySet<string>)
    ) => {
        setCheckedState({
            signature: selectableSignature,
            checked:
                typeof update === 'function' ? update(checked) : update,
        })
    }

    const close = (next: boolean) => {
        if (!next) {
            setText('')
            setChecked(new Set())
            setServerCheckedAt(null)
            preview.reset()
        }
        onOpenChange(next)
    }

    const summary = serverItems
        ? {
              new: preview.data?.summary.new ?? 0,
              changed: preview.data?.summary.changed ?? 0,
              unchanged: preview.data?.summary.unchanged ?? 0,
              invalid: preview.data?.summary.invalid ?? local.invalid.length,
          }
        : local.summary

    return (
        <FormSheet
            open={open}
            onOpenChange={close}
            title="Paste a .env file"
            description={`Dry run first: nothing is written until you confirm the keys. Imported into ${environmentName} as service variables.`}
            submitLabel={
                checked.size > 0
                    ? `Import ${String(checked.size)} confirmed ${checked.size === 1 ? 'variable' : 'variables'}`
                    : 'Import variables'
            }
            pending={apply.pending}
            submitDisabled={checked.size === 0}
            size="lg"
            onSubmit={(event) => {
                event.preventDefault()
                apply.mutate(
                    { text, keys: [...checked] },
                    {
                        onSuccess: () => {
                            close(false)
                        },
                    }
                )
            }}
            error={
                apply.error
                    ? errorMessage(apply.error)
                    : preview.error
                      ? `Server preview refused: ${errorMessage(preview.error)}`
                      : undefined
            }
        >
            <div className="space-y-4">
                <Textarea
                    value={text}
                    onChange={(event) => {
                        setText(event.target.value)
                    }}
                    mono
                    rows={8}
                    spellCheck={false}
                    autoComplete="off"
                    placeholder={
                        'API_URL=https://api.example.com\nSESSION_SECRET=change-me'
                    }
                    aria-label="Contents of the .env file"
                />

                {text.trim() === '' ? (
                    <p className="text-muted-foreground text-sm">
                        Paste your file above to see, per key, what is new,
                        changed or unchanged — before anything is imported.
                    </p>
                ) : (
                    <div className="space-y-3" aria-live="polite">
                        <p className="text-sm">
                            <span className="font-medium tabular-nums">
                                {local.items.length + local.invalid.length}
                            </span>{' '}
                            lines:{' '}
                            <span className="tabular-nums">{summary.new}</span>{' '}
                            new,{' '}
                            <span className="tabular-nums">
                                {summary.changed}
                            </span>{' '}
                            changed,{' '}
                            <span className="tabular-nums">
                                {summary.unchanged}
                            </span>{' '}
                            unchanged,{' '}
                            <span className="tabular-nums">
                                {summary.invalid}
                            </span>{' '}
                            invalid.
                            {serverItems
                                ? ' Server preview applied — stored secrets were compared server-side.'
                                : ' Local preview only: a stored secret cannot be compared here — run the server preview for the authoritative states.'}
                        </p>

                        <div className="flex flex-wrap items-center gap-2">
                            <Button
                                type="button"
                                size="sm"
                                loading={preview.isPending}
                                onClick={() => {
                                    preview.mutate(text, {
                                        onSuccess: () => {
                                            setServerCheckedAt(text)
                                        },
                                    })
                                }}
                            >
                                Preview on server
                            </Button>
                            {serverItems ? (
                                <Badge className="bg-muted">
                                    Server preview
                                </Badge>
                            ) : null}
                        </div>

                        {local.duplicates.length > 0 ? (
                            <InlineAlert tone="warn" title="Repeated keys">
                                {local.duplicates.join(', ')} appear more than
                                once. The last value wins.
                            </InlineAlert>
                        ) : null}

                        {local.items.length > 0 ? (
                            <div className="border-border max-h-72 overflow-y-auto rounded-md border">
                                <table className="w-full text-sm">
                                    <caption className="sr-only">
                                        Dry run for the pasted .env file
                                    </caption>
                                    <thead>
                                        <tr className="text-muted-foreground text-left">
                                            <th className="px-3 py-2 font-medium">
                                                <span className="sr-only">
                                                    Import
                                                </span>
                                            </th>
                                            <th className="px-3 py-2 font-medium">
                                                Name
                                            </th>
                                            <th className="px-3 py-2 font-medium">
                                                State
                                            </th>
                                            <th className="px-3 py-2 font-medium">
                                                Incoming value
                                            </th>
                                            <th className="px-3 py-2 font-medium">
                                                Line
                                            </th>
                                        </tr>
                                    </thead>
                                    <tbody>
                                        {local.items.map((item) => {
                                            const state = stateOf(
                                                item.key,
                                                item.state
                                            )
                                            const selectable =
                                                state !== 'unchanged'
                                            return (
                                                <tr
                                                    key={item.key}
                                                    className="border-border border-t"
                                                >
                                                    <td className="px-3 py-2">
                                                        <Checkbox
                                                            checked={
                                                                selectable &&
                                                                checked.has(
                                                                    item.key
                                                                )
                                                            }
                                                            disabled={
                                                                !selectable
                                                            }
                                                            onCheckedChange={(
                                                                next
                                                            ) => {
                                                                setChecked(
                                                                    (prev) => {
                                                                        const set =
                                                                            new Set(
                                                                                prev
                                                                            )
                                                                        if (
                                                                            next
                                                                        )
                                                                            set.add(
                                                                                item.key
                                                                            )
                                                                        else
                                                                            set.delete(
                                                                                item.key
                                                                            )
                                                                        return set
                                                                    }
                                                                )
                                                            }}
                                                            aria-label={`Import ${item.key}`}
                                                        />
                                                    </td>
                                                    <td className="px-3 py-2 font-mono">
                                                        {item.key}
                                                        {item.secret ? (
                                                            <span className="text-muted-foreground ml-2 text-xs">
                                                                secret
                                                            </span>
                                                        ) : null}
                                                    </td>
                                                    <td className="px-3 py-2">
                                                        <Badge
                                                            className={
                                                                state ===
                                                                'changed'
                                                                    ? 'border-fault/40 text-fault'
                                                                    : state ===
                                                                        'unchanged'
                                                                      ? 'bg-muted'
                                                                      : undefined
                                                            }
                                                        >
                                                            {STATE_LABEL[state]}
                                                        </Badge>
                                                    </td>
                                                    <td className="max-w-[12rem] truncate px-3 py-2 font-mono">
                                                        {item.secret
                                                            ? MASK
                                                            : item.value === ''
                                                              ? 'Empty'
                                                              : item.value}
                                                    </td>
                                                    <td className="tabular-nums px-3 py-2">
                                                        {item.line}
                                                    </td>
                                                </tr>
                                            )
                                        })}
                                    </tbody>
                                </table>
                            </div>
                        ) : null}

                        {local.invalid.length > 0 ? (
                            <InlineAlert
                                tone="danger"
                                title={`${String(local.invalid.length)} invalid ${local.invalid.length === 1 ? 'line' : 'lines'} — never imported`}
                            >
                                <ul className="space-y-1">
                                    {local.invalid.slice(0, 8).map((entry) => (
                                        <li key={entry.line}>
                                            Line {entry.line}: {entry.reason} (
                                            {entry.text})
                                        </li>
                                    ))}
                                </ul>
                            </InlineAlert>
                        ) : null}
                    </div>
                )}
            </div>
        </FormSheet>
    )
}

/**
 * Bulk delete with a server referrer check. The preview runs once when the
 * dialog opens (no polling): keys it reports as blocked — named with every
 * referrer — disable the confirm, and the delete endpoint re-checks and
 * refuses the whole request if a reference appeared in between.
 */
export function BulkDeleteSheet({
    serviceId,
    environmentId,
    environmentName,
    selectedRows,
    open,
    onOpenChange,
    onDeleted,
}: {
    serviceId: string
    environmentId: string
    environmentName: string
    selectedRows: readonly ServiceVariable[]
    open: boolean
    onOpenChange: (open: boolean) => void
    onDeleted: () => void
}) {
    const preview = usePreviewVariableDelete(serviceId, environmentId)
    const remove = useDeleteVariables(serviceId, environmentId)
    const ids = useMemo(() => selectedRows.map((row) => row.id), [selectedRows])
    const idsSignature = ids.join('\u0000')

    useEffect(() => {
        if (open && ids.length > 0) {
            preview.mutate(ids)
        }
        // One preview per opening/selection — deliberately not a refetch loop.
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [open, idsSignature])

    const items = preview.data?.items
    const blocked = (items ?? []).filter((item) => item.blocked)
    const canConfirm =
        items !== undefined && blocked.length === 0 && ids.length > 0

    const close = (next: boolean) => {
        if (!next) preview.reset()
        onOpenChange(next)
    }

    return (
        <FormSheet
            open={open}
            onOpenChange={close}
            title={`Delete ${String(ids.length)} ${ids.length === 1 ? 'variable' : 'variables'}?`}
            description={`These service variables will be removed from ${environmentName}. The running service keeps its values until it restarts.`}
            submitLabel={`Delete ${String(ids.length)} ${ids.length === 1 ? 'variable' : 'variables'}`}
            pending={remove.pending}
            submitDisabled={!canConfirm}
            error={
                remove.error
                    ? errorMessage(remove.error)
                    : preview.error
                      ? errorMessage(preview.error)
                      : undefined
            }
            onSubmit={(event) => {
                event.preventDefault()
                if (!canConfirm) return
                remove.mutate(ids, {
                    onSuccess: () => {
                        onDeleted()
                        close(false)
                    },
                })
            }}
        >
            <div className="space-y-3">
                {preview.isPending ? (
                    <p className="text-sm">
                        Checking who still references these variables…
                    </p>
                ) : preview.error ? (
                    <InlineAlert tone="danger" title="Referrer check failed">
                        {errorMessage(preview.error)} The delete stays disabled
                        until the check succeeds — a key that another service
                        references must never be removed silently.
                    </InlineAlert>
                ) : items ? (
                    <>
                        <p className="text-sm">
                            Will be removed:{' '}
                            {items.map((item) => item.key).join(', ')}
                        </p>
                        {blocked.length > 0 ? (
                            <InlineAlert
                                tone="danger"
                                title="Still referenced — deletion refused"
                            >
                                <ul className="space-y-1">
                                    {blocked.map((item) => (
                                        <li key={item.id}>
                                            <span className="font-mono">
                                                {item.key}
                                            </span>{' '}
                                            is referenced by{' '}
                                            {item.referrers
                                                .map(
                                                    (r) =>
                                                        `${r.serviceName} (${r.key})`
                                                )
                                                .join(', ')}
                                        </li>
                                    ))}
                                </ul>
                            </InlineAlert>
                        ) : (
                            <p className="text-sm">
                                No other variable references these keys.
                            </p>
                        )}
                    </>
                ) : (
                    <p className="text-sm">
                        Will be removed:{' '}
                        {selectedRows.map((row) => row.key).join(', ')}
                    </p>
                )}
            </div>
        </FormSheet>
    )
}
