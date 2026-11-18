'use client'

import { X } from 'lucide-react'
import { useState } from 'react'

import { Button } from '@n0safe-labs/ui/components/shadcn/button'
import { Input } from '@n0safe-labs/ui/components/shadcn/input'

import { ConfirmDestructive, Form, FormField } from '@/components/forms'
import {
    useCloudflareDeleteRecord,
    useCloudflareUpdateRecord,
} from '@/domains/dns-providers/hooks'
import { notify } from '@/lib/notify'

import {
    bulkSummary,
    patchBody,
    type BulkResult,
    type ZoneRecordShape,
} from '../_utils/records'

type Mode = null | 'ttl' | 'delete'

function messageOf(error: unknown): string {
    return error instanceof Error && error.message
        ? error.message
        : 'The provider refused the change.'
}

function labelOf(record: ZoneRecordShape): string {
    return `${record.type} ${record.name}`
}

/**
 * Bulk actions over the selected records of one zone (`?sel=`, `wave-3/17`).
 *
 * The API writes one record per call, so this loops and reports **per item**:
 * a partial success says how many landed and names each failure. A selection is
 * page-scoped because the read is (`use-table-selection` prunes against it),
 * and a record whose type the writer cannot edit is never selectable.
 *
 * No delete-then-recreate: a TTL change is the row's own `PATCH` body
 * (`patchBody`), so the record keeps its id and its type.
 */
