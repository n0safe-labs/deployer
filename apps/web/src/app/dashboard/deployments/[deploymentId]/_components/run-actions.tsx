'use client'

import { Check, Link2, RotateCcw, RotateCw, XCircle } from 'lucide-react'
import { useState } from 'react'
import { toast } from 'sonner'

import { Button } from '@n0safe-labs/ui/components/shadcn/button'
import { Textarea } from '@n0safe-labs/ui/components/shadcn/textarea'

import type { Deployment } from '@deployer/contracts-entities'

import { DecisionDialog } from '@/components/forms/decision-dialog'
import { FormField } from '@/components/forms/form-field'
import { FormSheet } from '@/components/forms/form-sheet'
import {
    useCancelDeployment,
    useRetryDeployment,
    useRollbackDeployment,
} from '@/domains/deployment/hooks'
import { formatAbsolute, formatDuration } from '@/lib/format/time'
import { getErrorMessage } from '@/lib/orpc/typed-errors'
import { AuthDashboardDeployments } from '@/routes'
import { usePush } from '@/routes/hooks'

import {
    cancelDialogCopy,
    restartToastCopy,
    rollbackToastCopy,
} from '../../../projects/_utils/deploy-action-copy'
import {
    deploymentDurationMs,
    isInProgress,
} from '../../../projects/_utils/workload'
import { shortRunId } from '../_utils/run'
import { AuthDashboardDeploymentsDeploymentId } from '@/routes'

/**
 * The run's acts, each gated on the state that allows it: Cancel while the run
 * is in flight, Retry once it failed or was cancelled, Roll back only when a
 * same-service same-environment success is older than this run.
 *
 * Cancel records the reason the contract accepts — the only human sentence an
 * incident can quote. Rollback names the run it replaces and the one it
 * restores, both commits and the environment.
 */
