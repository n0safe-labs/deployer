'use client'

import { useEffect, useRef } from 'react'

import type { SecretLease } from '@deployer/bff-contracts/modules/secret-rotation/secret-rotation'
import {
    Button,
    CodeBlock,
    Dialog,
    DialogContent,
    errorMessage,
    InlineAlert,
    KeyValueList,
    SkeletonRows,
    StatusMark,
    Time,
} from '@deployer/ui/dashboard'

import { StepUpNotice } from '@/app/(app)/settings/_components/step-up-notice'
import { useStepUp } from '@/domains/settings/hooks'

import { copy } from '../copy'
import { useRevealSecretRotationLease } from '../hooks'
import { LEASE_STATUS, revealErrorKind, TARGET_KIND_LABELS } from '../model'

/**
 * One-time lease reveal.
 *
 * The credential exists only in the mutation result while this dialog is open.
 * It is never put in a toast, URL, query cache or invalidation key; closing
 * resets the mutation so the value is cleared from this screen.
 */
export function RevealLeaseDialog({
    lease,
    onClose,
}: {
    readonly lease: SecretLease
    readonly onClose: () => void
}) {
    const reveal = useRevealSecretRotationLease()
    const stepUp = useStepUp()
    const resetReveal = useRef(reveal.reset)

    useEffect(() => {
        resetReveal.current = reveal.reset
    }, [reveal.reset])

    useEffect(() => {
        return () => {
            resetReveal.current()
        }
    }, [])

    const credential = reveal.data?.credential ?? null
    const hasCredential = credential !== null
    const errorKind =
        reveal.error === null || reveal.error === undefined
            ? null
            : revealErrorKind(reveal.error)
    const errorTitle =
        errorKind === null ? null : copy.reveal.errorTitles[errorKind]
    const errorHint =
        errorKind === null ? null : copy.reveal.errorHints[errorKind]
    const failureText =
        reveal.error === null || reveal.error === undefined
            ? null
            : [errorHint, errorMessage(reveal.error)]
                  .filter((part): part is string => part !== null)
                  .join(' ')

    function close() {
        reveal.reset()
        onClose()
    }

    return (
        <Dialog
            open
            onOpenChange={(open) => {
                if (!open) close()
            }}
        >
            <DialogContent
                title={copy.reveal.dialogTitle}
                description={copy.reveal.dialogDescription}
                size="lg"
                className={
                    hasCredential
                        ? "[&>button[aria-label='Close']]:hidden"
                        : undefined
                }
                onEscapeKeyDown={(event) => {
                    if (hasCredential) event.preventDefault()
                }}
                onPointerDownOutside={(event) => {
                    if (hasCredential) event.preventDefault()
                }}
                onInteractOutside={(event) => {
                    if (hasCredential) event.preventDefault()
                }}
                footer={
                    hasCredential ? (
                        <Button variant="primary" onClick={close}>
                            {copy.reveal.doneButton}
                        </Button>
                    ) : (
                        <Button variant="secondary" onClick={close}>
                            {copy.common.cancel}
                        </Button>
                    )
                }
            >
                {hasCredential ? (
                    <div className="space-y-4">
                        <InlineAlert
                            tone="warn"
                            title={copy.reveal.warningTitle}
                        >
                            {copy.reveal.warningMessage}
                        </InlineAlert>
                        <CodeBlock
                            code={credential}
                            label={copy.reveal.credentialLabel}
                            wrap
                            maxHeight="none"
                        />
                        <KeyValueList
                            items={[
                                {
                                    label: copy.reveal.leaseLabel,
                                    value: lease.id,
                                    mono: true,
                                },
                                {
                                    label: copy.detail.fields.targetKind,
                                    value: TARGET_KIND_LABELS[lease.targetKind],
                                },
                                {
                                    label: copy.reveal.revealedAtLabel,
                                    value: (
                                        <Time
                                            value={
                                                reveal.data?.revealedAt ?? null
                                            }
                                            mode="absolute"
                                        />
                                    ),
                                },
                            ]}
                        />
                    </div>
                ) : (
                    <div className="space-y-4">
                        {stepUp.isPending ? (
                            <SkeletonRows rows={2} />
                        ) : (
                            <StepUpNotice
                                stepUp={stepUp.data ?? null}
                                action={copy.reveal.stepUpAction}
                            />
                        )}
                        <KeyValueList
                            items={[
                                {
                                    label: copy.reveal.leaseLabel,
                                    value: lease.id,
                                    mono: true,
                                },
                                {
                                    label: copy.detail.fields.targetKind,
                                    value: TARGET_KIND_LABELS[lease.targetKind],
                                },
                                {
                                    label: copy.detail.leaseColumns.status,
                                    value: (
                                        <StatusMark
                                            tone={
                                                LEASE_STATUS[lease.status].tone
                                            }
                                            word={
                                                LEASE_STATUS[lease.status].word
                                            }
                                        />
                                    ),
                                },
                                {
                                    label: copy.detail.leaseColumns.expiresAt,
                                    value: (
                                        <Time
                                            value={lease.expiresAt}
                                            mode="absolute"
                                        />
                                    ),
                                },
                            ]}
                        />
                        {errorTitle === null ? null : (
                            <InlineAlert tone="danger" title={errorTitle}>
                                {failureText}
                            </InlineAlert>
                        )}
                        <div className="flex justify-end">
                            <Button
                                variant="primary"
                                loading={reveal.pending}
                                disabled={stepUp.data?.critical === false}
                                onClick={() => {
                                    reveal.mutate(lease.id)
                                }}
                            >
                                {copy.reveal.triggerButton}
                            </Button>
                        </div>
                    </div>
                )}
            </DialogContent>
        </Dialog>
    )
}
