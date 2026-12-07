'use client'

import { useState } from 'react'

import {
    Button,
    Field,
    InlineAlert,
    Panel,
    TextInput,
} from '@deployer/ui/dashboard'

import { NumberField } from '@/domains/service-settings/components/number-field'

import {
    useProjectResourceConfig,
    useUpdateProjectResourceConfig,
} from './hooks'

/** The bounds the project service enforces; mirrored so the form refuses before the round-trip. */
const MAX_SERVICES = { min: 1, max: 100 } as const

interface Draft {
    maxServicesPerProject?: number
    defaultCpuLimit?: string
    defaultMemoryLimit?: string
}

/**
 * The project's service quota and the defaults a new service starts with.
 *
 * Only a real project group carries a `projectId`, so this panel renders on the group
 * Settings tab for live projects. Raising the quota is what clears "Project service quota
 * reached: 20 of 20" without a deploy.
 */
export function ProjectLimitsPanel({
    projectId,
    readOnly = false,
}: {
    projectId: string
    readOnly?: boolean
}) {
    const query = useProjectResourceConfig(projectId)
    const update = useUpdateProjectResourceConfig(projectId)
    const [draft, setDraft] = useState<Draft>({})

    if (query.isPending) {
        return (
            <Panel title="Service limits" padded>
                <p className="text-muted-foreground text-sm">
                    Reading the service limits…
                </p>
            </Panel>
        )
    }

    const data = query.data
    if (query.isError || data === undefined) {
        return (
            <InlineAlert
                tone="danger"
                title="The service limits could not be read"
            >
                {query.error instanceof Error
                    ? query.error.message
                    : 'Reload the page.'}
            </InlineAlert>
        )
    }

    const maxServices =
        draft.maxServicesPerProject ?? data.maxServicesPerProject
    const cpu = draft.defaultCpuLimit ?? data.defaultCpuLimit
    const memory = draft.defaultMemoryLimit ?? data.defaultMemoryLimit

    const maxProblem =
        !Number.isInteger(maxServices) ||
        maxServices < MAX_SERVICES.min ||
        maxServices > MAX_SERVICES.max
            ? `Enter a whole number between ${String(MAX_SERVICES.min)} and ${String(MAX_SERVICES.max)}.`
            : undefined

    const dirty = Object.keys(draft).length > 0
    const canSave =
        !readOnly &&
        dirty &&
        maxProblem === undefined &&
        cpu.trim() !== '' &&
        memory.trim() !== ''

    return (
        <Panel
            title="Service limits"
            description="The most services this project may hold, and the resources a new service starts with."
            padded
        >
            <div className="max-w-2xl space-y-4">
                <Field
                    label="Maximum services"
                    hint="Caps the services this project can create. Raise it when the project is full."
                    error={
                        draft.maxServicesPerProject === undefined
                            ? undefined
                            : maxProblem
                    }
                >
                    <NumberField
                        value={maxServices}
                        min={MAX_SERVICES.min}
                        max={MAX_SERVICES.max}
                        step={1}
                        disabled={readOnly}
                        ariaLabel="Maximum services"
                        onChange={(next) => {
                            setDraft((entries) => ({
                                ...entries,
                                maxServicesPerProject: next ?? Number.NaN,
                            }))
                        }}
                    />
                </Field>

                <div className="grid gap-4 sm:grid-cols-2">
                    <Field
                        label="Default CPU limit"
                        hint="Applied to a service that does not set its own, for example 0.5."
                    >
                        <TextInput
                            value={cpu}
                            mono
                            disabled={readOnly}
                            onChange={(event) => {
                                setDraft((entries) => ({
                                    ...entries,
                                    defaultCpuLimit: event.target.value,
                                }))
                            }}
                        />
                    </Field>
                    <Field
                        label="Default memory limit"
                        hint="Applied to a service that does not set its own, for example 512MB."
                    >
                        <TextInput
                            value={memory}
                            mono
                            disabled={readOnly}
                            onChange={(event) => {
                                setDraft((entries) => ({
                                    ...entries,
                                    defaultMemoryLimit: event.target.value,
                                }))
                            }}
                        />
                    </Field>
                </div>

                <div className="flex justify-end gap-2">
                    <Button
                        variant="secondary"
                        disabled={!dirty || update.pending}
                        onClick={() => {
                            setDraft({})
                        }}
                    >
                        Reset
                    </Button>
                    <Button
                        variant="primary"
                        disabled={!canSave || update.pending}
                        loading={update.pending}
                        onClick={() => {
                            update.mutate(draft, {
                                onSuccess: () => {
                                    setDraft({})
                                },
                            })
                        }}
                    >
                        Save limits
                    </Button>
                </div>
            </div>
        </Panel>
    )
}
