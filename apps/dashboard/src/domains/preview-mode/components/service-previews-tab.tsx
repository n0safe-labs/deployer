'use client'

import { useState } from 'react'

import { PreviewNote } from '@/mocks/preview-note'

import { Button, ConfirmDialog, Disclosure, EmptyState, InlineAlert, Panel, SegmentedControl, Switch } from '@deployer/ui/dashboard'

import { defaultProvides, PRESETS } from '../defaults'
import { previewsOf, type ApplyOptions } from '../plan'
import { useProjectPreviewMode } from '../store'

import { type PolicyUpdater } from './fields'
import { PolicyEditor } from './policy-editor'
import { DEFAULT_PRESET_ID, PresetPicker } from './preset-picker'
import { ProvidesEditor } from './provides-editor'
import { ServiceDeployments } from './service-deployments'
import { Simulator } from './simulator'

import type { PreviewPolicy, PreviewProvides, PreviewState, ServiceRef } from '../types'

type View = 'policy' | 'allows' | 'try' | 'current'

/** The environment a preview of this service is most naturally cut from. */
function defaultBaselineFor(state: PreviewState, service: ServiceRef): string | null {
    const own = state.environments.filter((env) => service.environmentIds.includes(env.id))
    const pool = own.length > 0 ? own : state.environments
    return (pool.find((env) => env.kind === 'staging') ?? pool.find((env) => env.kind === 'development') ?? pool[0])?.id ?? null
}

/** In the sample company, this real service takes part as an app that uses the api, db and cache. */
function addToSample(state: PreviewState, id: string, name: string): PreviewState {
    if (state.services.some((service) => service.id === id)) return state
    const service: ServiceRef = {
        id,
        name,
        kind: 'app',
        dependsOn: ['api', 'db', 'cache'].filter((dependency) => state.services.some((entry) => entry.id === dependency)),
        environmentIds: state.environments.filter((env) => env.kind !== 'development').map((env) => env.id),
        stateful: false,
        preview: null,
        provides: defaultProvides('app', false),
    }
    return { ...state, services: [...state.services, service] }
}

