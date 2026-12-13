'use client'

import { useState } from 'react'

import {
    Bytes,
    Checkbox,
    Field,
    FormSheet,
    InlineAlert,
    KeyValueList,
    TextInput,
} from '@deployer/ui/dashboard'

import { useRegistryGc } from '@/domains/builds/hooks'
import { gcSummary, groupGcCandidates } from '@/domains/builds/model'

const KEEP_LAST_MIN = 1
const KEEP_LAST_MAX = 50
const OLDER_THAN_MIN = 1
const OLDER_THAN_MAX = 3_650

function wholeNumber(value: string, min: number, max: number): number | null {
    if (!/^\d+$/.test(value.trim())) return null
    const parsed = Number(value)
    return parsed >= min && parsed <= max ? parsed : null
}

/**
 * Retention/GC for one project's registry.
 *
 * The plan is the default: `dryRun` starts checked, and a real collection is an
 * explicit second choice. The result always shows candidates, deleted, refused
 * and reclaimed; a null reclaimed size is a dash, never 0.
 */
export function RegistryGcDialog({
    projectId,
    open,
    onOpenChange,
}: {
    projectId: string
    open: boolean
    onOpenChange: (open: boolean) => void
}) {
    const [dryRun, setDryRun] = useState(true)
    const [keepLast, setKeepLast] = useState('5')
    const [olderThanDays, setOlderThanDays] = useState('')
    const gc = useRegistryGc()

    const keep = wholeNumber(keepLast, KEEP_LAST_MIN, KEEP_LAST_MAX)
    const age =
        olderThanDays.trim() === ''
            ? null
            : wholeNumber(olderThanDays, OLDER_THAN_MIN, OLDER_THAN_MAX)
    const keepError =
        keep === null
            ? `Enter a whole number from ${String(KEEP_LAST_MIN)} to ${String(KEEP_LAST_MAX)}.`
            : undefined
    const ageError =
        olderThanDays.trim() !== '' && age === null
            ? `Enter ${String(OLDER_THAN_MIN)} to ${String(OLDER_THAN_MAX)} days, or leave it empty.`
            : undefined
    const summary = gc.data === undefined ? null : gcSummary(gc.data)
    const groups =
        gc.data === undefined ? [] : groupGcCandidates(gc.data.candidates)

    return (
        <FormSheet
            open={open}
            onOpenChange={onOpenChange}
            title="Collect registry tags"
            description="A retention plan for this project's repository. The plan is the default; nothing is deleted until you turn the dry run off and submit again."
            submitLabel={dryRun ? 'Preview collection' : 'Delete selected tags'}
            pending={gc.pending}
            submitDisabled={keepError !== undefined || ageError !== undefined}
            error={
                gc.error === null
                    ? undefined
                    : gc.error instanceof Error
                      ? gc.error.message
                      : String(gc.error)
            }
            onSubmit={(event) => {
                event.preventDefault()
                if (keep === null || ageError !== undefined) return
                gc.mutate({
                    projectId,
                    dryRun,
                    keepLast: keep,
                    olderThanDays: age,
                })
            }}
        >
            <Checkbox
                checked={dryRun}
                onCheckedChange={setDryRun}
                label="Plan only (dry run)"
                description="List the candidates and delete nothing. This is the safe default."
            />
            <Field
                label="Keep the newest"
                hint="At least one tag per repository, at most 50."
                error={keepError}
                required
            >
                <TextInput
                    mono
                    inputMode="numeric"
                    value={keepLast}
                    onChange={(event) => {
                        setKeepLast(event.target.value)
                    }}
                    autoComplete="off"
                />
            </Field>
            <Field
                label="Also delete tags older than"
                optional
                hint="Days. Leave empty to keep the age rule off."
                error={ageError}
            >
                <TextInput
                    mono
                    inputMode="numeric"
                    value={olderThanDays}
                    onChange={(event) => {
                        setOlderThanDays(event.target.value)
                    }}
                    autoComplete="off"
                />
            </Field>

            {dryRun ? null : (
                <InlineAlert tone="warn" title="This is a real collection">
                    Every candidate below is deleted from the registry. Run the
                    plan first and read what it selects; a deleted tag cannot be
                    restored from here.
                </InlineAlert>
            )}

            {summary === null ? null : (
                <div className="space-y-3">
                    {summary.registryError === null ? null : (
                        <InlineAlert
                            tone="danger"
                            title="The registry reported a problem"
                        >
                            {summary.registryError}
                        </InlineAlert>
                    )}
                    <div className="border-border rounded-lg border p-3">
                        <p className="font-medium">{summary.headline}</p>
                        <p className="text-muted-foreground text-sm">
                            {summary.detail}
                        </p>
                        <KeyValueList
                            className="mt-3"
                            items={[
                                {
                                    label: 'Mode',
                                    value: summary.dryRun
                                        ? 'Plan only — nothing deleted'
                                        : 'Deletion',
                                },
                                {
                                    label: 'Candidates',
                                    value: String(summary.candidateCount),
                                },
                                {
                                    label: 'Deleted',
                                    value: String(summary.deletedCount),
                                },
                                {
                                    label: 'Refused',
                                    value: String(summary.refusedCount),
                                },
                                {
                                    label: 'Reclaimed',
                                    value: (
                                        <span title="Shown only when the registry reports reclaimed bytes.">
                                            <Bytes
                                                value={summary.reclaimedBytes}
                                            />
                                        </span>
                                    ),
                                },
                            ]}
                        />
                    </div>

                    {groups.length === 0 ? null : (
                        <div className="space-y-3">
                            <p className="text-sm font-medium">
                                Candidates by repository
                            </p>
                            {groups.map((group) => (
                                <div
                                    key={group.repository}
                                    className="border-border rounded-lg border p-3"
                                >
                                    <p className="font-mono text-xs break-all">
                                        {group.repository}
                                    </p>
                                    <ul className="mt-2 space-y-1 text-sm">
                                        {group.candidates
                                            .slice(0, 10)
                                            .map((candidate) => (
                                                <li
                                                    key={`${candidate.repository}:${candidate.tag}`}
                                                    className="flex flex-wrap items-baseline justify-between gap-2"
                                                >
                                                    <span className="font-mono text-xs">
                                                        {candidate.tag}
                                                    </span>
                                                    <span className="text-muted-foreground text-xs">
                                                        {candidate.reason}
                                                    </span>
                                                </li>
                                            ))}
                                    </ul>
                                    {group.candidates.length > 10 ? (
                                        <p className="text-muted-foreground mt-2 text-xs">
                                            and {group.candidates.length - 10}{' '}
                                            more in this repository.
                                        </p>
                                    ) : null}
                                </div>
                            ))}
                        </div>
                    )}

                    {summary.deletedCount === 0 ? null : (
                        <div className="space-y-1.5">
                            <p className="text-sm font-medium">Deleted</p>
                            <ul className="space-y-1 text-sm">
                                {gc.data?.deleted.slice(0, 20).map((entry) => (
                                    <li
                                        key={`${entry.repository}:${entry.tag}`}
                                        className="font-mono text-xs break-all"
                                    >
                                        {entry.repository}:{entry.tag}
                                    </li>
                                ))}
                            </ul>
                        </div>
                    )}

                    {summary.refusedCount === 0 ? null : (
                        <div className="space-y-1.5">
                            <p className="text-sm font-medium">Refused</p>
                            <ul className="space-y-1 text-sm">
                                {gc.data?.refused.slice(0, 20).map((entry) => (
                                    <li
                                        key={`${entry.repository}:${entry.tag}`}
                                        className="space-y-0.5"
                                    >
                                        <p className="font-mono text-xs break-all">
                                            {entry.repository}:{entry.tag}
                                        </p>
                                        <p className="text-muted-foreground text-xs">
                                            {entry.reason}
                                        </p>
                                    </li>
                                ))}
                            </ul>
                        </div>
                    )}
                </div>
            )}
        </FormSheet>
    )
}
