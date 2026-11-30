'use client'

import { Checkbox, InlineAlert, Switch } from '@deployer/ui/dashboard'

import { ACCESS_LABEL } from '../types'

import { ChoiceField, Hint, type Choice } from './fields'
import { ACCESSES, KIND_LABEL, NAMESPACE_LABEL, NAMESPACES, SHARED_KINDS } from './labels'

import type { Access, EnvironmentKind, NamespaceBy, PreviewProvides } from '../types'

const NO_NAMESPACE = 'none'

const NAMESPACE_OPTIONS: readonly Choice<NamespaceBy | typeof NO_NAMESPACE>[] = [
    { value: NO_NAMESPACE, label: 'It cannot isolate previews' },
    ...NAMESPACES.map((entry) => ({ value: entry, label: NAMESPACE_LABEL[entry] })),
]

const KIND_HINT: Record<EnvironmentKind, string> = {
    production: 'Live data. Previews should rarely, if ever, touch it.',
    staging: 'Shared test data.',
    development: 'Throwaway data.',
    custom: '',
}

/**
 * What this service lets other previews do with it. A production database provides nothing; a
 * staging database offers a schema per preview; a stateless API offers its own preview and
 * read-write access to staging.
 */
export function ProvidesEditor({ provides, onChange }: { provides: PreviewProvides; onChange: (next: PreviewProvides) => void }) {
    const setAccess = (kind: EnvironmentKind, access: Access, on: boolean) => {
        const current = provides.shared.find((entry) => entry.environmentKind === kind)?.access ?? []
        const next = ACCESSES.filter((entry) => (entry === access ? on : current.includes(entry)))
        const exists = provides.shared.some((entry) => entry.environmentKind === kind)
        onChange({
            ...provides,
            shared: exists ? provides.shared.map((entry) => (entry.environmentKind === kind ? { ...entry, access: next } : entry)) : [...provides.shared, { environmentKind: kind, access: next }],
        })
    }
    const allowsNamespace = provides.shared.some((entry) => entry.access.includes('namespaced'))
    const productionOpen = (provides.shared.find((entry) => entry.environmentKind === 'production')?.access.length ?? 0) > 0
    return (
        <div className="space-y-6">
            <div className="space-y-4">
                <Switch
                    checked={provides.peer}
                    onCheckedChange={(peer) => onChange({ ...provides, peer })}
                    label="Another preview of the same change can use my preview"
                    description="For example the web preview talking to this service’s preview."
                />
                <Switch
                    checked={provides.own}
                    onCheckedChange={(own) => onChange({ ...provides, own })}
                    label="A preview can have its own copy of me"
                    description="A dedicated instance, with its own data when I hold data."
                />
            </div>

            <fieldset className="space-y-3">
                <legend className="text-sm font-medium">Shared access, by kind of environment</legend>
                <Hint>What a preview may do with the instance of this service that runs in an environment of that kind.</Hint>
                <div className="space-y-3">
                    {SHARED_KINDS.map((kind) => {
                        const access = provides.shared.find((entry) => entry.environmentKind === kind)?.access ?? []
                        return (
                            <div key={kind} role="group" aria-label={`${KIND_LABEL[kind]} environments`} className="border-border space-y-2 rounded-lg border p-3">
                                <div>
                                    <p className="text-sm font-medium">{KIND_LABEL[kind]}</p>
                                    <Hint>{KIND_HINT[kind]}</Hint>
                                </div>
                                <div className="flex flex-wrap gap-x-6 gap-y-2">
                                    {ACCESSES.map((entry) => (
                                        <Checkbox key={entry} label={ACCESS_LABEL[entry]} checked={access.includes(entry)} onCheckedChange={(on) => setAccess(kind, entry, on)} />
                                    ))}
                                </div>
                            </div>
                        )
                    })}
                </div>
            </fieldset>

            {productionOpen ? (
                <InlineAlert tone="warn" title="Previews can reach production">
                    Anything a preview does here touches live data. Keep it to read only, or turn it off.
                </InlineAlert>
            ) : null}

            <ChoiceField
                label="How I keep one preview apart from another"
                hint={allowsNamespace ? 'Used when a preview gets its own namespace.' : 'Only matters once “Its own namespace” is allowed above.'}
                value={provides.namespaceBy ?? NO_NAMESPACE}
                options={NAMESPACE_OPTIONS}
                onChange={(next) => onChange({ ...provides, namespaceBy: next === NO_NAMESPACE ? null : next })}
            />
            {allowsNamespace && provides.namespaceBy === null ? (
                <InlineAlert tone="warn" title="A namespace needs a way to isolate">
                    “Its own namespace” is allowed, but nothing says how: previews asking for it will be refused. Choose how above.
                </InlineAlert>
            ) : null}
        </div>
    )
}
