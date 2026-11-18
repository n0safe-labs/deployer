'use client'

import { Fingerprint } from 'lucide-react'
import { useState } from 'react'

import { Button } from '@n0safe-labs/ui/components/shadcn/button'

import { useSecretStepUp } from '@/domains/secrets/step-up'
import { formatAbsolute } from '@/lib/format/time'

/**
 * The step-up prompt inside a dialog that needs one (`N1`, defect D19).
 *
 * The rotation dialog used to link to the security page: the operator lost the
 * dialog, verified elsewhere, came back, re-opened it and re-read the
 * consequence. The ceremony runs here instead, and the sentence updates from
 * "required" to "verified until …" without unmounting anything.
 */
export function StepUpInline({ action }: { action: string }) {
    const stepUp = useSecretStepUp()
    const [refusal, setRefusal] = useState<string | null>(null)

    const verify = async () => {
        setRefusal(null)
        const result = await stepUp.verify()
        if (!result.ok) setRefusal(result.reason)
    }

    if (stepUp.isLoading) {
        return (
            <span className="text-muted-foreground text-sm">
                Checking this session…
            </span>
        )
    }

    if (stepUp.open) {
        return (
            <span>
                A passkey verification is on file
                {stepUp.expiresAt === null
                    ? ''
                    : ` until ${formatAbsolute(stepUp.expiresAt)}`}
                , so {action} can go ahead.
            </span>
        )
    }

    return (
        <span className="block space-y-2">
            <span>
                {action} needs a passkey verification from the last five
                minutes.
            </span>
            <span className="flex flex-wrap items-center gap-2">
                <Button
                    type="button"
                    size="sm"
                    variant="outline"
                    loading={stepUp.pending}
                    onClick={() => {
                        void verify()
                    }}
                >
                    <Fingerprint aria-hidden className="mr-2 size-4" />
                    Verify with a passkey
                </Button>
                {stepUp.totpOnly ? (
                    <span className="text-muted-foreground text-xs">
                        A TOTP code is not phishing-resistant, so it does not
                        count here.
                    </span>
                ) : null}
            </span>
            {refusal === null ? null : (
                <span role="alert" className="text-destructive block text-xs">
                    {refusal}
                </span>
            )}
        </span>
    )
}
