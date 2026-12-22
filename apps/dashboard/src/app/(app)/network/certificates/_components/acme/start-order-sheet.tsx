'use client'

import { useState } from 'react'

import type { AcmeHttp01OrderView } from '@deployer/bff-contracts/modules/acme-http01/schemas'
import {
    Field,
    FormSheet,
    Select,
    Textarea,
    TextInput,
    errorMessage,
    useFormState,
} from '@deployer/ui/dashboard'

import { copy } from '@/domains/certificates/copy'
import { useStartAcmeHttp01Order } from '@/domains/certificates/hooks'
import {
    acmeHttp01IdempotencyKey,
    acmeHttp01StartFormErrors,
    acmeHttp01StartPayload,
    emptyAcmeHttp01StartForm,
} from '@/domains/certificates/models/acme-http01-orders'

const OWNER_KIND_OPTIONS = [
    {
        value: 'status_page_custom_domain',
        label: copy.acmeHttp01.ownerKinds.status_page_custom_domain,
    },
    {
        value: 'custom_certificate',
        label: copy.acmeHttp01.ownerKinds.custom_certificate,
    },
]

export function AcmeHttp01StartSheet({
    onClose,
    onStarted,
}: {
    onClose: () => void
    onStarted?: (order: AcmeHttp01OrderView) => void
}) {
    const start = useStartAcmeHttp01Order()
    const [initial] = useState(() =>
        emptyAcmeHttp01StartForm(acmeHttp01IdempotencyKey())
    )
    const form = useFormState({
        initial,
        validate: (values) => acmeHttp01StartFormErrors(values),
    })

    return (
        <FormSheet
            open
            onOpenChange={(open) => {
                if (!open) onClose()
            }}
            title={copy.acmeHttp01.start.title}
            description={copy.acmeHttp01.start.description}
            submitLabel={copy.acmeHttp01.start.submit}
            pending={start.pending}
            error={start.error ? errorMessage(start.error) : undefined}
            onSubmit={form.submit((values) => {
                start.mutate(acmeHttp01StartPayload(values), {
                    onSuccess: (order) => {
                        onClose()
                        onStarted?.(order)
                    },
                })
            })}
            size="lg"
        >
            <Field
                label={copy.acmeHttp01.start.fields.domains.label}
                hint={copy.acmeHttp01.start.fields.domains.hint}
                error={form.error('domains')}
                required
            >
                <Textarea
                    {...form.bind('domains')}
                    mono
                    rows={4}
                    placeholder={copy.acmeHttp01.start.placeholders.domains}
                    autoComplete="off"
                    autoCapitalize="off"
                    spellCheck={false}
                />
            </Field>
            <Field
                label={copy.acmeHttp01.start.fields.hostname.label}
                hint={copy.acmeHttp01.start.fields.hostname.hint}
                error={form.error('hostname')}
                optional
            >
                <TextInput
                    {...form.bind('hostname')}
                    mono
                    placeholder={copy.acmeHttp01.start.placeholders.hostname}
                    autoComplete="off"
                    autoCapitalize="off"
                    spellCheck={false}
                />
            </Field>
            <Field
                label={copy.acmeHttp01.start.fields.ownerKind.label}
                hint={copy.acmeHttp01.start.fields.ownerKind.hint}
                error={form.error('ownerKind')}
                optional
            >
                <Select
                    value={form.values.ownerKind}
                    onValueChange={(value) => {
                        form.set('ownerKind', value)
                    }}
                    options={OWNER_KIND_OPTIONS}
                    placeholder={copy.acmeHttp01.start.placeholders.ownerKind}
                />
            </Field>
            <Field
                label={copy.acmeHttp01.start.fields.ownerId.label}
                hint={copy.acmeHttp01.start.fields.ownerId.hint}
                error={form.error('ownerId')}
                optional
            >
                <TextInput
                    {...form.bind('ownerId')}
                    mono
                    placeholder={copy.acmeHttp01.start.placeholders.ownerId}
                    maxLength={200}
                    autoComplete="off"
                    autoCapitalize="off"
                    spellCheck={false}
                />
            </Field>
            <Field
                label={copy.acmeHttp01.start.fields.contactEmail.label}
                hint={copy.acmeHttp01.start.fields.contactEmail.hint}
                error={form.error('contactEmail')}
                optional
            >
                <TextInput
                    {...form.bind('contactEmail')}
                    type="email"
                    placeholder={
                        copy.acmeHttp01.start.placeholders.contactEmail
                    }
                    maxLength={320}
                    autoComplete="email"
                />
            </Field>
            <Field
                label={copy.acmeHttp01.start.fields.directoryUrl.label}
                hint={copy.acmeHttp01.start.fields.directoryUrl.hint}
                error={form.error('directoryUrl')}
                optional
            >
                <TextInput
                    {...form.bind('directoryUrl')}
                    mono
                    type="url"
                    placeholder={
                        copy.acmeHttp01.start.placeholders.directoryUrl
                    }
                    maxLength={2048}
                    autoComplete="off"
                    autoCapitalize="off"
                    spellCheck={false}
                />
            </Field>
        </FormSheet>
    )
}