export function RunActions({
    run,
    status,
    now,
    rollbackTarget,
    backSearch,
}: {
    run: Deployment
    status: Deployment['status']
    now: number
    rollbackTarget: Deployment | null
    backSearch: Record<string, string | undefined>
}) {
    const push = usePush(AuthDashboardDeploymentsDeploymentId)
    const cancel = useCancelDeployment()
    const retry = useRetryDeployment()
    const rollback = useRollbackDeployment()

    const [cancelOpen, setCancelOpen] = useState(false)
    const [reason, setReason] = useState('')
    const [rollbackOpen, setRollbackOpen] = useState(false)
    const [linkCopied, setLinkCopied] = useState(false)

    const running = isInProgress(status)
    const retryable = status === 'failed' || status === 'cancelled'

    const copyLink = () => {
        void navigator.clipboard.writeText(window.location.href).then(() => {
            setLinkCopied(true)
            window.setTimeout(() => {
                setLinkCopied(false)
            }, 1500)
        })
    }

    const submitCancel = () => {
        const trimmed = reason.trim()
        cancel.mutate(
            {
                params: { id: run.id },
                body: trimmed === '' ? {} : { reason: trimmed },
            },
            {
                onSuccess: () => {
                    toast.success('Run cancelled', {
                        description: cancelDialogCopy({
                            id: run.id,
                            status,
                        }).description,
                    })
                    setCancelOpen(false)
                    setReason('')
                },
            }
        )
    }

    const submitRollback = () => {
        if (rollbackTarget === null) return
        rollback.mutate(
            {
                params: { id: run.id },
                body: { targetDeploymentId: rollbackTarget.id },
            },
            {
                onSuccess: (data) => {
                    const copy = rollbackToastCopy({
                        restoredId: rollbackTarget.id,
                    })
                    toast.success(copy.title, { description: copy.description })
                    setRollbackOpen(false)
                    push({ deploymentId: data.rollbackDeploymentId })
                },
            }
        )
    }

    const submitRetry = () => {
        retry.mutate(
            { params: { id: run.id } },
            {
                onSuccess: (data) => {
                    const copy = restartToastCopy({ id: data.retryDeploymentId })
                    toast.success(copy.title, { description: copy.description })
                    push({ deploymentId: data.retryDeploymentId })
                },
                onError: (error) => {
                    toast.error('Could not retry this run', {
                        description: getErrorMessage(error),
                    })
                },
            }
        )
    }

    return (
        <>
            <Button asChild variant="outline" size="sm">
                <AuthDashboardDeployments.Link search={backSearch}>
                    Back to runs
                </AuthDashboardDeployments.Link>
            </Button>
            <Button type="button" variant="outline" size="sm" onClick={copyLink}>
                {linkCopied ? (
                    <Check className="mr-1.5 size-4" aria-hidden />
                ) : (
                    <Link2 className="mr-1.5 size-4" aria-hidden />
                )}
                {linkCopied ? 'Copied' : 'Copy link'}
            </Button>
            {running ? (
                <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    onClick={() => {
                        setCancelOpen(true)
                    }}
                >
                    <XCircle className="mr-1.5 size-4" aria-hidden />
                    Cancel
                </Button>
            ) : null}
            {retryable ? (
                <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    disabled={retry.isPending}
                    onClick={submitRetry}
                >
                    <RotateCw className="mr-1.5 size-4" aria-hidden />
                    {retry.isPending ? 'Restarting…' : 'Retry'}
                </Button>
            ) : null}
            {rollbackTarget === null ? null : (
                <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    onClick={() => {
                        setRollbackOpen(true)
                    }}
                >
                    <RotateCcw className="mr-1.5 size-4" aria-hidden />
                    Roll back
                </Button>
            )}

            <FormSheet
                open={cancelOpen}
                onOpenChange={(open) => {
                    if (!open) setCancelOpen(false)
                }}
                title={`Cancel run ${shortRunId(run.id)}?`}
                description={cancelDialogCopy({ id: run.id, status }).description}
                pending={cancel.isPending}
                footer={
                    <>
                        <Button
                            type="button"
                            variant="outline"
                            disabled={cancel.isPending}
                            onClick={() => {
                                setCancelOpen(false)
                            }}
                        >
                            Keep it running
                        </Button>
                        <Button
                            type="button"
                            variant="destructive"
                            disabled={cancel.isPending}
                            onClick={submitCancel}
                        >
                            {cancel.isPending
                                ? 'Cancelling…'
                                : `Cancel run ${shortRunId(run.id)}`}
                        </Button>
                    </>
                }
            >
                <div className="space-y-3">
                    <FormField
                        label="Reason"
                        hint="Optional. Stored with the cancellation so the run's record says why it stopped."
                    >
                        <Textarea
                            value={reason}
                            rows={3}
                            disabled={cancel.isPending}
                            onChange={(event) => {
                                setReason(event.target.value)
                            }}
                        />
                    </FormField>
                    {cancel.error === null ? null : (
                        <p role="alert" className="text-destructive text-sm">
                            {getErrorMessage(cancel.error)}
                        </p>
                    )}
                </div>
            </FormSheet>

            {rollbackTarget === null ? null : (
                <DecisionDialog
                    open={rollbackOpen}
                    onOpenChange={setRollbackOpen}
                    level="consequence"
                    title="Roll back to the previous success?"
                    objectName={`run ${shortRunId(rollbackTarget.id)}`}
                    confirmLabel={`Restore ${shortRunId(rollbackTarget.id)}`}
                    consequence={`replaces run ${shortRunId(run.id)} in ${run.environment}, which started ${formatAbsolute(run.createdAt)} and took ${formatDuration(deploymentDurationMs(run, status, now))}. It restores commit ${rollbackTarget.sourceConfig?.commitSha?.slice(0, 8) ?? 'not recorded'}, started ${formatAbsolute(rollbackTarget.createdAt)}. Rolling forward again is the way back.`}
                    pending={rollback.isPending}
                    error={
                        rollback.error === null
                            ? null
                            : getErrorMessage(rollback.error)
                    }
                    onConfirm={submitRollback}
                />
            )}
        </>
    )
}
