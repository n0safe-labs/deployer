'use client'

import type { NetworkTlsCertificate } from '@deployer/bff-contracts'
import {
    errorMessage,
    Field,
    FormSheet,
    InlineAlert,
    Select,
    TextInput,
    useFormState,
} from '@deployer/ui/dashboard'

import { copy } from '@/domains/certificates/copy'
import { useAssignCertificate } from '@/domains/certificates/hooks'
import {
    assignableCertificates,
    assignFormErrors,
    assignPayload,
    domainsSummary,
    emptyAssignForm,
} from '@/domains/certificates/models/management'

export function AssignCertificateSheet({
    certificates,
    initialCertificateId,
    onClose,
}: {
    certificates: readonly NetworkTlsCertificate[]
    initialCertificateId?: string
    onClose: () => void
}) {
    const active = assignableCertificates(certificates)
    const assign = useAssignCertificate()
    const initial = initialCertificateId ?? active[0]?.id ?? ''
    const form = useFormState({
        initial: emptyAssignForm(initial),
        validate: (values) => assignFormErrors(values),
    })
    const options = active.map((certificate) => ({
        value: certificate.id,
        label: copy.managed.assign.certificateOption(
            certificate.host,
            certificate.version
        ),
        description: domainsSummary(certificate.domains),
    }))

    return (
        <FormSheet
            open
            onOpenChange={(next) => {
                if (!next) onClose()
            }}
            title={copy.managed.assign.title}
            description={copy.managed.assign.description}
            submitLabel={copy.managed.assign.submit}
            pending={assign.pending}
            submitDisabled={active.length === 0}
            error={assign.error ? errorMessage(assign.error) : undefined}
            onSubmit={form.submit((values) => {
                assign.mutate(assignPayload(values), { onSuccess: onClose })
            })}
        >
            {active.length === 0 ? (
                <InlineAlert title={copy.managed.assign.title}>
                    {copy.managed.assign.noActive}
                </InlineAlert>
            ) : null}
            <Field
                label={copy.managed.assign.fields.certificate.label}
                hint={copy.managed.assign.fields.certificate.hint}
                error={form.error('certificateId')}
                required
            >
                <Select
                    value={
                        form.values.certificateId === ''
                            ? undefined
                            : form.values.certificateId
                    }
                    onValueChange={(value) => {
                        form.set('certificateId', value)
                    }}
                    options={options}
                    placeholder={copy.managed.assign.placeholders.certificate}
                    disabled={active.length === 0}
                />
            </Field>
            <Field
                label={copy.managed.assign.fields.hostname.label}
                hint={copy.managed.assign.fields.hostname.hint}
                error={form.error('hostname')}
                required
            >
                <TextInput
                    {...form.bind('hostname')}
                    mono
                    placeholder={copy.managed.assign.placeholders.hostname}
                    autoComplete="off"
                    autoCapitalize="off"
                    spellCheck={false}
                />
            </Field>
        </FormSheet>
    )
}
