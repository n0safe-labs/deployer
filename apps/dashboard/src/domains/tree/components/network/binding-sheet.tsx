'use client'

import { useState, type SyntheticEvent } from 'react'

import {
    Field,
    FormSheet,
    InlineAlert,
    SearchInput,
    Select,
    TextInput,
} from '@deployer/ui/dashboard'

import { visibleEnvironments } from '../../environments/environments'
import { pathOfNode } from '../../core/path'
import {
    bindingPreview,
    bindingProblems,
    suggestAlias,
    suggestVariable,
} from '../../routing-policy/routing'
import { addBinding } from '../../core/state'
import { useTree } from '../../core/store'

const ALL_ENVIRONMENTS = 'all'

/**
 * Let one service call another by name. Both ends are chosen from lists (the provider can be
 * searched), the name and variable are checked strictly, and what will be injected, and whether
 * it crosses a boundary or an environment, is shown before anything is written.
 */
export function BindingSheet({
    serviceId,
    open,
    onOpenChange,
}: {
    serviceId: string
    open: boolean
    onOpenChange: (open: boolean) => void
}) {
    const { state, apply } = useTree()
    const [consumerChoice, setConsumerChoice] = useState<string | null>(null)
    const [query, setQuery] = useState('')
    const [providerChoice, setProviderChoice] = useState<string | null>(null)
    const [portChoice, setPortChoice] = useState<string | null>(null)
    const [aliasEdit, setAliasEdit] = useState<string | null>(null)
    const [variableEdit, setVariableEdit] = useState<string | null>(null)
    const [consumerEnv, setConsumerEnv] = useState(ALL_ENVIRONMENTS)
    const [providerEnv, setProviderEnv] = useState(ALL_ENVIRONMENTS)
    const [attempted, setAttempted] = useState(false)

    const consumerId = consumerChoice ?? serviceId
    const consumer = state.services.find((entry) => entry.id === consumerId)
    const withPorts = new Set(state.ports.map((entry) => entry.serviceId))
    const needle = query.trim().toLowerCase()
    const providers = state.services
        .filter((entry) => entry.id !== consumerId && withPorts.has(entry.id))
        .map((entry) => ({ service: entry, path: pathOfNode(state, entry.id) }))
        .filter(
            (entry) =>
                needle === '' ||
                entry.path.toLowerCase().includes(needle) ||
                entry.service.name.toLowerCase().includes(needle)
        )
        .sort((a, b) => a.path.localeCompare(b.path))
    const providerId =
        providerChoice !== null &&
        state.services.some((entry) => entry.id === providerChoice)
            ? providerChoice
            : ''
    const provider = state.services.find((entry) => entry.id === providerId)
    const ports = state.ports.filter((entry) => entry.serviceId === providerId)
    const portId =
        portChoice !== null && ports.some((entry) => entry.id === portChoice)
            ? portChoice
            : (ports[0]?.id ?? '')

    const alias =
        aliasEdit ?? (provider === undefined ? '' : suggestAlias(provider.name))
    const envVar =
        variableEdit ??
        (provider === undefined ? '' : suggestVariable(provider.name))

    const consumerEnvs = visibleEnvironments(state, consumerId)
    const providerEnvs =
        providerId === '' ? [] : visibleEnvironments(state, providerId)
    const envId = (
        value: string,
        choices: typeof consumerEnvs
    ): string | null =>
        value === ALL_ENVIRONMENTS
            ? null
            : (choices.find((entry) => entry.name === value)
                  ?.declarationIds[0] ?? null)
    const draft = {
        consumerId,
        providerPortId: portId,
        alias,
        envVar,
        consumerEnvId: envId(consumerEnv, consumerEnvs),
        providerEnvId: envId(providerEnv, providerEnvs),
    }
    const problems = bindingProblems(state, draft)
    const preview = bindingPreview(state, draft)
    const blocked = preview.verdict !== null && !preview.verdict.allowed
    const showEnvironments =
        consumerEnvs.length >= 2 && providerEnvs.length >= 2

    function reset() {
        setConsumerChoice(null)
        setQuery('')
        setProviderChoice(null)
        setPortChoice(null)
        setAliasEdit(null)
        setVariableEdit(null)
        setConsumerEnv(ALL_ENVIRONMENTS)
        setProviderEnv(ALL_ENVIRONMENTS)
        setAttempted(false)
    }

    function handleOpenChange(next: boolean) {
        if (!next) reset()
        onOpenChange(next)
    }

    function submit(event: SyntheticEvent<HTMLFormElement>) {
        event.preventDefault()
        setAttempted(true)
        if (
            Object.keys(problems).length > 0 ||
            blocked ||
            consumer === undefined ||
            provider === undefined
        )
            return
        apply(
            (current) =>
                addBinding(current, {
                    consumerId,
                    providerPortId: portId,
                    alias: alias.trim(),
                    envVar: envVar.trim() === '' ? null : envVar.trim(),
                    consumerEnvId: draft.consumerEnvId,
                    providerEnvId: draft.providerEnvId,
                }),
            `${consumer.name} now calls ${provider.name}`
        )
        handleOpenChange(false)
    }

    return (
        <FormSheet
            open={open}
            onOpenChange={handleOpenChange}
            title="Bind a service"
            description="Let a service call another one by its internal name. Its address arrives as a variable."
            submitLabel="Bind service"
            onSubmit={submit}
            size="lg"
        >
            <Field
                label="Calling service"
                error={attempted ? problems.consumer : undefined}
            >
                <Select
                    value={consumerId}
                    onValueChange={(value) => {
                        setConsumerChoice(value)
                        setProviderChoice(null)
                        setPortChoice(null)
                        setAliasEdit(null)
                        setVariableEdit(null)
                        setConsumerEnv(ALL_ENVIRONMENTS)
                    }}
                    options={[...state.services]
                        .sort((a, b) =>
                            pathOfNode(state, a.id).localeCompare(
                                pathOfNode(state, b.id)
                            )
                        )
                        .map((entry) => ({
                            value: entry.id,
                            label: pathOfNode(state, entry.id),
                        }))}
                />
            </Field>
            <Field label="Find a service to call" hideLabel>
                <SearchInput
                    value={query}
                    onValueChange={setQuery}
                    placeholder="Find a service to call"
                />
            </Field>
            <Field
                label="Service to call"
                hint={
                    providers.length === 0
                        ? 'No service matches, or none opens a port yet. Add a port to a service first.'
                        : undefined
                }
                error={
                    attempted && providerId === ''
                        ? 'Choose the service to call.'
                        : undefined
                }
            >
                <Select
                    value={providerId}
                    placeholder="Choose a service"
                    onValueChange={(value) => {
                        setProviderChoice(value)
                        setPortChoice(null)
                        setAliasEdit(null)
                        setVariableEdit(null)
                        setProviderEnv(ALL_ENVIRONMENTS)
                    }}
                    options={providers.map((entry) => ({
                        value: entry.service.id,
                        label: entry.path,
                    }))}
                />
            </Field>
            <Field label="Port" error={attempted ? problems.port : undefined}>
                <Select
                    value={portId}
                    placeholder="Choose a service first"
                    disabled={provider === undefined}
                    onValueChange={setPortChoice}
                    options={ports.map((entry) => ({
                        value: entry.id,
                        label: `${entry.name} · ${entry.protocol} ${String(entry.number)}`,
                    }))}
                />
            </Field>
            <div className="grid gap-4 sm:grid-cols-2">
                <Field
                    label="Name of the connection"
                    error={attempted ? problems.alias : undefined}
                >
                    <TextInput
                        value={alias}
                        onChange={(event) => {
                            setAliasEdit(event.target.value)
                        }}
                    />
                </Field>
                <Field
                    label="Variable"
                    optional
                    hint="Leave empty to connect without a variable."
                    error={attempted ? problems.envVar : undefined}
                >
                    <TextInput
                        value={envVar}
                        mono
                        onChange={(event) => {
                            setVariableEdit(event.target.value)
                        }}
                    />
                </Field>
            </div>
            {showEnvironments ? (
                <div className="grid gap-4 sm:grid-cols-2">
                    <Field label="Caller environment">
                        <Select
                            value={consumerEnv}
                            onValueChange={setConsumerEnv}
                            options={[
                                {
                                    value: ALL_ENVIRONMENTS,
                                    label: 'Every environment',
                                },
                                ...consumerEnvs.map((entry) => ({
                                    value: entry.name,
                                    label: entry.name,
                                })),
                            ]}
                        />
                    </Field>
                    <Field label="Called environment">
                        <Select
                            value={providerEnv}
                            onValueChange={setProviderEnv}
                            options={[
                                {
                                    value: ALL_ENVIRONMENTS,
                                    label: 'Every environment',
                                },
                                ...providerEnvs.map((entry) => ({
                                    value: entry.name,
                                    label: entry.name,
                                })),
                            ]}
                        />
                    </Field>
                </div>
            ) : null}

            {provider === undefined ? null : (
                <div className="space-y-3">
                    <div className="border-border bg-muted/40 rounded-lg border p-3">
                        <p className="text-sm font-medium">
                            {preview.variable === null
                                ? `${consumer?.name ?? 'The service'} will reach ${provider.name} at`
                                : `${consumer?.name ?? 'The service'} will receive`}
                        </p>
                        <p className="font-mono text-sm break-all">
                            {preview.variable === null
                                ? preview.internal
                                : `${preview.variable.name} = ${preview.variable.value}`}
                        </p>
                    </div>
                    {preview.crossing === null ? null : (
                        <InlineAlert
                            tone="warn"
                            title={
                                preview.crossing.kind === 'environment'
                                    ? 'This joins two environments'
                                    : 'This crosses a boundary'
                            }
                        >
                            {preview.crossing.detail} Check that this is
                            intended before binding.
                        </InlineAlert>
                    )}
                    {blocked && preview.verdict !== null ? (
                        <InlineAlert
                            tone="danger"
                            title="This port cannot be called yet"
                        >
                            {preview.verdict.reason} Widen the port’s reach, or
                            change the rules, then bind.
                        </InlineAlert>
                    ) : null}
                </div>
            )}
        </FormSheet>
    )
}
