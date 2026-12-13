'use client'

import { useState } from 'react'

import type { ReleaseSetRollbackResult } from '@deployer/bff-contracts'
import {
    ConfirmDialog,
    errorMessage,
    Field,
    InlineAlert,
    Textarea,
} from '@deployer/ui/dashboard'

import { useRollbackReleaseSet } from '@/domains/releases/hooks/release-set-hooks'

/**
 * Ask before rolling a set back. The consequence names the order and the limit: the runtime
 * walks the waves backwards and only restores members that actually deployed. The typed
 * result (which service moved where, which did not and why) is shown by the page afterwards.
 */
export function RollbackSetDialog({
    open,
    onOpenChange,
    releaseSetId,
    successfulCount,
    onRolledBack,
}: {
    open: boolean
    onOpenChange: (open: boolean) => void
    releaseSetId: string
    /** How many members have a successful release to restore. */
    successfulCount: number
    onRolledBack: (result: ReleaseSetRollbackResult) => void
}) {
    const [reason, setReason] = useState('')
    const rollback = useRollbackReleaseSet({
        onRolledBack: (result) => {
            onRolledBack(result)
        },
    })
    const services =
        successfulCount === 1
            ? 'service is rolled back'
            : 'services are rolled back'

    return (
        <ConfirmDialog
            open={open}
            onOpenChange={(next) => {
                if (!next) {
                    setReason('')
                    rollback.reset()
                }
                onOpenChange(next)
            }}
            title={`Roll back release set ${releaseSetId.slice(0, 8)}?`}
            consequence={`Rolls the set back in reverse wave order: the last wave first. Only the ${String(successfulCount)} successfully deployed ${services}; failed or cancelled services stay as they are.`}
            confirmLabel="Roll back set"
            destructive={false}
            onConfirm={() => {
                const trimmed = reason.trim()
                return rollback.mutateAsync({
                    releaseSetId,
                    ...(trimmed === '' ? {} : { reason: trimmed }),
                })
            }}
            pending={rollback.pending}
        >
            {rollback.error ? (
                <InlineAlert tone="danger" title="Couldn’t roll back the set">
                    {errorMessage(rollback.error)}
                </InlineAlert>
            ) : null}
            <Field
                label="Reason"
                optional
                hint="Stored with each rollback, so the record says why it happened."
            >
                <Textarea
                    rows={3}
                    value={reason}
                    onChange={(event) => {
                        setReason(event.target.value)
                    }}
                />
            </Field>
        </ConfirmDialog>
    )
}
