'use client'

import { useState } from 'react'

import { Button } from '@n0safe-labs/ui/components/shadcn/button'

import {
    useCloudflareCreateRecord,
    useCloudflareUpdateRecord,
} from '@/domains/dns-providers/hooks'
import { formatDurationSeconds } from '@/lib/format'
import { notify } from '@/lib/notify'

import {
    planAdoption,
    type AdoptionStep,
    type PlannedLaneRecord,
} from '../_utils/records'

/** The check's answer, narrowed to the fields this panel reads. */
export interface AdoptedAnswers {
    exists: boolean
    records: readonly {
        id: string
        type: string
        name: string
        content: string
        ttl: number
        proxied?: boolean
    }[]
}

function messageOf(error: unknown): string {
    return error instanceof Error && error.message
        ? error.message
        : 'The provider refused the write.'
}

/**
 * Adoption: the lane planned a record, the zone may already answer that name
 * with something else. This panel states what is there, what would be written,
 * and makes Keep / Replace an explicit choice instead of overwriting quietly
 * (`wave-3/16` §4 #4).
 *
 * The check runs when the row's Adopt opens the panel, so nothing is read until
 * asked. A replace is a `PATCH` on the existing id — never a delete followed by
 * a create, which would empty the name for the length of two requests.
 */
export function AdoptRecordPanel({
    providerId,
    zoneId,
    zoneName,
    planned,
    checked,
    checkError,
    checking,
    onClose,
    onRetry,
    onDone,
}: {
    providerId: string
    zoneId: string
    zoneName: string
    planned: PlannedLaneRecord
    checked: AdoptedAnswers | null
    checkError: string | null
    checking: boolean
    onClose: () => void
    onRetry: () => void
    /** The zone changed: the lane record's state must be read again. */
    onDone: () => void
}) {
    const create = useCloudflareCreateRecord()
    const update = useCloudflareUpdateRecord()
    const [failure, setFailure] = useState<string | null>(null)
    const [written, setWritten] = useState<number | null>(null)
    const pending = create.isPending || update.isPending

    if (checking) {
        return (
            <p className="text-muted-foreground text-sm">
                Reading what <code className="font-mono">{planned.name}</code>{' '}
                answers in <code className="font-mono">{zoneName}</code>…
            </p>
        )
    }

    if (checkError !== null) {
        return (
            <div className="space-y-2">
                <p role="alert" className="text-destructive text-sm">
                    The zone could not be read — {checkError}
                </p>
                <Button size="sm" variant="outline" onClick={onRetry}>
                    Check again
                </Button>
            </div>
        )
    }

    if (checked === null) return null

    if (written !== null) {
        return (
            <div className="space-y-2">
                <p role="status" className="text-sm">
                    Wrote {String(written)} record
                    {written === 1 ? '' : 's'} in{' '}
                    <code className="font-mono">{zoneName}</code>. The lane
                    record updates on its next converge.
                </p>
                <Button size="sm" variant="ghost" onClick={onClose}>
                    Close
                </Button>
            </div>
        )
    }

    const plan = planAdoption(planned, checked.records)
    const creates = plan.steps.filter((step) => step.kind === 'create').length
    const updates = plan.steps.length - creates
    const writeLabel = pending
        ? 'Writing…'
        : updates === 0
          ? `Create ${String(creates)} record${creates === 1 ? '' : 's'}`
          : creates === 0
            ? `Replace ${String(updates)} record${updates === 1 ? '' : 's'}`
            : `Write ${String(plan.steps.length)} records`

    async function apply(steps: readonly AdoptionStep[]) {
        setFailure(null)
        let ok = 0
        try {
            for (const step of steps) {
                if (step.kind === 'create') {
                    await create.mutateAsync({
                        params: { providerId, zoneId },
                        body: {
                            type: step.type,
                            name: step.name,
                            content: step.content,
                        },
                    })
                } else {
                    await update.mutateAsync({
                        params: { providerId, zoneId, id: step.id },
                        body: {
                            type: step.type,
                            name: step.name,
                            content: step.content,
                            ttl: step.ttl === 1 ? undefined : step.ttl,
                            proxied: step.proxied,
                        },
                    })
                }
                ok += 1
            }
            notify.done(
                `Adopted ${planned.type} ${planned.name}`,
                `Written to ${zoneName}.`
            )
            setWritten(ok)
            onDone()
        } catch (error) {
            // A partial write leaves the plan above stale: a reopened check reads
            // the zone again and only the remaining steps are offered, so a retry
            // cannot create a duplicate of the record that already landed.
            if (ok > 0) {
                notify.failed(
                    `Adopted ${String(ok)} of ${String(steps.length)} records for ${planned.name}`,
                    messageOf(error)
                )
                onDone()
                onClose()
                return
            }
            setFailure(messageOf(error))
        }
    }

    return (
        <div className="space-y-3 border-l-2 py-2 pl-3">
            <p className="text-sm">
                <span className="text-muted-foreground">Adopt</span>{' '}
                <span className="font-mono">
                    {planned.type} {planned.name}
                </span>{' '}
                <span className="text-muted-foreground">
                    → {planned.contents.join(', ')} into{' '}
                </span>
                <code className="font-mono">{zoneName}</code>
            </p>

            {checked.records.length === 0 ? (
                <p className="text-muted-foreground text-sm">
                    The name answers nothing yet — adopting creates the record.
                </p>
            ) : (
                <div className="space-y-1">
                    <p className="text-muted-foreground text-sm">
                        The zone already answers this name:
                    </p>
                    <ul className="space-y-0.5 font-mono text-xs">
                        {checked.records.map((record) => {
                            const replaced = plan.steps.some(
                                (step) =>
                                    step.kind === 'update' &&
                                    step.id === record.id
                            )
                            return (
                                <li key={record.id}>
                                    {record.type} {record.content} ·{' '}
                                    {record.ttl === 1
                                        ? 'auto'
                                        : formatDurationSeconds(
                                              record.ttl
                                          )}{' '}
                                    <span className="text-muted-foreground">
                                        {replaced ? '→ replaced' : 'kept'}
                                    </span>
                                </li>
                            )
                        })}
                    </ul>
                </div>
            )}

            {plan.mode === 'match' ? (
                <div className="space-y-2">
                    <p className="text-sm">
                        Already in sync — the planned value is answered. Nothing
                        is written.
                    </p>
                    <Button size="sm" variant="ghost" onClick={onClose}>
                        Close
                    </Button>
                </div>
            ) : (
                <div className="flex flex-wrap items-center gap-2">
                    <Button
                        type="button"
                        size="sm"
                        disabled={pending}
                        onClick={() => {
                            void apply(plan.steps)
                        }}
                    >
                        {writeLabel}
                    </Button>
                    <Button
                        type="button"
                        size="sm"
                        variant="ghost"
                        disabled={pending}
                        onClick={onClose}
                    >
                        {plan.mode === 'conflict' ? 'Keep as is' : 'Cancel'}
                    </Button>
                </div>
            )}

            {failure === null ? null : (
                <p role="alert" className="text-destructive text-sm">
                    {failure}
                </p>
            )}
        </div>
    )
}
