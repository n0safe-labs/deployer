'use client'

import { useState } from 'react'
import { toast } from 'sonner'

import { Button } from '@n0safe-labs/ui/components/shadcn/button'
import { Textarea } from '@n0safe-labs/ui/components/shadcn/textarea'

import type { Deployment } from '@deployer/contracts-entities'

import { Form } from '@/components/forms/form'
import { FormField } from '@/components/forms/form-field'
import { FormSheet } from '@/components/forms/form-sheet'
import { useCancelDeployment } from '@/domains/deployment/hooks'

import { errorReason } from '../../projects/_components/workload/WorkloadStates'
import { cancelDialogCopy } from '../../projects/_utils/deploy-action-copy'
import { shortId } from '../../projects/_utils/deployment-states'

/**
 * Cancel a run and record why. The contract's `reason` is the only human
 * sentence an incident keeps, so it gets a field instead of two buttons
 * (`wave-4/10` §4.15). A form lives in a sheet, never in a decision dialog.
 */
export function CancelDeploymentSheet({
    run,
    serviceName,
    onOpenChange,
}: {
    /** `null` closes the sheet. */
    run: Deployment | null
    serviceName: string
    onOpenChange: (open: boolean) => void
}) {
    const cancel = useCancelDeployment()
    const [reason, setReason] = useState('')

    const close = () => {
        if (cancel.isPending) return
        setReason('')
        onOpenChange(false)
    }

    const submit = () => {
        if (run === null) return
        cancel.mutate(
            { params: { id: run.id }, body: { reason: reason.trim() } },
            {
                onSuccess: () => {
                    toast.success('Deployment cancelled', {
                        description:
                            'The run stops now. Undo: redeploy from the service page to start a fresh run.',
                    })
                    setReason('')
                    onOpenChange(false)
                },
                onError: (error) => {
                    toast.error('Could not cancel this deployment', {
                        description: errorReason(error),
                    })
                },
            }
        )
    }

    return (
        <FormSheet
            open={run !== null}
            onOpenChange={(open) => {
                if (open) return
                close()
            }}
            title="Cancel this deployment?"
            description={
                run === null
                    ? 'This run is no longer available.'
                    : `Run ${shortId(run.id)} of ${serviceName || shortId(run.serviceId)} in ${run.environment}. ${cancelDialogCopy({ id: run.id, status: run.status }).description}`
            }
            pending={cancel.isPending}
        >
            <Form
                pending={cancel.isPending}
                onSubmit={submit}
                className="flex flex-col gap-4"
            >
                <FormField
                    label="Reason"
                    hint="Recorded with the run. A later reader uses it to tell a deliberate stop from a failure."
                >
                    <Textarea
                        value={reason}
                        onChange={(event) => {
                            setReason(event.target.value)
                        }}
                        rows={4}
                        placeholder="Superseded by a hotfix; stopping the build."
                    />
                </FormField>
                <div className="flex flex-wrap justify-end gap-2">
                    <Button
                        type="button"
                        variant="outline"
                        disabled={cancel.isPending}
                        onClick={close}
                    >
                        Keep it running
                    </Button>
                    <Button
                        type="submit"
                        variant="destructive"
                        disabled={cancel.isPending}
                    >
                        {cancel.isPending ? 'Cancelling…' : 'Cancel run'}
                    </Button>
                </div>
            </Form>
        </FormSheet>
    )
}
