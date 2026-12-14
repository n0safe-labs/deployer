'use client'

import { useState } from 'react'

import { Panel } from '@deployer/ui/dashboard'

import { useServiceEnvironments } from '@/domains/services/hooks'

import { useCloneEnvironment } from '../hooks'
import {
    CLONE_INCLUDE_DEFAULTS,
    cloneErrorMessage,
    copiedLines,
    skippedLines,
    type EnvironmentCloneInclude,
} from '../models'

const INCLUDE_FIELDS: {
    key: keyof EnvironmentCloneInclude
    label: string
    hint: string
}[] = [
    {
        key: 'config',
        label: 'Configuration',
        hint: 'Rules, trigger, domain and deployment config.',
    },
    {
        key: 'variables',
        label: 'Variables',
        hint: 'Environment variables, secrets included.',
    },
    {
        key: 'secretReferences',
        label: 'Secret references',
        hint: 'Named secret bindings, re-pointed at the copied variables.',
    },
    {
        key: 'services',
        label: 'Service set',
        hint: 'Which services run in the environment, with their overrides.',
    },
]

/**
 * Clone one environment with include flags, and show the manifest the
 * project service really wrote: copied counts, every skipped row, and the
 * warnings for excluded categories. A refusal surfaces the server sentence;
 * there is no success state without a manifest.
 */
export function EnvironmentClonePanel({
    projectId,
    serviceId,
}: {
    projectId: string
    serviceId: string
}) {
    const environments = useServiceEnvironments(serviceId)
    const rows = environments.data?.environments ?? []
    const clone = useCloneEnvironment()

    const [sourceId, setSourceId] = useState('')
    const [name, setName] = useState('')
    const [include, setInclude] = useState<EnvironmentCloneInclude>(
        CLONE_INCLUDE_DEFAULTS
    )

    const sourceEnvironmentId = sourceId === '' ? (rows[0]?.id ?? '') : sourceId
    const manifest = clone.data

    return (
        <Panel title="Clone an environment" padded>
            <div className="space-y-4">
                <p className="text-muted-foreground max-w-prose text-sm">
                    Copy only the parts you select into a new environment. The
                    result lists exactly what was copied and what was
                    deliberately left behind.
                </p>

                {environments.isPending ? (
                    <p className="text-muted-foreground text-sm">
                        Reading this project&apos;s environments…
                    </p>
                ) : rows.length === 0 ? (
                    <p className="text-muted-foreground text-sm">
                        This project has no environments to clone from yet.
                    </p>
                ) : (
                    <div className="space-y-4">
                        <div className="flex flex-wrap items-end gap-3">
                            <label className="space-y-1 text-sm">
                                <span className="block font-medium">
                                    Source environment
                                </span>
                                <select
                                    aria-label="Source environment"
                                    className="border-input bg-background min-w-44 rounded-md border px-2 py-1.5"
                                    value={sourceEnvironmentId}
                                    onChange={(event) => {
                                        setSourceId(event.target.value)
                                    }}
                                >
                                    {rows.map((environment) => (
                                        <option
                                            key={environment.id}
                                            value={environment.id}
                                        >
                                            {environment.name} (
                                            {environment.kind})
                                        </option>
                                    ))}
                                </select>
                            </label>
                            <label className="space-y-1 text-sm">
                                <span className="block font-medium">
                                    New environment name
                                </span>
                                <input
                                    aria-label="New environment name"
                                    className="border-input bg-background min-w-52 rounded-md border px-2 py-1.5"
                                    placeholder="e.g. staging-2"
                                    value={name}
                                    onChange={(event) => {
                                        setName(event.target.value)
                                    }}
                                />
                            </label>
                        </div>

                        <fieldset className="space-y-2">
                            <legend className="text-sm font-medium">
                                Include
                            </legend>
                            {INCLUDE_FIELDS.map((field) => (
                                <label
                                    key={field.key}
                                    className="flex items-start gap-2 text-sm"
                                >
                                    <input
                                        type="checkbox"
                                        className="mt-0.5"
                                        checked={include[field.key]}
                                        onChange={(event) => {
                                            setInclude((current) => ({
                                                ...current,
                                                [field.key]:
                                                    event.target.checked,
                                            }))
                                        }}
                                    />
                                    <span>
                                        <span className="font-medium">
                                            {field.label}
                                        </span>{' '}
                                        <span className="text-muted-foreground">
                                            {field.hint}
                                        </span>
                                    </span>
                                </label>
                            ))}
                        </fieldset>

                        <button
                            type="button"
                            className="bg-primary text-primary-foreground rounded-md px-3 py-1.5 text-sm font-medium disabled:opacity-50"
                            disabled={
                                clone.isPending ||
                                sourceEnvironmentId === '' ||
                                name.trim() === '' ||
                                projectId === ''
                            }
                            onClick={() => {
                                clone.mutate({
                                    projectId,
                                    environmentId: sourceEnvironmentId,
                                    body: { name: name.trim(), include },
                                })
                            }}
                        >
                            {clone.isPending ? 'Cloning…' : 'Clone environment'}
                        </button>

                        {clone.isError ? (
                            <p role="alert" className="text-fault text-sm">
                                {cloneErrorMessage(clone.error)}
                            </p>
                        ) : null}

                        {manifest !== undefined ? (
                            <div className="space-y-3 border-t pt-3">
                                <p className="text-sm font-medium">
                                    Cloned as {manifest.environment.name}
                                </p>
                                <dl className="grid grid-cols-2 gap-x-4 gap-y-1 text-sm sm:grid-cols-4">
                                    {copiedLines(manifest).map((line) => (
                                        <div key={line.label}>
                                            <dt className="text-muted-foreground">
                                                {line.label}
                                            </dt>
                                            <dd className="font-medium">
                                                {line.value}
                                            </dd>
                                        </div>
                                    ))}
                                </dl>
                                {manifest.warnings.length > 0 ? (
                                    <ul className="space-y-1 text-sm">
                                        {manifest.warnings.map((warning) => (
                                            <li
                                                key={warning}
                                                className="text-muted-foreground"
                                            >
                                                {warning}
                                            </li>
                                        ))}
                                    </ul>
                                ) : null}
                                {manifest.skipped.length > 0 ? (
                                    <div className="space-y-1">
                                        <p className="text-sm font-medium">
                                            Not copied
                                        </p>
                                        <ul className="space-y-1 text-sm">
                                            {skippedLines(manifest.skipped).map(
                                                (line) => (
                                                    <li key={line}>{line}</li>
                                                )
                                            )}
                                        </ul>
                                    </div>
                                ) : null}
                            </div>
                        ) : null}
                    </div>
                )}
            </div>
        </Panel>
    )
}
