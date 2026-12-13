'use client'

import { useQueryClient } from '@tanstack/react-query'
import { useMemo, useState, type ReactNode } from 'react'

import {
    Button,
    DataTable,
    Field,
    FileDrop,
    InlineAlert,
    Select,
    Sheet,
    SheetContent,
    Textarea,
    errorMessage,
    notify,
    type DataTableColumn,
} from '@deployer/ui/dashboard'

import { orpc, orpcClient } from '@/lib/orpc'

import { readFileText } from '../models/download'
import { parseImport, type ImportFormat } from './import-parse'
import {
    chosenCounts,
    importSteps,
    planImport,
    type ConflictChoice,
    type PlanRow,
} from './import-plan'
import { useAllZoneRecords } from '../hooks/use-zones'

type FormatChoice = 'auto' | ImportFormat

type StepState = 'queued' | 'working' | 'done' | 'failed'

const FORMATS: readonly { value: FormatChoice; label: string }[] = [
    { value: 'auto', label: 'Detect the format' },
    { value: 'csv', label: 'CSV' },
    { value: 'bind', label: 'Zone file lines (BIND)' },
]

const ACTION_WORD: Record<PlanRow['action'], string> = {
    create: 'Create',
    skip: 'Skip',
    conflict: 'Conflict',
    invalid: 'Invalid',
    managed: 'Managed elsewhere',
}

/**
 * Import records into a zone from pasted text or a file: CSV, or BIND-like lines. Nothing is
 * written until the person has seen every line marked Create, Skip, Conflict or Invalid and has
 * accepted the count. Applying runs one record at a time and stops at the first provider error,
 * naming what was written and what remains.
 */
