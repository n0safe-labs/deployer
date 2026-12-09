'use client'

import type { BillingCostCentre } from '@deployer/bff-contracts/modules/billing'
import {
    Field,
    FormSheet,
    Select,
    TextInput,
    rules,
    useFormState,
} from '@deployer/ui/dashboard'

import {
    useAssignCostCentre,
    useCreateCostCentre,
    useUpdateCostCentre,
} from '@/domains/usage/billing/hooks'

/**
 * Create or rename a cost centre. The code is what the showback groups by, so it
 * is stable and unique in the organization.
 */
export function CostCentreSheet({
    costCentre,
    onClose,
}: {
    costCentre: BillingCostCentre | null
    onClose: () => void
}) {
    const create = useCreateCostCentre()
    const update = useUpdateCostCentre()
    const mutation = costCentre === null ? create : update

    const form = useFormState({
        initial: {
            name: costCentre?.name ?? '',
            code: costCentre?.code ?? '',
            description: costCentre?.description ?? '',
        },
        rules: {
            name: [rules.required('Enter a cost centre name')],
            code: [rules.required('Enter a code, e.g. ENG')],
        },
    })

    return (
        <FormSheet
            open
            onOpenChange={(open) => {
                if (!open) onClose()
            }}
            title={
                costCentre === null
                    ? 'Create a cost centre'
                    : `Cost centre: ${costCentre.name}`
            }
            description="A cost centre is the label cost is attributed to. Projects and environments are assigned to it on the cost screen."
            submitLabel={
                costCentre === null ? 'Create cost centre' : 'Save cost centre'
            }
            pending={mutation.pending}
            onSubmit={form.submit((values) => {
                const description = values.description.trim()
                if (costCentre === null) {
                    create.mutate(
                        {
                            name: values.name.trim(),
                            code: values.code.trim(),
                            ...(description === '' ? {} : { description }),
                        },
                        { onSuccess: onClose }
                    )
                    return
                }
                update.mutate(
                    {
                        id: costCentre.id,
                        name: values.name.trim(),
                        code: values.code.trim(),
                        description: description === '' ? null : description,
                    },
                    { onSuccess: onClose }
                )
            })}
        >
            <Field
                label="Name"
                hint="The human name, e.g. Engineering."
                error={form.error('name')}
                required
            >
                <TextInput {...form.bind('name')} autoComplete="off" />
            </Field>
            <Field
                label="Code"
                hint="The stable key showback groups by, e.g. ENG."
                error={form.error('code')}
                required
            >
                <TextInput {...form.bind('code')} autoComplete="off" mono />
            </Field>
            <Field label="Description" optional>
                <TextInput {...form.bind('description')} autoComplete="off" />
            </Field>
        </FormSheet>
    )
}

/** Assign one project (optionally one environment) to a cost centre. */
export function CostCentreAssignmentSheet({
    costCentre,
    projects,
    onClose,
}: {
    costCentre: BillingCostCentre
    projects: readonly { value: string; label: string }[]
    onClose: () => void
}) {
    const assign = useAssignCostCentre()

    const form = useFormState({
        initial: { projectId: '', environment: '' },
        rules: {
            projectId: [rules.required('Select the project to assign')],
        },
    })

    return (
        <FormSheet
            open
            onOpenChange={(open) => {
                if (!open) onClose()
            }}
            title={`Assign a project to ${costCentre.name}`}
            description="One project (optionally one environment) belongs to this cost centre. Leave the environment blank to cover every environment."
            submitLabel="Assign project"
            pending={assign.pending}
            onSubmit={form.submit((values) => {
                assign.mutate(
                    {
                        costCentreId: costCentre.id,
                        projectId: values.projectId,
                        ...(values.environment.trim() === ''
                            ? {}
                            : { environment: values.environment.trim() }),
                    },
                    { onSuccess: onClose }
                )
            })}
        >
            <Field label="Project" error={form.error('projectId')} required>
                <Select
                    value={form.values.projectId}
                    onValueChange={(value) => {
                        form.set('projectId', value)
                    }}
                    options={projects}
                    placeholder="Select a project"
                />
            </Field>
            <Field
                label="Environment"
                hint="Leave blank for every environment."
                optional
            >
                <TextInput
                    {...form.bind('environment')}
                    autoComplete="off"
                    placeholder="production"
                />
            </Field>
        </FormSheet>
    )
}
