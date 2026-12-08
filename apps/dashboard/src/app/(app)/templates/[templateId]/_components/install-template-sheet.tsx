'use client'

import { useEffect, useRef, useState } from 'react'

import type {
    DeploymentTemplate,
    TemplateInstallInput,
} from '@deployer/contracts-entities'
import { templateEnvironmentSchema } from '@deployer/contracts-entities'
import {
    errorMessage,
    Field,
    FormSheet,
    InlineAlert,
    Select,
    Switch,
    TextInput,
} from '@deployer/ui/dashboard'

import {
    useInstallTemplate,
    useTemplateProjectChoices,
} from '@/domains/templates/hooks'
import type {
    TemplateCompatibilitySummary,
    TemplateValidationSummary,
} from '@/domains/templates/model'

const ENVIRONMENT_OPTIONS = templateEnvironmentSchema.options.map(
    (environment) => ({
        value: environment,
        label: environment,
    })
)

/**
 * Install a template through the real `template.install` use case: it creates or
 * reuses a project, then the environment and service rows.
 *
 * ── ONE KEY PER DIALOG ──────────────────────────────────────────────────────
 * The key is minted when the sheet opens and reused by every submit in that
 * attempt, so pressing Install again after a timeout/dropped response returns the
 * first result instead of creating a second database. Closing and reopening is a
 * new install, so it mints a new key.
 *
 * Compatibility shown here is the INSTALL GATE: evaluated server-side from facts
 * the platform reports. Unknown facts warn but do not block; the what-if facts in
 * the panel above are a separate preview and never travel with the install.
 */
export function InstallTemplateSheet({
    template,
    validation,
    compatibility,
    open,
    onOpenChange,
}: {
    template: DeploymentTemplate
    validation: TemplateValidationSummary
    compatibility: TemplateCompatibilitySummary
    open: boolean
    onOpenChange: (open: boolean) => void
}) {
    const projects = useTemplateProjectChoices()
    const [projectChoice, setProjectChoice] = useState('new')
    const [projectName, setProjectName] = useState('')
    const [name, setName] = useState(template.key)
    const [environment, setEnvironment] =
        useState<TemplateInstallInput['environment']>('production')
    const [deploy, setDeploy] = useState(false)
    const idempotencyKey = useRef(crypto.randomUUID())
    const install = useInstallTemplate(() => {
        onOpenChange(false)
    })

    useEffect(() => {
        if (open) idempotencyKey.current = crypto.randomUUID()
    }, [open])

    const submit = () => {
        install.mutate({
            templateId: template.id,
            name: name.trim() === '' ? undefined : name.trim(),
            ...(projectChoice === 'new'
                ? projectName.trim() === ''
                    ? {}
                    : { projectName: projectName.trim() }
                : { projectId: projectChoice }),
            environment,
            deploy,
            env: {},
            idempotencyKey: idempotencyKey.current,
        })
    }

    return (
        <FormSheet
            open={open}
            onOpenChange={onOpenChange}
            title={`Install ${template.name}`}
            description={`Creates a real project, environment and service from the stored ${template.version} template.`}
            submitLabel="Install template"
            pending={install.pending}
            submitDisabled={
                compatibility.tone === 'fault' || validation.tone === 'fault'
            }
            error={install.error ? errorMessage(install.error) : undefined}
            onSubmit={(event) => {
                event.preventDefault()
                submit()
            }}
        >
            {validation.tone === 'fault' ? (
                <InlineAlert
                    tone="danger"
                    title="The template has validation errors"
                >
                    Fix the {validation.errors} error
                    {validation.errors === 1 ? '' : 's'} shown on the detail
                    page before installing it.
                </InlineAlert>
            ) : null}
            {compatibility.tone === 'fault' ? (
                <InlineAlert
                    tone="danger"
                    title="The install gate fails a declared requirement"
                >
                    {compatibility.reasons.join('; ')}
                </InlineAlert>
            ) : compatibility.tone === 'idle' ? (
                <InlineAlert tone="warn" title="Compatibility is unknown">
                    {compatibility.warnings.length > 0
                        ? compatibility.warnings.join('; ')
                        : 'The server reports no node fact this template declares, so the install gate cannot check it. Unknown does not block the install.'}
                </InlineAlert>
            ) : null}

            <Field
                label="Project"
                hint="Reuse a project, or create one for this install."
            >
                <Select
                    value={projectChoice}
                    onValueChange={setProjectChoice}
                    options={[
                        { value: 'new', label: 'Create a new project' },
                        ...projects.options.map((project) => ({
                            value: project.value,
                            label: project.label,
                            description: project.archived
                                ? 'Archived'
                                : undefined,
                        })),
                    ]}
                />
            </Field>

            {projectChoice === 'new' ? (
                <Field
                    label="Project name"
                    hint="Leave empty to name it after the template."
                    optional
                >
                    <TextInput
                        value={projectName}
                        onChange={(event) => {
                            setProjectName(event.target.value)
                        }}
                        placeholder={`${template.name} install`}
                        autoComplete="off"
                    />
                </Field>
            ) : null}

            <Field
                label="Service name"
                hint="How the created service is listed in the tree."
            >
                <TextInput
                    value={name}
                    onChange={(event) => {
                        setName(event.target.value)
                    }}
                    autoComplete="off"
                />
            </Field>

            <Field label="Environment">
                <Select
                    value={environment}
                    onValueChange={(value) => {
                        setEnvironment(
                            value as TemplateInstallInput['environment']
                        )
                    }}
                    options={ENVIRONMENT_OPTIONS}
                />
            </Field>

            <Switch
                checked={deploy}
                onCheckedChange={setDeploy}
                label="Deploy after install"
                description="Hands the new service to the existing deployment runner. Nothing is deployed when this is off."
            />
        </FormSheet>
    )
}