export function ZoneRecordsBulkBar({
    providerId,
    zoneId,
    zoneName,
    selected,
    matchingCount,
    maxSelection,
    onClearSelection,
    onSelectAllMatching,
    onApplied,
}: {
    providerId: string
    zoneId: string
    zoneName: string
    selected: readonly ZoneRecordShape[]
    /** Records the current read and filter match, for "select all". */
    matchingCount: number
    maxSelection: number
    onClearSelection: () => void
    onSelectAllMatching: () => void
    /** Ids that were written; the caller drops them from the selection. */
    onApplied: (ids: string[]) => void
}) {
    const update = useCloudflareUpdateRecord()
    const remove = useCloudflareDeleteRecord()
    const [mode, setMode] = useState<Mode>(null)
    const [ttl, setTtl] = useState('')
    const [running, setRunning] = useState(false)
    const [results, setResults] = useState<readonly BulkResult[]>([])

    if (selected.length === 0) return null

    const capped = matchingCount > maxSelection
    const pending = running || update.isPending || remove.isPending

    function settle(
        conflictFree: readonly BulkResult[],
        done: string,
        partial: string
    ): void {
        const { ok, failed } = bulkSummary(conflictFree)
        if (ok > 0) {
            onApplied(
                conflictFree
                    .filter((result) => result.error === null)
                    .map((result) => result.id)
            )
            notify.done(done, `${String(ok)} written in ${zoneName}.`)
        }
        setResults(conflictFree)
        if (failed.length > 0) {
            notify.failed(
                partial,
                failed[0]?.error ?? 'The provider refused the change.'
            )
        }
    }

    async function applyTtl(seconds: number) {
        setRunning(true)
        const outcomes: BulkResult[] = []
        try {
            for (const record of selected) {
                const body = patchBody(record, { ttl: seconds })
                if (body === null) {
                    outcomes.push({
                        id: record.id,
                        label: labelOf(record),
                        error: 'this type is not editable here',
                    })
                    continue
                }
                try {
                    await update.mutateAsync({
                        params: { providerId, zoneId, id: record.id },
                        body,
                    })
                    outcomes.push({
                        id: record.id,
                        label: labelOf(record),
                        error: null,
                    })
                } catch (error) {
                    outcomes.push({
                        id: record.id,
                        label: labelOf(record),
                        error: messageOf(error),
                    })
                }
            }
            const verb =
                seconds === 1
                    ? 'Automatic TTL set'
                    : `TTL set to ${String(seconds)} s`
            settle(
                outcomes,
                `${verb} on ${String(selected.length)} record${selected.length === 1 ? '' : 's'}`,
                'Some records were not updated'
            )
            setMode(null)
            setTtl('')
        } finally {
            setRunning(false)
        }
    }

    async function applyDelete() {
        setRunning(true)
        const outcomes: BulkResult[] = []
        try {
            for (const record of selected) {
                try {
                    await remove.mutateAsync({
                        params: { providerId, zoneId, id: record.id },
                    })
                    outcomes.push({
                        id: record.id,
                        label: labelOf(record),
                        error: null,
                    })
                } catch (error) {
                    outcomes.push({
                        id: record.id,
                        label: labelOf(record),
                        error: messageOf(error),
                    })
                }
            }
            const summary = bulkSummary(outcomes)
            // Nothing landed: the dialog shows the refusal, so no toast repeats it.
            if (summary.ok === 0) {
                setResults(outcomes)
                throw new Error(
                    outcomes[0]?.error ?? 'The provider refused every delete.'
                )
            }
            settle(
                outcomes,
                `Deleted ${String(summary.ok)} of ${String(selected.length)} selected record${selected.length === 1 ? '' : 's'}`,
                'Some records were not deleted'
            )
            setMode(null)
        } finally {
            setRunning(false)
        }
    }

    const failures = results.filter((result) => result.error !== null)
    const preview = selected
        .slice(0, 3)
        .map((record) => labelOf(record))
        .join(', ')
    const more = selected.length - Math.min(selected.length, 3)

    return (
        <div className="border-border/60 bg-muted/30 space-y-2 border-b px-3 py-2 text-sm">
            <div className="flex flex-wrap items-center gap-2">
                <p>
                    <span className="tabular-nums">{selected.length}</span> of{' '}
                    <span className="tabular-nums">{matchingCount}</span>{' '}
                    records on this page selected
                </p>
                {selected.length < matchingCount ? (
                    <Button
                        type="button"
                        variant="link"
                        size="sm"
                        className="h-auto p-0"
                        onClick={onSelectAllMatching}
                    >
                        {capped
                            ? `Select first ${String(maxSelection)} of ${String(matchingCount)}`
                            : `Select all ${String(matchingCount)}`}
                    </Button>
                ) : null}
                <div className="ml-auto flex flex-wrap items-center gap-1.5">
                    <Button
                        type="button"
                        size="sm"
                        variant="outline"
                        aria-expanded={mode === 'ttl'}
                        disabled={pending}
                        onClick={() => {
                            setMode((current) =>
                                current === 'ttl' ? null : 'ttl'
                            )
                        }}
                    >
                        Set TTL
                    </Button>
                    <Button
                        type="button"
                        size="sm"
                        variant="destructive"
                        disabled={pending}
                        onClick={() => {
                            setMode('delete')
                        }}
                    >
                        Delete
                    </Button>
                    <Button
                        type="button"
                        size="icon-sm"
                        variant="ghost"
                        aria-label="Clear selection"
                        disabled={pending}
                        onClick={onClearSelection}
                    >
                        <X aria-hidden />
                    </Button>
                </div>
            </div>

            {mode === 'ttl' ? (
                <Form
                    pending={pending}
                    onSubmit={() => {
                        const trimmed = ttl.trim()
                        const seconds = trimmed === '' ? 1 : Number(trimmed)
                        if (!Number.isInteger(seconds) || seconds < 1) return
                        void applyTtl(seconds)
                    }}
                    className="flex flex-wrap items-end gap-2"
                >
                    <div className="w-40">
                        <FormField
                            label="TTL for all selected"
                            hint="Seconds. Empty or 1 means automatic."
                            validate={(value) => {
                                const trimmed = value.trim()
                                if (trimmed === '') return undefined
                                const parsed = Number(trimmed)
                                return Number.isInteger(parsed) && parsed >= 1
                                    ? undefined
                                    : 'TTL is a whole number of seconds, 1 or more.'
                            }}
                        >
                            <Input
                                value={ttl}
                                inputMode="numeric"
                                autoComplete="off"
                                placeholder="auto"
                                disabled={pending}
                                onChange={(event) => {
                                    setTtl(event.target.value)
                                }}
                            />
                        </FormField>
                    </div>
                    <Button type="submit" size="sm" disabled={pending}>
                        {pending ? 'Writing…' : 'Apply TTL'}
                    </Button>
                    <Button
                        type="button"
                        size="sm"
                        variant="ghost"
                        disabled={pending}
                        onClick={() => {
                            setMode(null)
                            setTtl('')
                        }}
                    >
                        Cancel
                    </Button>
                </Form>
            ) : null}

            <ConfirmDestructive
                level="consequence"
                open={mode === 'delete'}
                onOpenChange={(open) => {
                    if (!open) setMode(null)
                }}
                title={`Delete ${String(selected.length)} record${selected.length === 1 ? '' : 's'} from ${zoneName}`}
                objectName={`${String(selected.length)} record${selected.length === 1 ? '' : 's'}`}
                confirmLabel={`Delete ${String(selected.length)} record${selected.length === 1 ? '' : 's'}`}
                consequence={
                    <span>
                        every selected name stops resolving through this zone:{' '}
                        <code className="font-mono">{preview}</code>
                        {more > 0 ? ` and ${String(more)} more` : ''}. Nothing
                        is recreated afterwards.
                    </span>
                }
                pending={pending}
                onConfirm={applyDelete}
            />

            {failures.length === 0 ? null : (
                <ul
                    role="alert"
                    className="text-destructive space-y-0.5 text-xs"
                >
                    {failures.map((failure) => (
                        <li key={failure.id}>
                            <span className="font-mono">{failure.label}</span> —{' '}
                            {failure.error}
                        </li>
                    ))}
                </ul>
            )}
        </div>
    )
}
