'use client'

import type { NetworkTlsCertificate } from '@deployer/bff-contracts'
import {
    errorMessage,
    Field,
    FormSheet,
    InlineAlert,
    Textarea,
    TextInput,
    useFormState,
} from '@deployer/ui/dashboard'

import { copy } from '@/domains/certificates/copy'
import { useUploadCertificate } from '@/domains/certificates/hooks'
import {
    emptyUploadForm,
    normalizeHostInput,
    rotationInfo,
    uploadFormErrors,
    uploadPayload,
} from '@/domains/certificates/models/management'

export function UploadCertificateSheet({
    certificates,
    initialHost = '',
    onClose,
}: {
    certificates: readonly NetworkTlsCertificate[]
    initialHost?: string
    onClose: () => void
}) {
    const upload = useUploadCertificate()
    const form = useFormState({
        initial: emptyUploadForm(initialHost),
        validate: (values) => uploadFormErrors(values),
    })
    const rotation = rotationInfo(form.values.host, certificates)
    const host = normalizeHostInput(form.values.host)
    const title = rotation.rotating
        ? copy.managed.upload.rotateTitle
        : copy.managed.upload.title
    const description = rotation.rotating
        ? copy.managed.upload.rotateDescription(host, rotation.nextVersion)
        : copy.managed.upload.description
    const submitLabel = rotation.rotating
        ? copy.managed.upload.rotateSubmit
        : copy.managed.upload.submit

    return (
        <FormSheet
            open
            onOpenChange={(open) => {
                if (!open) onClose()
            }}
            title={title}
            description={description}
            submitLabel={submitLabel}
            pending={upload.pending}
            error={upload.error ? errorMessage(upload.error) : undefined}
            onSubmit={form.submit((values) => {
                upload.mutate(uploadPayload(values), { onSuccess: onClose })
            })}
            size="lg"
        >
            {rotation.rotating ? (
                <InlineAlert title={copy.managed.upload.rotateTitle}>
                    {copy.managed.upload.rotationNotice(
                        host,
                        rotation.nextVersion
                    )}
                </InlineAlert>
            ) : null}
            <Field
                label={copy.managed.upload.fields.host.label}
                hint={copy.managed.upload.fields.host.hint}
                error={form.error('host')}
                required
            >
                <TextInput
                    {...form.bind('host')}
                    mono
                    placeholder={copy.managed.upload.placeholders.host}
                    autoComplete="off"
                    autoCapitalize="off"
                    spellCheck={false}
                />
            </Field>
            <Field
                label={copy.managed.upload.fields.chain.label}
                hint={copy.managed.upload.fields.chain.hint}
                error={form.error('certificateChainPem')}
                required
            >
                <Textarea
                    {...form.bind('certificateChainPem')}
                    mono
                    rows={7}
                    placeholder={copy.managed.upload.placeholders.chain}
                    spellCheck={false}
                    autoComplete="off"
                />
            </Field>
            <Field
                label={copy.managed.upload.fields.key.label}
                hint={copy.managed.upload.fields.key.hint}
                error={form.error('privateKeyPem')}
                required
            >
                <Textarea
                    {...form.bind('privateKeyPem')}
                    mono
                    rows={5}
                    placeholder={copy.managed.upload.placeholders.key}
                    spellCheck={false}
                    autoComplete="off"
                />
            </Field>
            <Field
                label={copy.managed.upload.fields.assignHostname.label}
                hint={copy.managed.upload.fields.assignHostname.hint}
                error={form.error('assignHostname')}
                optional
            >
                <TextInput
                    {...form.bind('assignHostname')}
                    mono
                    placeholder={
                        copy.managed.upload.placeholders.assignHostname
                    }
                    autoComplete="off"
                    autoCapitalize="off"
                    spellCheck={false}
                />
            </Field>
        </FormSheet>
    )
}