export function ServicePreviewsTab({ projectId, serviceId, serviceName }: { projectId: string; serviceId: string; serviceName: string }) {
    const { state, apply, loadSample, reset, isSample } = useProjectPreviewMode(projectId)
    const [view, setView] = useState<View>('policy')
    const [presetId, setPresetId] = useState(DEFAULT_PRESET_ID)
    const [replacing, setReplacing] = useState(false)

    const service = state.services.find((entry) => entry.id === serviceId)
    const options: ApplyOptions = { baseDomain: 'preview.example.dev', projectName: projectId }

    const note = (
        <PreviewNote what="Preview policies">
            <p>Policies are not saved to a server yet. They live in this browser tab and are gone when you reload it.</p>
        </PreviewNote>
    )

    const trySample = () => {
        loadSample()
        apply((current) => addToSample(current, serviceId, serviceName))
    }

    if (state.services.length === 0) {
        return (
            <div className="space-y-6">
                {note}
                <Panel>
                    <EmptyState
                        title="No services have been read for this project yet"
                        hint="A preview policy is written per service. When the project’s services have loaded they appear here. Meanwhile you can try everything on a sample company."
                        action={<Button variant="primary" onClick={trySample}>Load the sample company</Button>}
                    />
                </Panel>
            </div>
        )
    }

    if (!service) {
        return (
            <div className="space-y-6">
                {note}
                <Panel>
                    <EmptyState
                        title={`${serviceName} is not in the data on screen`}
                        hint={isSample ? 'The sample company has its own services. Add this one to it, or go back to the project’s real services.' : 'This service has not been read into the preview data yet.'}
                        action={
                            <div className="flex flex-wrap gap-2">
                                {isSample ? (
                                    <Button variant="primary" onClick={() => apply((current) => addToSample(current, serviceId, serviceName))}>
                                        Add {serviceName} to the sample
                                    </Button>
                                ) : null}
                                <Button onClick={reset}>Use this project’s services</Button>
                            </div>
                        }
                    />
                </Panel>
            </div>
        )
    }

    const policy = service.preview
    const updatePolicy: PolicyUpdater = (change) =>
        apply((current) => ({ ...current, services: current.services.map((entry) => (entry.id === serviceId && entry.preview ? { ...entry, preview: change(entry.preview) } : entry)) }))
    const startFromPreset = () => {
        const preset = PRESETS.find((entry) => entry.id === presetId)
        if (!preset) return
        apply((current) => ({
            ...current,
            services: current.services.map((entry) => (entry.id === serviceId ? { ...entry, preview: preset.apply(defaultBaselineFor(current, entry)) } : entry)),
        }))
    }
    const setProvides = (provides: PreviewProvides) => apply((current) => ({ ...current, services: current.services.map((entry) => (entry.id === serviceId ? { ...entry, provides } : entry)) }))
    const live = previewsOf(state, serviceId)

    const views: { value: View; label: string }[] = [
        { value: 'policy', label: 'How it behaves' },
        { value: 'allows', label: 'What it allows' },
        { value: 'try', label: 'Try a pull request' },
        { value: 'current', label: `Current previews (${String(live.length)})` },
    ]

    return (
        <div className="space-y-6">
            {note}
            {isSample ? (
                <InlineAlert tone="info" title="You are looking at the sample company" action={<Button size="sm" onClick={reset}>Use this project’s services</Button>}>
                    The services, environments and previews here are made up so you can try policies. Your own services are not touched.
                </InlineAlert>
            ) : null}

            <Panel title="Preview mode" padded description={`A preview is a mode of ${service.name}, not an environment: when a change needs looking at, ${service.name} runs it somewhere throwaway.`}>
                {policy === null ? (
                    <div className="space-y-4">
                        <p className="text-sm">
                            Preview mode is off for {service.name}: a pull request does not get a copy of it. Pick a starting point; you can change every detail afterwards.
                        </p>
                        <PresetPicker value={presetId} onChange={setPresetId} />
                        <Button variant="primary" onClick={startFromPreset}>
                            Turn on preview mode
                        </Button>
                    </div>
                ) : (
                    <div className="space-y-4">
                        <Switch
                            checked={policy.enabled}
                            onCheckedChange={(enabled) => updatePolicy((current: PreviewPolicy) => ({ ...current, enabled }))}
                            label={`Preview mode for ${service.name}`}
                            description={policy.enabled ? `A change that matches a trigger gets its own copy of ${service.name}.` : 'Off: nothing is previewed. The policy below is kept for when you turn it on.'}
                        />
                        <Disclosure title="Start again from a starting point">
                            <div className="space-y-4">
                                <PresetPicker value={presetId} onChange={setPresetId} />
                                <Button onClick={() => setReplacing(true)}>Replace the policy…</Button>
                            </div>
                        </Disclosure>
                    </div>
                )}
            </Panel>

            <SegmentedControl
                aria-label="What to show"
                value={view}
                onValueChange={(next) => {
                    const found = views.find((entry) => entry.value === next)
                    if (found) setView(found.value)
                }}
                options={views}
            />

            {view === 'policy' ? (
                <Panel title={`How ${service.name} behaves when previewed`} padded>
                    {policy === null ? (
                        <EmptyState title="No policy yet" hint="Turn preview mode on above to write one from a starting point." />
                    ) : (
                        <PolicyEditor service={service} state={state} policy={policy} onPolicy={updatePolicy} />
                    )}
                </Panel>
            ) : null}

            {view === 'allows' ? (
                <Panel title={`What ${service.name} allows other previews to do with it`} padded>
                    <ProvidesEditor provides={service.provides} onChange={setProvides} />
                </Panel>
            ) : null}

            <div hidden={view !== 'try'}>
                <Panel title="Try a pull request" description="Describe a change and see which services would get a preview, and how each would be wired." padded>
                    <Simulator state={state} serviceId={serviceId} options={options} onRunForReal={apply} />
                </Panel>
            </div>

            {view === 'current' ? (
                <Panel title={`Previews of ${service.name}`} padded>
                    <ServiceDeployments state={state} serviceId={serviceId} serviceName={service.name} projectId={projectId} />
                </Panel>
            ) : null}

            <ConfirmDialog
                open={replacing}
                onOpenChange={setReplacing}
                title={`Replace the policy of ${service.name}?`}
                consequence="Every setting goes back to the chosen starting point. Previews that already exist keep running."
                confirmLabel="Replace the policy"
                destructive={false}
                onConfirm={startFromPreset}
            />
        </div>
    )
}
