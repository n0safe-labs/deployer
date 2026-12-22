'use client'

import {
    Field,
    FormSheet,
    Textarea,
    errorMessage,
    useFormState,
} from '@deployer/ui/dashboard'

import { copy } from '@/domains/certificates/copy'
import { useCancelAcmeHttp01Order } from '@/domains/certificates/hooks'
import {
    acmeHttp01CancelFormErrors,
    acmeHttp01CancelRequest,
    emptyAcmeHttp01CancelForm,
} from '@/domains/certificates/models/acme-http01-orders'

export function AcmeHttp01CancelSheet({
    orderId,
    hostname,
    onClose,
}: {
    orderId: string
    hostname: string
    onClose: () => void
}) {
    const cancel = useCancelAcmeHttp01Order()
    const form = useFormState({
        initial: emptyAcmeHttp01CancelForm(),
        validate: (values) => acmeHttp01CancelFormErrors(values),
    })

    return (
        <FormSheet
            open
            onOpenChange={(open) => {
                if (!open) onClose()
            }}
            title={copy.acmeHttp01.cancel.title(hostname)}
            description={copy.acmeHttp01.cancel.description}
            submitLabel={copy.acmeHttp01.cancel.submit}
            pending={cancel.pending}
            error={cancel.error ? errorMessage(cancel.error) : undefined}
            onSubmit={form.submit((values) => {
                cancel.mutate(acmeHttp01CancelRequest(orderId, values), {
                    onSuccess: () => {
                        onClose()
                    },
                })
            })}
        >
            <Field
                label={copy.acmeHttp01.cancel.reasonLabel}
                hint={copy.acmeHttp01.cancel.reasonHint}
                error={form.error('reason')}
                optional
            >
                <Textarea
                    {...form.bind('reason')}
                    rows={3}
                    placeholder={copy.acmeHttp01.cancel.reasonPlaceholder}
                    maxLength={500}
                />
            </Field>
        </FormSheet>
    )
}
