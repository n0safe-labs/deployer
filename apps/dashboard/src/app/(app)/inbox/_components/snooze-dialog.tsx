'use client'

import { useState } from 'react'

import type { InboxAttentionItem } from '@deployer/bff-contracts'
import {
    Button,
    Dialog,
    DialogContent,
    errorMessage,
    Field,
    InlineAlert,
    Select,
    Textarea,
} from '@deployer/ui/dashboard'

import { useSnoozeAttention } from '@/domains/inbox/hooks'

import { snoozeReasonProblem, snoozeUntil, SNOOZE_HOURS } from './inbox-model'

/**
 * Snooze one row with who-and-why. The reason is required and recorded
 * verbatim by the server; the server clock rejects a past `until` and
 * clamps beyond a day, so the hours chosen here are a request, not a promise.
 * Remount per row (the parent keys by fingerprint) so no draft leaks across rows.
 */
export function SnoozeDialog({
    row,
    onClose,
}: {
    row: InboxAttentionItem | null
    onClose: () => void
}) {
    const snooze = useSnoozeAttention()
    const [hours, setHours] = useState('4')
    const [reason, setReason] = useState('')
    const problem = snoozeReasonProblem(reason)

    const close = () => {
        if (snooze.pending) return
        setReason('')
        snooze.reset()
        onClose()
    }

    return (
        <Dialog
            open={row !== null}
            onOpenChange={(open) => {
                if (!open) close()
            }}
        >
            <DialogContent
                title={row === null ? 'Snooze row' : `Snooze “${row.title}”?`}
                description="It leaves your open list until the time is up. The reason is recorded with your name on the row."
                footer={
                    <>
                        <Button
                            variant="secondary"
                            disabled={snooze.pending}
                            onClick={close}
                        >
                            Cancel
                        </Button>
                        <Button
                            variant="primary"
                            loading={snooze.pending}
                            disabled={
                                row === null ||
                                snooze.pending ||
                                problem !== null
                            }
                            onClick={() => {
                                if (row === null) return
                                snooze.mutate(
                                    {
                                        fingerprint: row.fingerprint,
                                        until: snoozeUntil(
                                            new Date(),
                                            Number(hours)
                                        ),
                                        reason,
                                    },
                                    {
                                        onSuccess: () => {
                                            setReason('')
                                            onClose()
                                        },
                                    }
                                )
                            }}
                        >
                            Snooze row
                        </Button>
                    </>
                }
            >
                <div className="flex flex-col gap-4">
                    <Field label="For">
                        <Select
                            aria-label="Snooze duration"
                            value={hours}
                            onValueChange={(next) => {
                                setHours(next)
                                snooze.reset()
                            }}
                            options={SNOOZE_HOURS.map((choice) => ({
                                value: String(choice.hours),
                                label: choice.label,
                            }))}
                        />
                    </Field>
                    <Field
                        label="Reason"
                        hint="3 to 280 characters. Shown next to the row while it is snoozed."
                        error={problem ?? undefined}
                    >
                        <Textarea
                            value={reason}
                            rows={3}
                            disabled={snooze.pending}
                            onChange={(event) => {
                                setReason(event.target.value)
                                snooze.reset()
                            }}
                        />
                    </Field>
                    {snooze.error ? (
                        <InlineAlert
                            tone="danger"
                            title="The row was not snoozed"
                        >
                            {errorMessage(snooze.error)}
                        </InlineAlert>
                    ) : null}
                </div>
            </DialogContent>
        </Dialog>
    )
}
