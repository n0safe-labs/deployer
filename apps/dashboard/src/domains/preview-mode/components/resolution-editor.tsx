'use client'

import { Checkbox, Field, TextInput } from '@deployer/ui/dashboard'

import { ChoiceField, NumberInput, type Choice } from './fields'
import { ACCESS_CHOICES, envChoices, NAMESPACE_CHOICES } from './labels'

import type { Access, DataStrategy, EnvRef, NamespaceBy, Resolution } from '../types'

/**
 * Where one dependency comes from for a preview: the baseline's one, another environment's,
 * the same change's own preview (a peer), a dedicated copy, a stub, an outside sandbox, or a
 * refusal. The kind is a plain-words choice; the details under it depend on the kind.
 */

type Kind = Resolution['kind']

const KIND_CHOICES: readonly Choice<Kind>[] = [
    { value: 'baseline', label: 'The one in the baseline environment' },
    { value: 'environment', label: 'The one in a specific environment' },
    { value: 'peer', label: 'The preview from the same change' },
    { value: 'own', label: 'A dedicated copy' },
    { value: 'stub', label: 'A stand-in (stub)' },
    { value: 'external', label: 'An outside sandbox URL' },
    { value: 'deny', label: 'Refuse to start' },
]

const NAMESPACE_OR_DEFAULT: readonly Choice<NamespaceBy | 'default'>[] = [{ value: 'default', label: 'Whatever the service offers' }, ...NAMESPACE_CHOICES]

export function defaultResolution(kind: Kind, environments: readonly EnvRef[]): Resolution {
    switch (kind) {
        case 'baseline':
            return { kind, access: 'read-only', namespace: null }
        case 'environment':
            return { kind, environmentId: environments[0]?.id ?? '', access: 'read-only', namespace: null }
        case 'peer':
            return { kind, fallback: { kind: 'baseline', access: 'read-only', namespace: null } }
        case 'own':
            return { kind, data: { mode: 'clone', copyOnWrite: true, anonymize: true, maxSizeGb: null } }
        case 'stub':
            return { kind, stubId: 'mock' }
        case 'external':
            return { kind, url: '' }
        case 'deny':
            return { kind, reason: 'Previews must not use this.' }
    }
}

const DATA_CHOICES: readonly Choice<DataStrategy['mode']>[] = [
    { value: 'clone', label: 'A copy of the baseline data' },
    { value: 'snapshot', label: 'Restored from a snapshot' },
    { value: 'seed', label: 'Empty, then filled by a script' },
    { value: 'empty', label: 'Empty' },
    { value: 'branch', label: 'A database branch' },
]

function defaultData(mode: DataStrategy['mode']): DataStrategy {
    switch (mode) {
        case 'clone':
            return { mode, copyOnWrite: true, anonymize: true, maxSizeGb: null }
        case 'snapshot':
            return { mode, snapshot: 'nightly' }
        case 'seed':
            return { mode, script: 'db/seed.sql' }
        case 'empty':
            return { mode, migrate: true }
        case 'branch':
            return { mode }
    }
}

