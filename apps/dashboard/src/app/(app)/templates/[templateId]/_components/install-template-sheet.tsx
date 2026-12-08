'use client'

import { useRef, useState } from 'react'

import type { TemplateConfigView } from '@deployer/bff-contracts'
import type {
    DeploymentTemplate,
    TemplateInstallInput,
} from '@deployer/contracts-entities'
import { templateEnvironmentSchema } from '@deployer/contracts-entities'
import {
    Badge,
    Disclosure,
    errorMessage,
    Field,
    FormSheet,
    InlineAlert,
    KeyValueList,
    Section,
    Select,
    Switch,
    TextInput,
} from '@deployer/ui/dashboard'

import {
    useInstallTemplate,
    useTemplateProjectChoices,
} from '@/domains/templates/hooks'
import {
    configOverrideEnv,
    missingRequiredConfig,
    type TemplateCompatibilitySummary,
    type TemplateValidationSummary,
} from '@/domains/templates/model'

const ENVIRONMENT_OPTIONS = templateEnvironmentSchema.options.map(
    (environment) => ({
        value: environment,
        label: environment,
    })
)

function defaultHint(defaultValue: string | null): string {
    return defaultValue === null || defaultValue === ''
        ? 'Template default: none'
        : `Template default: ${defaultValue}`
}

function countLabel(count: number, singular: string): string {
    return `${String(count)} ${singular}${count === 1 ? '' : 's'}`
}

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
 * ── INSTALL IS NOT A BLACK BOX ──────────────────────────────────────────────
 * The selected version's config is reviewed before submit: typed settings are
 * read-only, environment defaults can be overridden, generated secrets promise a
 * value without ever showing one, and a missing required value blocks the write.
 *
 * Compatibility shown here is the INSTALL GATE: evaluated server-side from facts
 * the platform reports. Unknown facts warn but do not block; the what-if facts in
 * the panel above are a separate preview and never travel with the install.
 */
export function InstallTemplateSheet({
    template,
    config,
    validation,
    compatibility,
    open,
    onOpenChange,
}: {
    template: DeploymentTemplate
    config: TemplateConfigView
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
    const [overrides, setOverrides] = useState<Record<string, string>>({})
    const idempotencyKey = useRef(crypto.randomUUID())
    const install = useInstallTemplate(() => {
        onOpenChange(false)
    })

    const missing = missingRequiredConfig(config, overrides)
    const missingLabels = missing.map((key) => {
        for (const group of config.groups) {
            const field = group.fields.find((entry) => entry.key === key)
            if (field !== undefined) return field.label
        }
        return key
    })
    const effectiveOverrides = configOverrideEnv(config, overrides)
    const typedGroups = config.groups
        .map((group) => ({
            group,
            fields: group.fields.filter(
                (field) => !field.editable && !field.generated
            ),
        }))
        .filter((entry) => entry.fields.length > 0)
    const environmentGroups = config.groups
        .map((group) => ({
            group,
            fields: group.fields.filter(
                (field) => field.editable && !field.generated
            ),
        }))
        .filter((entry) => entry.fields.length > 0)
    const generatedFields = config.groups.flatMap((group) =>
        group.fields.filter((field) => field.generated)
    )
    const typedCount = typedGroups.reduce(
        (count, entry) => count + entry.fields.length,
        0
    )
    const hasConfig = config.groups.some((group) => group.fields.length > 0)

    const submit = () => {
        if (missing.length > 0) return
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
            env: configOverrideEnv(config, overrides),
            version: template.version,
            idempotencyKey: idempotencyKey.current,
        })
    }

    return (
        <FormSheet
            open={open}
            onOpenChange={onOpenChange}
            title={`Install ${template.name}`}
            description={`Creates a real project, environment and service from version ${template.version}.`}
            submitLabel="Install template"
            pending={install.pending}
            submitDisabled={
                compatibility.tone === 'fault' ||
                validation.tone === 'fault' ||
                missing.length > 0
            }
            error={install.error ? errorMessage(install.error) : undefined}
            onSubmit={(event) => {
                event.preventDefault()
                submit()
            }}
            size="lg"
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

            <div className="flex flex-wrap items-center gap-2">
                <Badge>v{template.version}</Badge>
                <span className="text-muted-foreground text-sm">
                    {countLabel(
                        Object.keys(config.defaults).length,
                        'template default'
                    )}{' '}
                    · {countLabel(config.generated.length, 'generated secret')}{' '}
                    ·{' '}
                    {countLabel(
                        Object.keys(effectiveOverrides).length,
                        'operator override'
                    )}
                </span>
            </div>

            {missing.length > 0 ? (
                <InlineAlert tone="warn" title="Required values are missing">
                    Set {missingLabels.join(', ')} before installing. A
                    generated secret does not need a value.
                </InlineAlert>
            ) : null}

            {!hasConfig ? (
                <p className="text-muted-foreground">
                    This kind has no environment config.
                </p>
            ) : null}

            {typedGroups.length > 0 ? (
                <Disclosure
                    title="Template settings"
                    meta={countLabel(typedCount, 'fixed setting')}
                >
                    <div className="space-y-4">
                        {typedGroups.map(({ group, fields }) => (
                            <Section key={group.id} as="h3" title={group.label}>
                                <KeyValueList
                                    items={fields.map((field) => ({
                                        label: field.label,
                                        value: (
                                            <span className="flex flex-wrap items-center gap-2">
                                                <span>
                                                    {field.defaultValue ??
                                                        'Not set'}
                                                </span>
                                                <Badge>Fixed</Badge>
                                            </span>
                                        ),
                                    }))}
                                />
                            </Section>
                        ))}
                    </div>
                </Disclosure>
            ) : null}

            {environmentGroups.map(({ group, fields }) => (
                <Section
                    key={group.id}
                    as="h3"
                    title={group.label}
                    description={group.description ?? undefined}
                >
                    <div className="space-y-4">
                        {fields.map((field) => (
                            <Field
                                key={field.key}
                                label={field.label}
                                hint={
                                    field.description ??
                                    defaultHint(field.defaultValue)
                                }
                                required={field.required}
                            >
                                <TextInput
                                    value={overrides[field.key] ?? ''}
                                    onChange={(event) => {
                                        const value = event.target.value
                                        setOverrides((current) => ({
                                            ...current,
                                            [field.key]: value,
                                        }))
                                    }}
                                    placeholder={
                                        field.defaultValue === null ||
                                        field.defaultValue === ''
                                            ? field.required
                                                ? 'Required at install'
                                                : 'No default'
                                            : field.defaultValue
                                    }
                                    autoComplete="off"
                                />
                            </Field>
                        ))}
                    </div>
                </Section>
            ))}

            {generatedFields.length > 0 ? (
                <Section as="h3" title="Generated secrets">
                    <p className="text-muted-foreground text-sm">
                        Generated once at install. The value is never shown here
                        or sent with this form.
                    </p>
                    <KeyValueList
                        items={generatedFields.map((field) => ({
                            label: field.label,
                            value: (
                                <span className="flex flex-wrap items-center gap-2">
                                    <span>Generated at install</span>
                                    <Badge>Secret</Badge>
                                    <Badge>Required</Badge>
                                </span>
                            ),
                        }))}
                    />
                </Section>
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
