'use client'

import { useState } from 'react'

import { useProjectContext } from '@/domains/tree/use-project-groups'

import {
    Field,
    FormSheet,
    Select,
    TextInput,
    useFormState,
    type SelectOption,
} from '@deployer/ui/dashboard'

import { useCreatePreview } from '../hooks'
import { slugify, toTtlOption, TTL_OPTIONS } from '../model'

import { OverridesEditor, overridesValid, type OverrideRow } from './list-inputs'

const INITIAL = { serviceId: '', branch: 'main', ttl: '24h' }

/**
 * "Create preview by hand": build one service of this project from a branch or commit without
 * waiting for a pull request. The preview is a sample: it appears in the list as Building, then
 * Live, and lasts until the page is reloaded.
 */
export function CreatePreviewSheet({
    projectId,
    open,
    onOpenChange,
    defaultServiceId,
}: {
    projectId: string
    open: boolean
    onOpenChange: (open: boolean) => void
    /** Preselects a service (the service page). */
    defaultServiceId?: string
}) {
    const project = useProjectContext(projectId)
    const services = project.services
    const options: SelectOption[] = services.map((service) => ({
        value: service.id,
        label: service.name,
    }))

    const [overrides, setOverrides] = useState<OverrideRow[]>([])
    const form = useFormState({
        initial: { ...INITIAL, serviceId: defaultServiceId ?? '' },
        validate: (values) => {
            const errors: Partial<Record<keyof typeof INITIAL, string>> = {}
            if (values.serviceId === '') errors.serviceId = 'Choose the service to build'
            const branch = values.branch.trim()
            if (branch === '') errors.branch = 'Enter a branch name or a commit'
            else if (/\s/.test(branch)) errors.branch = 'A branch or commit has no spaces'
            else if (slugify(branch) === '') {
                errors.branch = 'Use at least one letter or number'
            }
            return errors
        },
    })

    const close = (next: boolean) => {
        if (!next) {
            form.reset()
            setOverrides([])
        }
        onOpenChange(next)
    }

    const create = useCreatePreview(() => {
        close(false)
    })

    const service = services.find((entry) => entry.id === form.values.serviceId)
    const domain = project.baseDomain

    return (
        <FormSheet
            open={open}
            onOpenChange={close}
            title="Create preview by hand"
            description="Build one service from any branch or commit and get an address to share. Pull requests do this on their own when the preview rules say so."
            submitLabel="Create preview"
            pending={create.pending}
            submitDisabled={options.length === 0 || !overridesValid(overrides)}
            onSubmit={form.submit((values) => {
                const target = services.find((entry) => entry.id === values.serviceId)
                if (target === undefined) return
                create.mutate({
                    projectId,
                    projectName: project.project?.name ?? null,
                    serviceId: target.id,
                    serviceName: target.name,
                    branch: values.branch.trim(),
                    ttl: toTtlOption(values.ttl),
                    overrides,
                    baseDomain: domain,
                })
            })}
        >
            <Field
                label="Service"
                error={form.error('serviceId')}
                hint={
                    options.length === 0 && !project.pending
                        ? 'This project has no service to build yet. Add a service first.'
                        : undefined
                }
                required
            >
                <Select
                    value={form.values.serviceId}
                    onValueChange={(next) => {
                        form.set('serviceId', next)
                    }}
                    options={options}
                    placeholder={project.pending ? 'Loading services…' : 'Choose a service'}
                    disabled={options.length === 0}
                />
            </Field>
            <Field
                label="Branch or commit"
                hint="A branch name or a full or short commit hash."
                error={form.error('branch')}
                required
            >
                <TextInput {...form.bind('branch')} mono autoComplete="off" />
            </Field>
            <Field
                label="Time to live"
                hint="The preview is destroyed after this long. You can extend it later."
            >
                <Select
                    value={form.values.ttl}
                    onValueChange={(next) => {
                        form.set('ttl', next)
                    }}
                    options={TTL_OPTIONS.map((option) => ({
                        value: option.value,
                        label: option.label,
                    }))}
                />
            </Field>
            <Field
                label="Variable overrides"
                optional
                group
                hint={
                    service === undefined
                        ? 'Replace or add variables for this preview only. Production variables are copied when the preview rules say so.'
                        : `Replace or add variables for this ${service.name} preview only.`
                }
            >
                <OverridesEditor value={overrides} onChange={setOverrides} />
            </Field>
        </FormSheet>
    )
}