export function DataStrategyEditor({ value, onChange }: { value: DataStrategy; onChange: (next: DataStrategy) => void }) {
    return (
        <div className="space-y-3">
            <ChoiceField
                label="Its data starts as"
                value={value.mode}
                options={DATA_CHOICES}
                onChange={(mode) => {
                    if (mode !== value.mode) onChange(defaultData(mode))
                }}
            />
            {value.mode === 'clone' ? (
                <div className="space-y-3">
                    <Checkbox label="Copy on write" description="Instant and cheap when the engine supports it." checked={value.copyOnWrite} onCheckedChange={(on) => onChange({ ...value, copyOnWrite: on })} />
                    <Checkbox label="Anonymise personal data" description="Strongly advised when the baseline holds real data." checked={value.anonymize} onCheckedChange={(on) => onChange({ ...value, anonymize: on })} />
                    <Field label="Largest copy, in GB" hint="Leave empty for no limit.">
                        <NumberInput value={value.maxSizeGb} min={1} onChange={(maxSizeGb) => onChange({ ...value, maxSizeGb })} />
                    </Field>
                </div>
            ) : null}
            {value.mode === 'snapshot' ? (
                <Field label="Snapshot name">
                    <TextInput value={value.snapshot} onChange={(event) => onChange({ ...value, snapshot: event.target.value })} />
                </Field>
            ) : null}
            {value.mode === 'seed' ? (
                <Field label="Seed script">
                    <TextInput mono value={value.script} onChange={(event) => onChange({ ...value, script: event.target.value })} />
                </Field>
            ) : null}
            {value.mode === 'empty' ? <Checkbox label="Run migrations" checked={value.migrate} onCheckedChange={(on) => onChange({ ...value, migrate: on })} /> : null}
        </div>
    )
}

export function ResolutionEditor({
    value,
    onChange,
    environments,
    allowPeer = true,
    label = 'Where it comes from',
}: {
    value: Resolution
    onChange: (next: Resolution) => void
    environments: readonly EnvRef[]
    allowPeer?: boolean
    label?: string
}) {
    const kinds = allowPeer ? KIND_CHOICES : KIND_CHOICES.filter((choice) => choice.value !== 'peer')
    const setAccess = (access: Access) => {
        if (value.kind === 'baseline' || value.kind === 'environment') onChange({ ...value, access, namespace: access === 'namespaced' ? value.namespace : null })
    }
    return (
        <div className="space-y-3">
            <ChoiceField
                label={label}
                value={value.kind}
                options={kinds}
                onChange={(kind) => {
                    if (kind !== value.kind) onChange(defaultResolution(kind, environments))
                }}
            />
            {value.kind === 'environment' ? (
                <ChoiceField label="Environment" value={value.environmentId} options={envChoices(environments)} placeholder="Choose an environment" onChange={(environmentId) => onChange({ ...value, environmentId })} />
            ) : null}
            {value.kind === 'baseline' || value.kind === 'environment' ? (
                <>
                    <ChoiceField label="Access" value={value.access} options={ACCESS_CHOICES} onChange={setAccess} />
                    {value.access === 'namespaced' ? (
                        <ChoiceField
                            label="Isolated by"
                            hint="How the service keeps this preview apart from the others."
                            value={value.namespace ?? 'default'}
                            options={NAMESPACE_OR_DEFAULT}
                            onChange={(next) => onChange({ ...value, namespace: next === 'default' ? null : next })}
                        />
                    ) : null}
                </>
            ) : null}
            {value.kind === 'peer' ? (
                <div className="border-border space-y-3 border-l-2 pl-3">
                    <ResolutionEditor
                        label="If there is no preview of it from the same change"
                        value={value.fallback}
                        allowPeer={false}
                        environments={environments}
                        onChange={(fallback) => onChange({ ...value, fallback })}
                    />
                </div>
            ) : null}
            {value.kind === 'own' ? <DataStrategyEditor value={value.data} onChange={(data) => onChange({ ...value, data })} /> : null}
            {value.kind === 'stub' ? (
                <Field label="Stub name" hint="The stand-in service a preview talks to.">
                    <TextInput value={value.stubId} onChange={(event) => onChange({ ...value, stubId: event.target.value })} />
                </Field>
            ) : null}
            {value.kind === 'external' ? (
                <Field label="Sandbox URL" hint="For example a payment provider’s test mode.">
                    <TextInput mono type="url" value={value.url} onChange={(event) => onChange({ ...value, url: event.target.value })} />
                </Field>
            ) : null}
            {value.kind === 'deny' ? (
                <Field label="Reason shown when it refuses">
                    <TextInput value={value.reason} onChange={(event) => onChange({ ...value, reason: event.target.value })} />
                </Field>
            ) : null}
        </div>
    )
}
