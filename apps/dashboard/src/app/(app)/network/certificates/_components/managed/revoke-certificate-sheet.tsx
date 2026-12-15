'use client'

import {
    errorMessage,
    Field,
    FormSheet,
    Textarea,
    useFormState,
} from '@deployer/ui/dashboard'

import { copy } from '@/domains/certificates/copy'
import { useRevokeCertificate } from '@/domains/certificates/hooks'
import {
    emptyRevokeForm,
    revokeFormErrors,
    revokePayload,
} from '@/domains/certificates/models/management'

export function RevokeCertificateSheet({
    certificateId,
    host,
    onClose,
}: {
    certificateId: string
    host: string
    onClose: () => void
}) {
    const revoke = useRevokeCertificate()
    const form = useFormState({
        initial: emptyRevokeForm(),
        validate: (values) => revokeFormErrors(values),
    })

    return (
        <FormSheet
            open
            onOpenChange={(next) => {
                if (!next) onClose()
            }}
            title={copy.managed.revoke.title(host)}
            description={copy.managed.revoke.description}
            submitLabel={copy.managed.revoke.submit}
            pending={revoke.pending}
            error={revoke.error ? errorMessage(revoke.error) : undefined}
            onSubmit={form.submit((values) => {
                revoke.mutate(revokePayload(certificateId, values), {
                    onSuccess: onClose,
                })
            })}
        >
            <Field
                label={copy.managed.revoke.reasonLabel}
                hint={copy.managed.revoke.reasonHint}
                error={form.error('reason')}
                required
            >
                <Textarea
                    {...form.bind('reason')}
                    rows={3}
                    placeholder={copy.managed.revoke.reasonPlaceholder}
                    maxLength={500}
                />
            </Field>
        </FormSheet>
    )
}
