'use client'

import { Checkbox, Field, Select, TextInput, type SelectOption } from '@deployer/ui/dashboard'

import { ACCESS_LABEL } from '../types'

import { CHOICES, DATA_MODES, NAMESPACE_WORD, type ChoiceKind, type Draft } from './wiring-model'

import type { Access, DataStrategy, NamespaceBy, PreviewState, ServiceRef } from '../types'

const ACCESSES: readonly Access[] = ['read-only', 'read-write', 'namespaced']
const NAMESPACES: readonly NamespaceBy[] = ['schema', 'database', 'prefix', 'topic', 'bucket-prefix', 'tenant']

function isChoice(value: string): value is ChoiceKind {
    return CHOICES.some((choice) => choice.value === value)
}
function isAccess(value: string): value is Access {
    return ACCESSES.some((access) => access === value)
}
function isNamespace(value: string): value is NamespaceBy {
    return NAMESPACES.some((namespace) => namespace === value)
}
function isDataMode(value: string): value is DataStrategy['mode'] {
    return DATA_MODES.some((mode) => mode.value === value)
}

/**
 * The form half of "where should this dependency come from?": shared by the repoint dialog and
 * the bulk panel so they ask the same questions in the same words.
 */
export function ResolutionFields({ draft, onChange, state, dependency }: { draft: Draft; onChange: (next: Draft) => void; state: PreviewState; dependency: ServiceRef | undefined }) {
    const patch = (change: Partial<Draft>) => {
        onChange({ ...draft, ...change })
    }

    const kindOptions: SelectOption[] = CHOICES.map((choice) => ({
        value: choice.value,
        label: choice.label,
        description: choice.description,
        // A service nobody lets a preview copy cannot be copied.
        disabled: choice.value === 'own' && dependency !== undefined && !dependency.provides.own,
    }))

    const environmentOptions: SelectOption[] = state.environments.map((env) => {
        const runsHere = dependency === undefined || dependency.environmentIds.includes(env.id)
        return { value: env.id, label: env.name, description: runsHere ? env.kind : `${dependency?.name ?? 'It'} does not run here`, disabled: !runsHere }
    })

    const accessOptions: SelectOption[] = ACCESSES.map((access) => ({ value: access, label: ACCESS_LABEL[access] }))
    const namespaceOptions: SelectOption[] = [{ value: 'auto', label: 'As the dependency decides' }, ...NAMESPACES.map((namespace) => ({ value: namespace, label: NAMESPACE_WORD[namespace] }))]
    const dataOptions: SelectOption[] = DATA_MODES.map((mode) => ({ value: mode.value, label: mode.label, description: mode.description }))

    const usesInstance = draft.kind === 'baseline' || draft.kind === 'environment'

    return (
        <div className="space-y-4">
            <Field label="Connect it to">
                <Select
                    value={draft.kind}
                    onValueChange={(value) => {
                        if (isChoice(value)) patch({ kind: value })
                    }}
                    options={kindOptions}
                />
            </Field>

            {draft.kind === 'environment' ? (
                <Field label="Environment">
                    <Select
                        value={draft.environmentId}
                        onValueChange={(value) => {
                            patch({ environmentId: value })
                        }}
                        options={environmentOptions}
                        placeholder="Choose an environment"
                    />
                </Field>
            ) : null}

            {usesInstance ? (
                <>
                    <Field label="Access" hint="The dependency can still allow less than you ask for: you will see that before anything changes.">
                        <Select
                            value={draft.access}
                            onValueChange={(value) => {
                                if (isAccess(value)) patch({ access: value })
                            }}
                            options={accessOptions}
                        />
                    </Field>
                    {draft.access === 'namespaced' ? (
                        <Field label="How it is kept apart">
                            <Select
                                value={draft.namespace}
                                onValueChange={(value) => {
                                    if (value === 'auto') patch({ namespace: 'auto' })
                                    else if (isNamespace(value)) patch({ namespace: value })
                                }}
                                options={namespaceOptions}
                            />
                        </Field>
                    ) : null}
                </>
            ) : null}

            {draft.kind === 'peer' ? <p className="text-muted-foreground text-sm">Uses the dependency’s preview from the same change. When there is none, or the dependency does not allow it, it uses the baseline, read only.</p> : null}

            {draft.kind === 'own' ? (
                <>
                    <Field label="Data in the copy">
                        <Select
                            value={draft.dataMode}
                            onValueChange={(value) => {
                                if (isDataMode(value)) patch({ dataMode: value })
                            }}
                            options={dataOptions}
                        />
                    </Field>
                    {draft.dataMode === 'clone' ? (
                        <div className="space-y-3">
                            <Checkbox
                                checked={draft.anonymize}
                                onCheckedChange={(checked) => {
                                    patch({ anonymize: checked })
                                }}
                                label="Anonymise personal data"
                                description="Recommended whenever the baseline holds real people’s data."
                            />
                            <Checkbox
                                checked={draft.copyOnWrite}
                                onCheckedChange={(checked) => {
                                    patch({ copyOnWrite: checked })
                                }}
                                label="Copy on write"
                                description="Faster and smaller when the database supports it."
                            />
                        </div>
                    ) : null}
                    {draft.dataMode === 'snapshot' ? (
                        <Field label="Snapshot name">
                            <TextInput
                                mono
                                value={draft.snapshot}
                                onChange={(event) => {
                                    patch({ snapshot: event.target.value })
                                }}
                                autoComplete="off"
                            />
                        </Field>
                    ) : null}
                    {draft.dataMode === 'seed' ? (
                        <Field label="Seed script">
                            <TextInput
                                mono
                                value={draft.script}
                                onChange={(event) => {
                                    patch({ script: event.target.value })
                                }}
                                autoComplete="off"
                            />
                        </Field>
                    ) : null}
                </>
            ) : null}

            {draft.kind === 'stub' ? (
                <Field label="Stub name" hint="For example mail-catcher.">
                    <TextInput
                        mono
                        value={draft.stubId}
                        onChange={(event) => {
                            patch({ stubId: event.target.value })
                        }}
                        autoComplete="off"
                    />
                </Field>
            ) : null}

            {draft.kind === 'deny' ? (
                <Field label="Reason" optional hint="Shown on the wiring so people know why.">
                    <TextInput
                        value={draft.reason}
                        onChange={(event) => {
                            patch({ reason: event.target.value })
                        }}
                        autoComplete="off"
                    />
                </Field>
            ) : null}
        </div>
    )
}
