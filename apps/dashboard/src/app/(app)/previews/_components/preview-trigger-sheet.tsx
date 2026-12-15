'use client'

import { useState } from 'react'

import {
    errorMessage,
    Field,
    FormSheet,
    InlineAlert,
    Select,
    TextInput,
} from '@deployer/ui/dashboard'

import { previewCopy } from '@/domains/previews/copy'
import { useTriggerPrPreview } from '@/domains/previews/pr-previews/hooks'

interface ServiceChoice {
    id: string
    name: string
}

interface ConnectionChoice {
    id: string
    name: string
}

/** Start a preview by hand for a service and git-provider connection. */
export function PreviewTriggerSheet({
    services,
    connections,
    onClose,
}: {
    services: readonly ServiceChoice[]
    connections: readonly ConnectionChoice[]
    onClose: () => void
}) {
    const trigger = useTriggerPrPreview()
    const [serviceId, setServiceId] = useState(services[0]?.id ?? '')
    const [connectionId, setConnectionId] = useState(connections[0]?.id ?? '')
    const [pullRequestNumber, setPullRequestNumber] = useState('')
    const [headSha, setHeadSha] = useState('')
    const [headBranch, setHeadBranch] = useState('')
    const [baseBranch, setBaseBranch] = useState('')
    const [pullRequestUrl, setPullRequestUrl] = useState('')
    const [errors, setErrors] = useState<Record<string, string>>({})

    const noConnections = connections.length === 0

    const submit = () => {
        const next: Record<string, string> = {}
        const number = Number(pullRequestNumber.trim())
        if (serviceId === '') {
            next.serviceId = previewCopy.page.triggerValidation.service
        }
        if (connectionId === '') {
            next.connectionId = previewCopy.page.triggerValidation.connection
        }
        if (
            pullRequestNumber.trim() === '' ||
            !Number.isInteger(number) ||
            number < 1
        ) {
            next.pullRequestNumber =
                previewCopy.page.triggerValidation.pullRequestNumber
        }
        if (headSha.trim() === '') {
            next.headSha = previewCopy.page.triggerValidation.headSha
        }
        if (headBranch.trim() === '') {
            next.headBranch = previewCopy.page.triggerValidation.headBranch
        }
        if (baseBranch.trim() === '') {
            next.baseBranch = previewCopy.page.triggerValidation.baseBranch
        }
        setErrors(next)
        if (Object.keys(next).length > 0) return
        const url = pullRequestUrl.trim()
        trigger.mutate(
            {
                serviceId,
                connectionId,
                pullRequestNumber: number,
                headSha: headSha.trim(),
                headBranch: headBranch.trim(),
                baseBranch: baseBranch.trim(),
                ...(url === '' ? {} : { pullRequestUrl: url }),
            },
            { onSuccess: onClose }
        )
    }

    return (
        <FormSheet
            open
            onOpenChange={(open) => {
                if (!open) onClose()
            }}
            title={previewCopy.page.triggerTitle}
            description={previewCopy.page.triggerDescription}
            submitLabel={previewCopy.page.triggerSubmit}
            pending={trigger.pending}
            submitDisabled={noConnections}
            error={trigger.error ? errorMessage(trigger.error) : undefined}
            onSubmit={(event) => {
                event.preventDefault()
                if (!noConnections) submit()
            }}
        >
            {noConnections ? (
                <InlineAlert
                    tone="warn"
                    title={previewCopy.page.triggerNoConnectionTitle}
                >
                    {previewCopy.page.triggerNoConnection}
                </InlineAlert>
            ) : null}
            <Field
                label={previewCopy.page.triggerFields.service.label}
                error={errors.serviceId}
                required
            >
                <Select
                    value={serviceId === '' ? undefined : serviceId}
                    onValueChange={setServiceId}
                    options={services.map((service) => ({
                        value: service.id,
                        label: service.name,
                    }))}
                />
            </Field>
            <Field
                label={previewCopy.page.triggerFields.connection.label}
                error={errors.connectionId}
                required
            >
                <Select
                    value={connectionId === '' ? undefined : connectionId}
                    onValueChange={setConnectionId}
                    options={connections.map((connection) => ({
                        value: connection.id,
                        label: connection.name,
                    }))}
                />
            </Field>
            <Field
                label={previewCopy.page.triggerFields.pullRequestNumber.label}
                hint={previewCopy.page.triggerFields.pullRequestNumber.hint}
                error={errors.pullRequestNumber}
                required
            >
                <TextInput
                    type="number"
                    inputMode="numeric"
                    min={1}
                    value={pullRequestNumber}
                    placeholder={
                        previewCopy.page.triggerPlaceholders.pullRequestNumber
                    }
                    onChange={(event) => {
                        setPullRequestNumber(event.target.value)
                    }}
                />
            </Field>
            <Field
                label={previewCopy.page.triggerFields.headSha.label}
                hint={previewCopy.page.triggerFields.headSha.hint}
                error={errors.headSha}
                required
            >
                <TextInput
                    mono
                    value={headSha}
                    placeholder={previewCopy.page.triggerPlaceholders.headSha}
                    onChange={(event) => {
                        setHeadSha(event.target.value)
                    }}
                />
            </Field>
            <Field
                label={previewCopy.page.triggerFields.headBranch.label}
                error={errors.headBranch}
                required
            >
                <TextInput
                    mono
                    value={headBranch}
                    placeholder={
                        previewCopy.page.triggerPlaceholders.headBranch
                    }
                    onChange={(event) => {
                        setHeadBranch(event.target.value)
                    }}
                />
            </Field>
            <Field
                label={previewCopy.page.triggerFields.baseBranch.label}
                error={errors.baseBranch}
                required
            >
                <TextInput
                    mono
                    value={baseBranch}
                    placeholder={
                        previewCopy.page.triggerPlaceholders.baseBranch
                    }
                    onChange={(event) => {
                        setBaseBranch(event.target.value)
                    }}
                />
            </Field>
            <Field
                label={previewCopy.page.triggerFields.pullRequestUrl.label}
                hint={previewCopy.page.triggerFields.pullRequestUrl.hint}
                optional
            >
                <TextInput
                    value={pullRequestUrl}
                    placeholder={
                        previewCopy.page.triggerPlaceholders.pullRequestUrl
                    }
                    onChange={(event) => {
                        setPullRequestUrl(event.target.value)
                    }}
                />
            </Field>
        </FormSheet>
    )
}
