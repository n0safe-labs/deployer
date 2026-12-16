'use client'

import { useState } from 'react'

import type { DeploymentTemplate } from '@deployer/contracts-entities'
import {
    Button,
    Field,
    InlineAlert,
    Panel,
    Select,
    Stack,
    TextInput,
    Textarea,
} from '@deployer/ui/dashboard'

import { useDeleteTemplate, useUpdateTemplate } from '@/domains/templates/hooks'

/**
 * Operator update/delete for the selected template row. The update sends the
 * edit contract fields (name/description/version/status/metadata/config); the
 * delete asks for a second click instead of a browser confirm.
 */
export function TemplateManagementPanel({
    template,
    onDeleted,
}: {
    template: DeploymentTemplate
    onDeleted: () => void
}) {
    const update = useUpdateTemplate()
    const remove = useDeleteTemplate(onDeleted)
    const [name, setName] = useState(template.name)
    const [description, setDescription] = useState(template.description ?? '')
    const [status, setStatus] = useState(template.status)
    const [version, setVersion] = useState(template.version)
    const [configJson, setConfigJson] = useState(
        JSON.stringify(template.config, null, 2)
    )
    const [metadataJson, setMetadataJson] = useState(
        template.metadata === null
            ? ''
            : JSON.stringify(template.metadata, null, 2)
    )
    const [confirmDelete, setConfirmDelete] = useState(false)
    const [localError, setLocalError] = useState<string | null>(null)

    const submit = () => {
        setLocalError(null)
        let config: unknown
        try {
            config = JSON.parse(configJson) as unknown
        } catch {
            setLocalError('Config is not valid JSON')
            return
        }
        let metadata: Record<string, unknown> | null = null
        if (metadataJson.trim() !== '') {
            try {
                const parsed = JSON.parse(metadataJson) as unknown
                if (
                    typeof parsed !== 'object' ||
                    parsed === null ||
                    Array.isArray(parsed)
                ) {
                    setLocalError('Metadata must be a JSON object or empty')
                    return
                }
                metadata = parsed as Record<string, unknown>
            } catch {
                setLocalError('Metadata is not valid JSON')
                return
            }
        }
        update.mutate({
            id: template.id,
            name,
            description: description === '' ? null : description,
            status,
            version,
            config,
            metadata,
        } as never)
    }

    const error =
        localError ?? update.error?.message ?? remove.error?.message ?? null

    return (
        <Panel
            title="Manage template"
            description="Platform operators edit this version row or delete a non-system template."
            padded
        >
            <Stack gap={3}>
                {error !== null ? (
                    <InlineAlert tone="danger" title="Template action failed">
                        {error}
                    </InlineAlert>
                ) : null}
                <div className="grid gap-3 sm:grid-cols-2">
                    <Field label="Name">
                        <TextInput
                            value={name}
                            onChange={(event) => {
                                setName(event.target.value)
                            }}
                        />
                    </Field>
                    <Field label="Version">
                        <TextInput
                            value={version}
                            onChange={(event) => {
                                setVersion(event.target.value)
                            }}
                        />
                    </Field>
                    <Field label="Status">
                        <Select
                            value={status}
                            onValueChange={(value) => {
                                setStatus(value as DeploymentTemplate['status'])
                            }}
                            options={[
                                { value: 'draft', label: 'draft' },
                                { value: 'active', label: 'active' },
                                { value: 'deprecated', label: 'deprecated' },
                                { value: 'archived', label: 'archived' },
                            ]}
                        />
                    </Field>
                    <Field label="Description">
                        <TextInput
                            value={description}
                            onChange={(event) => {
                                setDescription(event.target.value)
                            }}
                        />
                    </Field>
                </div>
                <Field label="Config (JSON)">
                    <Textarea
                        rows={6}
                        value={configJson}
                        onChange={(event) => {
                            setConfigJson(event.target.value)
                        }}
                    />
                </Field>
                <Field label="Metadata (JSON object, optional)">
                    <Textarea
                        rows={3}
                        value={metadataJson}
                        onChange={(event) => {
                            setMetadataJson(event.target.value)
                        }}
                    />
                </Field>
                <div className="flex flex-wrap gap-2">
                    <Button
                        variant="primary"
                        loading={update.pending}
                        disabled={update.pending || remove.pending}
                        onClick={submit}
                    >
                        Save template
                    </Button>
                    {template.isSystem ? (
                        <p className="text-muted-foreground text-sm">
                            System templates cannot be deleted.
                        </p>
                    ) : confirmDelete ? (
                        <Button
                            variant="quiet"
                            loading={remove.pending}
                            disabled={remove.pending}
                            onClick={() => {
                                remove.mutate({ id: template.id })
                            }}
                        >
                            Confirm delete
                        </Button>
                    ) : (
                        <Button
                            variant="quiet"
                            disabled={remove.pending}
                            onClick={() => {
                                setConfirmDelete(true)
                            }}
                        >
                            Delete template
                        </Button>
                    )}
                </div>
            </Stack>
        </Panel>
    )
}
