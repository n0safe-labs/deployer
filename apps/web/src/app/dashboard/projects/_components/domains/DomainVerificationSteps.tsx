'use client'

import { CheckCircle2, Circle, Loader2 } from 'lucide-react'

import { Badge } from '@n0safe-labs/ui/components/shadcn/badge'
import { Button } from '@n0safe-labs/ui/components/shadcn/button'
import {
    Dialog,
    DialogContent,
    DialogDescription,
    DialogHeader,
    DialogTitle,
} from '@n0safe-labs/ui/components/shadcn/dialog'

import { CopyableMono } from '@/app/dashboard/network/_components/copy-button'
import {
    VERIFICATION_METHOD_LABELS,
    domainSetupSteps,
    verificationRecordFor,
} from '@/lib/domains/verification-record'

import { RelativeTime } from '../workload/RelativeTime'

/**
 * One verification stepper for both domain surfaces (WEB-056). The project page
 * and Network → Domains render the exact same record, copy buttons and Verify
 * action, so adding a domain cannot produce different instructions per page.
 */
export function DomainVerificationSteps({
    domain,
    method,
    token,
    status,
    instructions,
    verifiedAt,
    verifyPending,
    onVerify,
}: {
    domain: string
    method: string
    token: string | null
    status: string
    instructions?: string
    verifiedAt?: string | Date | null
    verifyPending: boolean
    onVerify: () => void
}) {
    const record = verificationRecordFor(domain, method, token)
    const verified = status === 'verified'
    const steps = domainSetupSteps(status)
    const stepIcon = (state: (typeof steps)[number]['state']) =>
        state === 'done' ? (
            <CheckCircle2 className="size-4 text-emerald-500" aria-hidden />
        ) : state === 'current' ? (
            <Circle className="size-4 text-sky-500" aria-hidden />
        ) : (
            <Circle className="text-muted-foreground size-4" aria-hidden />
        )

    return (
        <div className="space-y-4">
            <ol className="space-y-2">
                {steps.map((step, index) => (
                    <li key={step.label} className="flex items-center gap-2">
                        {stepIcon(step.state)}
                        <span
                            className={
                                step.state === 'todo'
                                    ? 'text-muted-foreground text-sm'
                                    : 'text-sm font-medium'
                            }
                        >
                            {index + 1}. {step.label}
                        </span>
                    </li>
                ))}
            </ol>

            <div className="bg-muted/40 rounded-lg border p-3">
                <p className="mb-2 text-sm font-medium">
                    Record to create at your DNS host
                </p>
                {record ? (
                    <dl className="space-y-1.5 text-xs">
                        <div className="flex flex-wrap items-center gap-2">
                            <dt className="text-muted-foreground w-14">Type</dt>
                            <dd>
                                <Badge variant="outline">{record.type}</Badge>
                            </dd>
                        </div>
                        <div className="flex flex-wrap items-center gap-2">
                            <dt className="text-muted-foreground w-14">Name</dt>
                            <dd>
                                <CopyableMono
                                    value={record.name}
                                    label={`Copy ${record.name}`}
                                />
                            </dd>
                        </div>
                        <div className="flex flex-wrap items-center gap-2">
                            <dt className="text-muted-foreground w-14">
                                Value
                            </dt>
                            <dd>
                                <CopyableMono
                                    value={record.value}
                                    label="Copy the verification value"
                                />
                            </dd>
                        </div>
                    </dl>
                ) : (
                    <p className="text-muted-foreground text-xs">
                        The API did not return a verification token for this
                        domain, so there is no record to show.
                    </p>
                )}
                <p className="text-muted-foreground mt-2 text-xs">
                    {VERIFICATION_METHOD_LABELS[method] ?? method} · proofs are
                    read from public DNS. Propagation can take a few minutes;
                    there is no automatic verify in the API, so click Verify
                    after the record exists.
                </p>
                {instructions ? (
                    <p className="text-muted-foreground mt-2 text-xs">
                        {instructions}
                    </p>
                ) : null}
            </div>

            <div className="flex flex-wrap items-center gap-2">
                <Button
                    size="sm"
                    onClick={onVerify}
                    disabled={verified || verifyPending}
                >
                    {verifyPending ? (
                        <>
                            <Loader2 className="mr-1.5 size-3.5 animate-spin motion-reduce:animate-none" />
                            Checking DNS…
                        </>
                    ) : verified ? (
                        'Verified'
                    ) : (
                        'Verify now'
                    )}
                </Button>
                {verified ? (
                    <span className="text-muted-foreground text-xs">
                        Verified
                        {verifiedAt ? (
                            <>
                                {' '}
                                <RelativeTime value={verifiedAt} />
                            </>
                        ) : null}
                        . Next: bind it to a service from that service&apos;s
                        Network &amp; domains page.
                    </span>
                ) : (
                    <span className="text-muted-foreground text-xs">
                        Status: {status}
                    </span>
                )}
            </div>
        </div>
    )
}

/** The same stepper in a dialog, opened from either domain page. */
export function DomainSetupDialog({
    open,
    domain,
    method,
    token,
    status,
    instructions,
    verifiedAt,
    verifyPending,
    onVerify,
    onClose,
}: {
    open: boolean
    domain: string
    method: string
    token: string | null
    status: string
    instructions?: string
    verifiedAt?: string | Date | null
    verifyPending: boolean
    onVerify: () => void
    onClose: () => void
}) {
    return (
        <Dialog
            open={open}
            onOpenChange={(isOpen) => {
                if (!isOpen) onClose()
            }}
        >
            <DialogContent className="max-h-[90vh] overflow-y-auto sm:max-w-lg">
                <DialogHeader>
                    <DialogTitle>Set up {domain}</DialogTitle>
                    <DialogDescription>
                        Add the record below, verify ownership, then bind the
                        domain to a service. Nothing is served for this name
                        until it is verified.
                    </DialogDescription>
                </DialogHeader>
                <DomainVerificationSteps
                    domain={domain}
                    method={method}
                    token={token}
                    status={status}
                    instructions={instructions}
                    verifiedAt={verifiedAt}
                    verifyPending={verifyPending}
                    onVerify={onVerify}
                />
            </DialogContent>
        </Dialog>
    )
}
