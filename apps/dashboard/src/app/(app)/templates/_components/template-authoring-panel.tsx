'use client'

import { useState } from 'react'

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

import { useCreateTemplate } from '@/domains/templates/hooks'

const APP_CONFIG_DEFAULT = JSON.stringify(
    {
        image: 'nginx:1.27-alpine',
        port: 80,
        command: [],
        args: [],
        env: {},
        generatedSecrets: {},
        mounts: [],
    },
    null,
    2
)

/**
 * Operator template authoring embedded on the catalogue page. The form posts
 * the exact create contract (key/name/kind/scope/version/status/config), with
 * config entered as JSON so any template kind's contract config is accepted.
 */
export function TemplateAuthoringPanel() {
    const create = useCreateTemplate(() => {
        setKey('')
        setName('')
        setDescription('')
        setMetadataJson('')
    })
    const [key, setKey] = useState('')
    const [name, setName] = useState('')
    const [description, setDescription] = useState('')
    const [kind, setKind] = useState<'app' | 'database'>('app')
    const [scope, setScope] = useState<
        'global' | 'provider' | 'project' | 'environment' | 'run'
    >('project')
    const [version, setVersion] = useState('1.0.0')
    const [status, setStatus] = useState<
        'draft' | 'active' | 'deprecated' | 'archived'
    >('draft')
    const [configJson, setConfigJson] = useState(APP_CONFIG_DEFAULT)
    const [metadataJson, setMetadataJson] = useState('')
    const [localError, setLocalError] = useState<string | null>(null)

    const submit = () => {
        setLocalError(null)
        let config: unknown
        let metadata: Record<string, unknown> | undefined
        try {
            config = JSON.parse(configJson) as unknown
        } catch {
            setLocalError('Config is not valid JSON')
            return
        }
        if (metadataJson.trim() !== '') {
            try {
                const parsed = JSON.parse(metadataJson) as unknown
                if (
                    typeof parsed !== 'object' ||
                    parsed === null ||
                    Array.isArray(parsed)
                ) {
                    setLocalError('Metadata must be a JSON object')
                    return
                }
                metadata = parsed as Record<string, unknown>
            } catch {
                setLocalError('Metadata is not valid JSON')
                return
            }
        }
        create.mutate({
            key,
            name,
            ...(description.trim() === '' ? {} : { description }),
            kind,
            scope,
            version,
            status,
            ...(metadata === undefined ? {} : { metadata }),
            config,
        } as never)
    }

    const error = localError ?? create.error?.message ?? null

    return (
        <Panel
            title="Author a template"
            description="Platform operators create template rows here. Drafts are not installable until activated and verified."
            padded
        >
            <Stack gap={3}>
                {error !== null ? (
                    <InlineAlert tone="danger" title="Template create failed">
                        {error}
                    </InlineAlert>
                ) : null}
                <div className="grid gap-3 sm:grid-cols-2">
                    <Field label="Key">
                        <TextInput
                            value={key}
                            onChange={(event) => {
                                setKey(event.target.value)
                            }}
                        />
                    </Field>
                    <Field label="Name">
                        <TextInput
                            value={name}
                            onChange={(event) => {
                                setName(event.target.value)
                            }}
                        />
                    </Field>
                    <Field label="Kind">
                        <Select
                            value={kind}
                            onValueChange={(value) => {
                                setKind(value as 'app' | 'database')
                            }}
                            options={[
                                { value: 'app', label: 'app' },
                                { value: 'database', label: 'database' },
                            ]}
                        />
                    </Field>
                    <Field label="Scope">
                        <Select
                            value={scope}
                            onValueChange={(value) => {
                                setScope(
                                    value as
                                        | 'global'
                                        | 'provider'
                                        | 'project'
                                        | 'environment'
                                        | 'run'
                                )
                            }}
                            options={[
                                { value: 'global', label: 'global' },
                                { value: 'provider', label: 'provider' },
                                { value: 'project', label: 'project' },
                                { value: 'environment', label: 'environment' },
                                { value: 'run', label: 'run' },
                            ]}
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
                                setStatus(
                                    value as
                                        | 'draft'
                                        | 'active'
                                        | 'deprecated'
                                        | 'archived'
                                )
                            }}
                            options={[
                                { value: 'draft', label: 'draft' },
                                { value: 'active', label: 'active' },
                                {
                                    value: 'deprecated',
                                    label: 'deprecated',
                                },
                                { value: 'archived', label: 'archived' },
                            ]}
                        />
                    </Field>
                </div>
                <Field label="Description">
                    <TextInput
                        value={description}
                        onChange={(event) => {
                            setDescription(event.target.value)
                        }}
                    />
                </Field>
                <Field label="Config (JSON)">
                    <Textarea
                        rows={8}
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
                <div>
                    <Button
                        variant="primary"
                        loading={create.pending}
                        disabled={
                            create.pending ||
                            key.trim() === '' ||
                            name.trim() === ''
                        }
                        onClick={submit}
                    >
                        Create template
                    </Button>
                </div>
            </Stack>
        </Panel>
    )
}
