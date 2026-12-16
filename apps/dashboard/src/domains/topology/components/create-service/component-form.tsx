'use client'

import { Trash2 } from 'lucide-react'

import {
    Button,
    Checkbox,
    Disclosure,
    Field,
    InlineAlert,
    Select,
    TextInput,
} from '@deployer/ui/dashboard'

import { BuildEditor } from '@/domains/source/components/build-editor'
import { ReleasePolicyEditor } from '@/domains/source/components/rules-editor'
import { RunnerEditor } from '@/domains/source/components/runner-editor'
import { SourceEditor } from '@/domains/source/components/source-editor'
import {
    buildFromDetection,
    portsFromDetection,
    runnerFromDetection,
    type DetectedBuilder,
} from '@/domains/source/models/detect'
import type { SourceConnection } from '@/domains/source/model'
import {
    describeReleasePolicy,
    releasePolicyOf,
    withReleasePolicy,
} from '@/domains/source/models/rules'
import { buildVariableContext } from '@/domains/source/models/variables'

import { withPreset, type ComponentDraft } from '../../create/create-draft'
import {
    describeSchedule,
    presetOf,
    profileFor,
    type FieldSpec,
} from '../../core/primitive-profile'
import {
    primitiveInfo,
    type PlacementMode,
    type RolloutStrategy,
} from '../../core/types'

import { PortsEditor, type ReachChoice } from './ports-editor'

const PLACEMENTS: readonly {
    value: PlacementMode
    label: string
    description: string
}[] = [
    {
        value: 'replicated',
        label: 'Copies anywhere that fits',
        description: 'The usual choice for anything that keeps no data.',
    },
    {
        value: 'stateful',
        label: 'Copies that keep their own data',
        description: 'Each copy has a stable name and its own volume.',
    },
    {
        value: 'global',
        label: 'One copy on every machine',
        description: 'An agent or a log shipper.',
    },
]

const ROLLOUTS: readonly {
    value: RolloutStrategy
    label: string
    description: string
}[] = [
    {
        value: 'rolling',
        label: 'One copy at a time',
        description: 'No downtime; old and new run side by side for a moment.',
    },
    {
        value: 'recreate',
        label: 'Stop all, then start',
        description: 'A short gap, and never two versions at once.',
    },
]

function asPlacement(value: string, fallback: PlacementMode): PlacementMode {
    return PLACEMENTS.find((entry) => entry.value === value)?.value ?? fallback
}
function asRollout(value: string, fallback: RolloutStrategy): RolloutStrategy {
    return ROLLOUTS.find((entry) => entry.value === value)?.value ?? fallback
}

/** Settings of a primitive: the fields its profile asks for, drawn by kind. */
function SettingField({
    spec,
    value,
    onChange,
}: {
    spec: FieldSpec
    value: string
    onChange: (next: string) => void
}) {
    if (spec.kind === 'toggle') {
        return (
            <Checkbox
                checked={value === 'true'}
                onCheckedChange={(next) => {
                    onChange(next ? 'true' : 'false')
                }}
                label={spec.label}
                {...(spec.hint === undefined ? {} : { description: spec.hint })}
            />
        )
    }
    if (spec.kind === 'select') {
        return (
            <Field
                label={spec.label}
                {...(spec.hint === undefined ? {} : { hint: spec.hint })}
            >
                <Select
                    value={value}
                    onValueChange={onChange}
                    options={spec.options}
                />
            </Field>
        )
    }
    const label =
        spec.kind === 'number' && spec.unit !== undefined
            ? `${spec.label} (${spec.unit})`
            : spec.label
    return (
        <Field
            label={label}
            optional={spec.optional === true}
            {...(spec.hint === undefined ? {} : { hint: spec.hint })}
        >
            <TextInput
                value={value}
                mono={spec.kind === 'text' && spec.mono === true}
                autoComplete="off"
                {...(spec.kind === 'number'
                    ? { inputMode: 'numeric' as const }
                    : {})}
                {...(spec.kind === 'text' && spec.placeholder !== undefined
                    ? { placeholder: spec.placeholder }
                    : {})}
                onChange={(event) => {
                    onChange(event.target.value)
                }}
            />
        </Field>
    )
}

/**
 * One component of the service, in sections: where it comes from, how it is built, how it runs, its
 * settings, its ports and its copies. Components that are mostly settings (data, support, edge,
 * schedules, jobs) open on the settings; code components open on the provider.
 */