export function ImportSheet({
    providerId,
    zoneId,
    zoneName,
    onClose,
}: {
    providerId: string
    zoneId: string
    zoneName: string
    onClose: () => void
}) {
    const queryClient = useQueryClient()
    const all = useAllZoneRecords(providerId, zoneId)
    const [input, setInput] = useState('')
    const [checked, setChecked] = useState<string | null>(null)
    const [format, setFormat] = useState<FormatChoice>('auto')
    const [choices, setChoices] = useState<Record<string, ConflictChoice>>({})
    const [results, setResults] = useState<Record<string, StepState>>({})
    const [failures, setFailures] = useState<string[]>([])
    const [applying, setApplying] = useState(false)
    const [applied, setApplied] = useState(false)
    const [fileProblem, setFileProblem] = useState<string | null>(null)

    const existing = all.data?.records ?? null
    const existingUsable = all.data?.complete

    const parsed = useMemo(
        () =>
            checked === null
                ? null
                : parseImport(
                      checked,
                      zoneName,
                      format === 'auto' ? undefined : format
                  ),
        [checked, format, zoneName]
    )
    const plan = useMemo(
        () =>
            parsed === null || existing === null
                ? null
                : planImport(parsed.rows, existing),
        [parsed, existing]
    )
    const counts = plan === null ? null : chosenCounts(plan, choices)
    const steps = plan === null ? [] : importSteps(plan, choices)
    const toWrite = steps.length

    const check = () => {
        setChecked(input)
        setChoices({})
        setResults({})
        setFailures([])
        setApplied(false)
    }

    const apply = () => {
        if (plan === null || toWrite === 0) return
        const queue = importSteps(plan, choices)
        const queued: Record<string, StepState> = {}
        for (const step of queue) queued[step.key] = 'queued'
        setResults(queued)
        setFailures([])
        setApplying(true)
        setApplied(false)

        void (async () => {
            let ok = 0
            const failed: string[] = []
            let stopped = false
            for (const step of queue) {
                setResults((current) => ({ ...current, [step.key]: 'working' }))
                try {
                    if (step.kind === 'create') {
                        await orpcClient.network.createDnsRecord({
                            providerId,
                            zoneId,
                            ...step.body,
                        })
                    } else {
                        await orpcClient.network.updateDnsRecord({
                            providerId,
                            zoneId,
                            id: step.replaceId ?? '',
                            ...step.body,
                        })
                    }
                    ok += 1
                    setResults((current) => ({
                        ...current,
                        [step.key]: 'done',
                    }))
                } catch (error) {
                    failed.push(`${step.label} (${errorMessage(error)})`)
                    setResults((current) => ({
                        ...current,
                        [step.key]: 'failed',
                    }))
                    stopped = true
                    break
                }
            }
            setApplying(false)
            setApplied(true)
            setFailures(failed)
            void queryClient.invalidateQueries({
                queryKey: [orpc.network.key()],
            })
            if (failed.length === 0) {
                notify.success(
                    `Imported ${String(ok)} ${ok === 1 ? 'record' : 'records'} into ${zoneName}`
                )
            } else {
                notify.failure(
                    `Imported ${String(ok)} of ${String(queue.length)} records`,
                    new Error(
                        `${failed.join('; ')}${stopped ? `. ${String(queue.length - ok)} not applied.` : ''}`
                    )
                )
            }
        })()
    }

    const columns: DataTableColumn<PlanRow>[] = [
        {
            id: 'line',
            header: 'Line',
            align: 'end',
            width: '4.5rem',
            cell: (row) => (
                <span className="text-muted-foreground font-mono text-xs">
                    {String(row.line)}
                </span>
            ),
        },
        {
            id: 'record',
            header: 'Record',
            primary: true,
            cell: (row) => (
                <div className="space-y-0.5">
                    <span className="font-mono text-sm break-all">
                        {row.type === ''
                            ? row.content
                            : `${row.type} ${row.name}`}
                    </span>
                    {row.type === '' ? null : (
                        <span className="text-muted-foreground block font-mono text-xs break-all">
                            {row.content}
                        </span>
                    )}
                </div>
            ),
        },
        {
            id: 'result',
            header: 'Result',
            cell: (row) => {
                const state = results[row.key]
                if (state === undefined) {
                    return (
                        <span
                            className={
                                row.action === 'invalid'
                                    ? 'text-fault text-sm'
                                    : 'text-sm'
                            }
                        >
                            {ACTION_WORD[row.action]}
                        </span>
                    )
                }
                if (state === 'working')
                    return (
                        <span className="text-muted-foreground text-sm">
                            Writing
                        </span>
                    )
                if (state === 'done')
                    return <span className="text-live text-sm">Written</span>
                if (state === 'failed')
                    return <span className="text-fault text-sm">Failed</span>
                return (
                    <span className="text-muted-foreground text-sm">
                        Not applied
                    </span>
                )
            },
        },
        {
            id: 'why',
            header: 'What happens',
            cell: (row) =>
                row.action === 'conflict' ? (
                    <div className="flex flex-col gap-1">
                        <span className="text-muted-foreground text-xs">
                            {row.reason}
                        </span>
                        <Select
                            aria-label={`What to do with line ${String(row.line)}`}
                            value={choices[row.key] ?? 'skip'}
                            onValueChange={(next) => {
                                setChoices((current) => ({
                                    ...current,
                                    [row.key]:
                                        next === 'replace' ? 'replace' : 'skip',
                                }))
                            }}
                            options={[
                                {
                                    value: 'skip',
                                    label: 'Keep the existing record',
                                },
                                {
                                    value: 'replace',
                                    label: 'Replace it with this line',
                                },
                            ]}
                            disabled={applying || applied}
                            className="w-60"
                        />
                    </div>
                ) : (
                    <span className="text-muted-foreground text-sm">
                        {row.reason}
                    </span>
                ),
        },
    ]

    const readingExisting = all.data === undefined && !all.isError
    let footer: ReactNode
    if (applied) {
        footer = (
            <Button variant="primary" onClick={onClose}>
                Close
            </Button>
        )
    } else if (checked === null) {
        footer = (
            <>
                <Button onClick={onClose}>Cancel</Button>
                <Button
                    variant="primary"
                    disabled={input.trim() === ''}
                    onClick={check}
                >
                    Check the records
                </Button>
            </>
        )
    } else {
        footer = (
            <>
                <Button
                    disabled={applying}
                    onClick={() => {
                        setChecked(null)
                        setChoices({})
                    }}
                >
                    Back to the text
                </Button>
                <Button
                    variant="primary"
                    disabled={applying || toWrite === 0 || !existingUsable}
                    loading={applying}
                    onClick={apply}
                >
                    {toWrite === 0
                        ? 'Nothing to apply'
                        : `Apply ${String(toWrite)} ${toWrite === 1 ? 'change' : 'changes'}`}
                </Button>
            </>
        )
    }

    return (
        <Sheet
            open
            onOpenChange={(next) => {
                if (!next && !applying) onClose()
            }}
        >
            <SheetContent
                title="Import records"
                description={`Lines are checked against ${zoneName} before anything is written.`}
                size="xl"
                footer={footer}
            >
                {checked === null ? (
                    <div className="space-y-4">
                        <Field
                            label="Records to import"
                            hint="CSV with type,name,content,ttl,proxied, or zone-file lines such as www 300 IN CNAME example.com. Names are read as this zone's."
                        >
                            <Textarea
                                value={input}
                                onChange={(event) => {
                                    setInput(event.target.value)
                                }}
                                mono
                                rows={10}
                                spellCheck={false}
                                placeholder={
                                    'type,name,content,ttl,proxied\nA,@,203.0.113.10,auto,false'
                                }
                                disabled={applying}
                            />
                        </Field>
                        <div className="space-y-2">
                            <FileDrop
                                accept=".csv,.txt,.zone"
                                label="Or choose a file"
                                hint="A CSV or a zone file, up to 1 MB. It is read in your browser and not uploaded."
                                onFiles={(files) => {
                                    const file = files[0]
                                    if (file === undefined) return
                                    setFileProblem(null)
                                    readFileText(file).then(
                                        (text) => {
                                            setInput(text)
                                        },
                                        (error: unknown) => {
                                            setFileProblem(errorMessage(error))
                                        }
                                    )
                                }}
                            />
                            {fileProblem === null ? null : (
                                <InlineAlert
                                    tone="warn"
                                    title="The file could not be read"
                                >
                                    {fileProblem}
                                </InlineAlert>
                            )}
                        </div>
                        <Field
                            label="Format"
                            hint="Detection reads the first line: a header with commas is CSV."
                        >
                            <Select
                                value={format}
                                onValueChange={(next) => {
                                    const chosen = FORMATS.find(
                                        (entry) => entry.value === next
                                    )
                                    if (chosen !== undefined)
                                        setFormat(chosen.value)
                                }}
                                options={FORMATS.map((entry) => ({
                                    value: entry.value,
                                    label: entry.label,
                                }))}
                            />
                        </Field>
                        <p className="text-muted-foreground text-sm">
                            Types this platform does not write (MX, SRV, CAA and
                            the rest) are listed and skipped, never written
                            over.
                        </p>
                    </div>
                ) : (
                    <div className="space-y-4">
                        {all.isError ? (
                            <InlineAlert
                                tone="danger"
                                title="The zone’s records could not be read"
                            >
                                A duplicate cannot be spotted without them, so
                                nothing can be imported right now.{' '}
                                {errorMessage(all.error)}
                            </InlineAlert>
                        ) : readingExisting ? (
                            <p
                                className="text-muted-foreground text-sm"
                                role="status"
                            >
                                Reading the zone’s records to spot what already
                                exists
                            </p>
                        ) : !all.data.complete ? (
                            <InlineAlert
                                tone="warn"
                                title="Only part of the zone was read"
                            >
                                {all.data.failure ??
                                    'The zone holds more records than were read, so a duplicate could be missed. Nothing can be imported until the whole zone is read.'}
                            </InlineAlert>
                        ) : null}

                        {plan === null || counts === null ? null : (
                            <>
                                <div
                                    className="flex flex-wrap gap-x-4 gap-y-1 text-sm"
                                    role="status"
                                >
                                    <span>{`${String(counts.create)} to create`}</span>
                                    <span>{`${String(counts.replace)} to replace`}</span>
                                    <span>{`${String(counts.skip)} skipped`}</span>
                                    <span>{`${String(counts.invalid)} invalid`}</span>
                                    <span>{`${String(counts.managed)} managed elsewhere`}</span>
                                    <span className="text-muted-foreground">{`Read as ${parsed?.format === 'csv' ? 'CSV' : 'zone-file lines'}`}</span>
                                </div>
                                {counts.invalid > 0 ? (
                                    <InlineAlert
                                        tone="warn"
                                        title={`${String(counts.invalid)} lines cannot be used`}
                                    >
                                        They are named below with the reason.
                                        The rest can still be applied.
                                    </InlineAlert>
                                ) : null}
                                <DataTable<PlanRow>
                                    caption={`Records to import into ${zoneName}`}
                                    rows={plan.rows}
                                    getRowId={(row) => row.key}
                                    columns={columns}
                                    maxHeight="none"
                                    minWidth={620}
                                    empty={
                                        <p className="text-muted-foreground p-4 text-sm">
                                            The text had no lines that read as
                                            records.
                                        </p>
                                    }
                                />
                            </>
                        )}

                        {applied ? (
                            failures.length === 0 ? (
                                <InlineAlert
                                    tone="info"
                                    title="Every line was written"
                                >
                                    The zone on screen updates when the records
                                    are read again.
                                </InlineAlert>
                            ) : (
                                <InlineAlert
                                    tone="danger"
                                    title="Stopped at a provider error"
                                >
                                    {`${failures.join('; ')}. The lines marked Not applied were not written; fix the error and import them again.`}
                                </InlineAlert>
                            )
                        ) : null}
                    </div>
                )}
            </SheetContent>
        </Sheet>
    )
}