export function ComponentForm({
    draft,
    onChange,
    onRename,
    onRemove,
    composite,
    connections,
    services,
    choices,
    environments = [],
    serviceName = '',
    groupName = '',
}: {
    draft: ComponentDraft
    onChange: (next: ComponentDraft) => void
    onRename: (name: string) => void
    onRemove: (() => void) | null
    composite: boolean
    connections: readonly SourceConnection[]
    services: readonly { id: string; name: string }[]
    choices: readonly ReachChoice[]
    environments?: readonly string[]
    serviceName?: string
    groupName?: string
}) {
    const info = primitiveInfo(draft.primitive)
    const profile = profileFor(draft.primitive)
    const settingsFirst =
        info.group === 'data' ||
        info.group === 'support' ||
        info.group === 'edge' ||
        draft.primitive === 'cron' ||
        draft.primitive === 'job'
    const preset = presetOf(profile, draft.preset)
    const variableContext = buildVariableContext({
        source: draft.source,
        runner: draft.runner,
        serviceName,
        componentName: draft.name,
        groupName,
        port: draft.ports[0]?.number ?? null,
    })
    const schedule =
        draft.primitive === 'cron'
            ? describeSchedule(draft.config.schedule ?? '')
            : null
    const runsToCompletion =
        draft.runner.kind === 'schedule' ||
        draft.runner.kind === 'job' ||
        draft.runner.kind === 'static'
    const copiesApply =
        profile.scalable && draft.runner.kind !== 'daemon' && !runsToCompletion

    const settings = (
        <div className="space-y-4">
            {profile.presets.length > 0 ? (
                <Field
                    label={profile.presetLabel ?? 'Product'}
                    hint={preset?.note}
                >
                    <Select
                        value={draft.preset ?? undefined}
                        options={profile.presets.map((entry) => ({
                            value: entry.value,
                            label: entry.label,
                        }))}
                        onValueChange={(next) => {
                            onChange(withPreset(draft, next, composite))
                        }}
                    />
                </Field>
            ) : null}
            {profile.fields.map((field) => (
                <SettingField
                    key={field.key}
                    spec={field}
                    value={draft.config[field.key] ?? field.default}
                    onChange={(next) => {
                        const config = { ...draft.config, [field.key]: next }
                        if (field.key === 'schedulePreset' && next !== 'custom')
                            config.schedule = next
                        const runner =
                            field.key === 'schedule'
                                ? { ...draft.runner, schedule: next }
                                : field.key === 'timezone'
                                  ? { ...draft.runner, timezone: next }
                                  : field.key === 'schedulePreset' &&
                                      next !== 'custom'
                                    ? { ...draft.runner, schedule: next }
                                    : draft.runner
                        onChange({ ...draft, config, runner })
                    }}
                />
            ))}
            {schedule === null ? null : schedule.ok ? (
                <p className="text-sm">Runs: {schedule.text}.</p>
            ) : (
                <InlineAlert tone="warn">{schedule.reason}</InlineAlert>
            )}
            {profile.fields.length === 0 && profile.presets.length === 0 ? (
                <p className="text-muted-foreground text-sm">
                    Nothing to set for this kind of component.
                </p>
            ) : null}
        </div>
    )

    /**
     * Detection fills three things at once: the builder, the runner's start command,
     * and (when the component has no port yet) the ports the repository serves on.
     * Nothing already typed is discarded.
     */
    const applyDetection = (detected: DetectedBuilder) => {
        const hints = detected.config ?? {}
        const httpish = new Set([
            80, 443, 3000, 3001, 4000, 5000, 8000, 8080, 8888,
        ])
        const detectedPorts = portsFromDetection(hints).map((port) => {
            const protocol: 'http' | 'tcp' = httpish.has(port) ? 'http' : 'tcp'
            return {
                number: port,
                name: protocol === 'http' ? 'http' : 'tcp',
                protocol,
                exposure: info.defaultExposure,
                publishedAs: null,
            }
        })
        onChange({
            ...draft,
            build: buildFromDetection(draft.build, detected),
            runner: runnerFromDetection(draft.runner, hints),
            ...(draft.ports.length === 0 && detectedPorts.length > 0
                ? { ports: [...detectedPorts] }
                : {}),
        })
    }

    const sections = [
        {
            id: 'provider',
            title: 'Provider',
            meta: 'Where it comes from',
            node: (
                <SourceEditor
                    source={draft.source}
                    onChange={(source) => {
                        onChange({ ...draft, source })
                    }}
                    connections={connections}
                    services={services}
                />
            ),
        },
        {
            id: 'release',
            title: 'Deployment rules',
            meta: describeReleasePolicy(
                releasePolicyOf(draft.source),
                draft.source
            ),
            node: (
                <ReleasePolicyEditor
                    source={draft.source}
                    policy={releasePolicyOf(draft.source)}
                    environments={environments}
                    stateful={info.stateful}
                    runnerKind={draft.runner.kind}
                    onChange={(policy) => {
                        onChange({
                            ...draft,
                            source: withReleasePolicy(draft.source, policy),
                        })
                    }}
                />
            ),
        },
        {
            id: 'builder',
            title: 'Builder',
            meta: 'How it becomes an image',
            node: (
                <BuildEditor
                    build={draft.build}
                    source={draft.source}
                    onChange={(build) => {
                        onChange({ ...draft, build })
                    }}
                    onDetected={applyDetection}
                    context={variableContext}
                    connections={connections}
                />
            ),
        },
        {
            id: 'runner',
            title: 'Runner',
            meta: 'How it runs',
            node: (
                <RunnerEditor
                    runner={draft.runner}
                    onChange={(runner) => {
                        const config =
                            runner.kind === 'schedule'
                                ? {
                                      ...draft.config,
                                      ...(runner.schedule === undefined
                                          ? {}
                                          : { schedule: runner.schedule }),
                                      ...(runner.timezone === undefined
                                          ? {}
                                          : { timezone: runner.timezone }),
                                  }
                                : draft.config
                        onChange({
                            ...draft,
                            runner,
                            config,
                            ...(runner.kind === 'daemon'
                                ? { placement: 'global' as const }
                                : {}),
                        })
                    }}
                    commandHint={
                        profile.command?.hint ??
                        'Empty keeps the command the image defines.'
                    }
                    commandPlaceholder={profile.command?.placeholder ?? ''}
                    ports={draft.ports}
                    context={variableContext}
                />
            ),
        },
        { id: 'settings', title: 'Settings', meta: info.label, node: settings },
        {
            id: 'ports',
            title: 'Ports',
            meta:
                draft.ports.length === 0 ? 'None' : String(draft.ports.length),
            node: (
                <PortsEditor
                    ports={draft.ports}
                    choices={choices}
                    hint={profile.portsHint}
                    onChange={(ports) => {
                        onChange({ ...draft, ports })
                    }}
                />
            ),
        },
        ...(copiesApply
            ? [
                  {
                      id: 'copies',
                      title: 'Copies',
                      meta: draft.replicas,
                      node: (
                          <div className="grid gap-4 sm:grid-cols-3">
                              <Field
                                  label="How many copies"
                                  hint="A whole number from 0 to 100."
                              >
                                  <TextInput
                                      value={draft.replicas}
                                      inputMode="numeric"
                                      onChange={(event) => {
                                          onChange({
                                              ...draft,
                                              replicas: event.target.value,
                                          })
                                      }}
                                  />
                              </Field>
                              <Field label="Where they run">
                                  <Select
                                      value={draft.placement}
                                      options={PLACEMENTS}
                                      onValueChange={(next) => {
                                          onChange({
                                              ...draft,
                                              placement: asPlacement(
                                                  next,
                                                  draft.placement
                                              ),
                                          })
                                      }}
                                  />
                              </Field>
                              <Field label="When a deployment arrives">
                                  <Select
                                      value={draft.rollout}
                                      options={ROLLOUTS}
                                      onValueChange={(next) => {
                                          onChange({
                                              ...draft,
                                              rollout: asRollout(
                                                  next,
                                                  draft.rollout
                                              ),
                                          })
                                      }}
                                  />
                              </Field>
                          </div>
                      ),
                  },
              ]
            : []),
    ]
    const ordered = settingsFirst
        ? [
              ...sections.filter((entry) => entry.id === 'settings'),
              ...sections.filter((entry) => entry.id !== 'settings'),
          ]
        : sections
    const firstOpen = ordered[0]?.id

    return (
        <section aria-label={`Component ${draft.name}`} className="space-y-3">
            <div className="flex flex-wrap items-end justify-between gap-3">
                <div className="min-w-0 flex-1 basis-56">
                    <Field
                        label="Component name"
                        hint={`${info.label}. ${profile.summary}`}
                    >
                        <TextInput
                            value={draft.name}
                            mono
                            autoComplete="off"
                            onChange={(event) => {
                                onRename(event.target.value.toLowerCase())
                            }}
                        />
                    </Field>
                </div>
                {onRemove === null ? null : (
                    <Button
                        size="sm"
                        variant="quiet"
                        iconStart={<Trash2 aria-hidden />}
                        onClick={onRemove}
                    >
                        Remove {draft.name === '' ? 'component' : draft.name}
                    </Button>
                )}
            </div>
            <div className="space-y-2">
                {ordered.map((entry) => (
                    <Disclosure
                        key={`${draft.key}-${entry.id}`}
                        title={entry.title}
                        meta={entry.meta}
                        defaultOpen={entry.id === firstOpen}
                    >
                        {entry.node}
                    </Disclosure>
                ))}
            </div>
        </section>
    )
}
